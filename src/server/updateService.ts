import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AppUpdateInfo, StagedUpdatePackage } from '../shared/types';
import {
  APP_VERSION,
  DEFAULT_GITHUB_OWNER,
  DEFAULT_GITHUB_REPO,
} from '../shared/version';
import {
  createVerifiedBackupFile,
  verifyBackupFileOnDisk,
} from './backupService';
import { nowIso, type ProcuratorDatabase, resolveSafeManagedPath } from './db';

const GITHUB_TOKEN_PREF_KEY = 'github_update_token';
const VALID_REPO_SEGMENT = /^[A-Za-z0-9_.-]+$/;
const ALLOWED_GITHUB_DOWNLOAD_HOSTS = new Set([
  'api.github.com',
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'codeload.github.com',
]);

export interface UpdateDownloadProgress {
  status: 'idle' | 'downloading' | 'verifying' | 'completed' | 'error';
  percent: number;
  bytesReceived: number;
  totalBytes: number;
  filename?: string;
  filePath?: string;
  sha256?: string;
  error?: string;
  updatedAt: string;
}

let currentDownloadProgress: UpdateDownloadProgress = {
  status: 'idle',
  percent: 0,
  bytesReceived: 0,
  totalBytes: 0,
  updatedAt: nowIso(),
};

export function getUpdateDownloadProgress(): UpdateDownloadProgress {
  return { ...currentDownloadProgress };
}

export function parseSemver(version: string): [number, number, number] {
  const cleaned = String(version || '0.0.0')
    .trim()
    .replace(/^v/i, '')
    .split(/[-+]/)[0];
  const parts = cleaned.split('.').map((p) => {
    const n = Number.parseInt(p, 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  });
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
}

export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] > pb[i]) return 1;
    if (pa[i] < pb[i]) return -1;
  }
  return 0;
}

export function getStoredGithubToken(dbStore: ProcuratorDatabase): string | undefined {
  const envToken = process.env.PROCURATOR_GITHUB_TOKEN?.trim();
  if (envToken) return envToken;
  try {
    const row = dbStore.db
      .prepare('SELECT value_json FROM preferences WHERE key = ?')
      .get(GITHUB_TOKEN_PREF_KEY) as { value_json: string } | undefined;
    if (!row) return undefined;
    const parsed = JSON.parse(row.value_json) as { token?: string };
    const tok = parsed?.token?.trim();
    return tok || undefined;
  } catch {
    return undefined;
  }
}

export function hasGithubTokenConfigured(dbStore: ProcuratorDatabase): boolean {
  return Boolean(getStoredGithubToken(dbStore));
}

export function setStoredGithubToken(dbStore: ProcuratorDatabase, token: string): void {
  const cleaned = token.trim();
  if (!cleaned) {
    clearStoredGithubToken(dbStore);
    return;
  }
  dbStore.db
    .prepare(
      `INSERT INTO preferences (key, value_json, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
    )
    .run(GITHUB_TOKEN_PREF_KEY, JSON.stringify({ token: cleaned }), nowIso());
}

export function clearStoredGithubToken(dbStore: ProcuratorDatabase): void {
  dbStore.db.prepare('DELETE FROM preferences WHERE key = ?').run(GITHUB_TOKEN_PREF_KEY);
}

export async function checkForGitHubRelease(options: {
  repoOwner?: string;
  repoName?: string;
  githubToken?: string;
  channel?: 'stable' | 'beta';
}): Promise<AppUpdateInfo> {
  const owner = (options.repoOwner || process.env.PROCURATOR_GITHUB_OWNER || DEFAULT_GITHUB_OWNER).trim();
  const repo = (options.repoName || process.env.PROCURATOR_GITHUB_REPO || DEFAULT_GITHUB_REPO).trim();
  const channel = options.channel === 'beta' ? 'beta' : 'stable';
  const token = options.githubToken?.trim();

  if (!VALID_REPO_SEGMENT.test(owner) || !VALID_REPO_SEGMENT.test(repo)) {
    return {
      currentVersion: APP_VERSION,
      latestVersion: APP_VERSION,
      hasUpdate: false,
      updateAvailable: false,
      isPrivateRepo: true,
      requiresAuth: !token,
      hasTokenConfigured: Boolean(token),
      channel,
      checkedAt: nowIso(),
      releaseNotes: 'Invalid GitHub repository owner or name format.',
    };
  }

  if (!token) {
    return {
      currentVersion: APP_VERSION,
      latestVersion: APP_VERSION,
      hasUpdate: false,
      updateAvailable: false,
      isPrivateRepo: true,
      requiresAuth: true,
      hasTokenConfigured: false,
      channel,
      checkedAt: nowIso(),
      releaseNotes:
        'Private repository access requires a user-provided GitHub Personal Access Token (PAT with repo scope) to check releases automatically. No credentials are embedded in Procurator. Alternatively, use the Manual Update Installer below.',
    };
  }

  try {
    const endpoint =
      channel === 'beta'
        ? `https://api.github.com/repos/${owner}/${repo}/releases?per_page=10`
        : `https://api.github.com/repos/${owner}/${repo}/releases/latest`;
    const headers: Record<string, string> = {
      'User-Agent': 'Procurator-Desktop-Updater',
      Accept: 'application/vnd.github.v3+json',
      Authorization: `Bearer ${token}`,
    };

    const releaseCtrl = new AbortController();
    const releaseTimer = setTimeout(() => releaseCtrl.abort(), 15_000);
    let res: Response;
    try {
      res = await fetch(endpoint, { headers, signal: releaseCtrl.signal });
    } finally {
      clearTimeout(releaseTimer);
    }
    if (!res.ok) {
      if (res.status === 401 || res.status === 403 || res.status === 404) {
        return {
          currentVersion: APP_VERSION,
          latestVersion: APP_VERSION,
          hasUpdate: false,
          updateAvailable: false,
          isPrivateRepo: true,
          requiresAuth: true,
          hasTokenConfigured: true,
          channel,
          checkedAt: nowIso(),
          releaseNotes: `GitHub API returned HTTP ${res.status}. Verify that your repository owner ("${owner}/${repo}") and PAT ("repo" read access) are valid.`,
        };
      }
      throw new Error(`GitHub API HTTP ${res.status}`);
    }

    type GhRelease = {
      tag_name?: string;
      name?: string;
      body?: string;
      published_at?: string;
      prerelease?: boolean;
      draft?: boolean;
      assets?: Array<{
        id: number;
        name: string;
        url: string;
        browser_download_url: string;
        size: number;
      }>;
    };

    let release: GhRelease | undefined;
    if (channel === 'beta') {
      const list = (await res.json()) as GhRelease[];
      release = Array.isArray(list) ? list.find((r) => !r.draft) : undefined;
    } else {
      release = (await res.json()) as GhRelease;
    }

    if (!release) {
      return {
        currentVersion: APP_VERSION,
        latestVersion: APP_VERSION,
        hasUpdate: false,
        updateAvailable: false,
        isPrivateRepo: true,
        requiresAuth: false,
        hasTokenConfigured: true,
        channel,
        checkedAt: nowIso(),
        releaseNotes: 'No published releases found in the repository yet.',
      };
    }

    const tagName = release.tag_name || release.name || APP_VERSION;
    const latestVersion = tagName.replace(/^v/i, '');
    const hasUpdate = compareSemver(latestVersion, APP_VERSION) > 0;

    let downloadUrl: string | undefined;
    let assetApiUrl: string | undefined;
    let installerFilename: string | undefined;
    let expectedSha256: string | undefined;

    if (Array.isArray(release.assets)) {
      // Prefer NSIS setup EXE, then portable EXE, then zip
      const setupExe = release.assets.find((a) => /setup.*\.exe$/i.test(a.name));
      const anyExe = release.assets.find((a) => /\.exe$/i.test(a.name));
      const anyZip = release.assets.find((a) => /\.zip$/i.test(a.name));
      const chosen = setupExe || anyExe || anyZip;
      if (chosen) {
        downloadUrl = chosen.browser_download_url;
        assetApiUrl = chosen.url;
        installerFilename = chosen.name;
      }

      // Optionally resolve SHA256SUMS.txt if published alongside release
      const sumsAsset = release.assets.find((a) => /sha256/i.test(a.name) && a.size < 256 * 1024);
      if (sumsAsset && installerFilename) {
        try {
          const sumCtrl = new AbortController();
          const sumTimer = setTimeout(() => sumCtrl.abort(), 10_000);
          let sumRes: Response;
          try {
            sumRes = await fetch(sumsAsset.url, {
              headers: {
                'User-Agent': 'Procurator-Desktop-Updater',
                Accept: 'application/octet-stream',
                Authorization: `Bearer ${token}`,
              },
              signal: sumCtrl.signal,
            });
          } finally {
            clearTimeout(sumTimer);
          }
          if (sumRes.ok) {
            const sumText = await sumRes.text();
            for (const line of sumText.split(/\r?\n/)) {
              if (line.includes(installerFilename)) {
                const m = line.match(/^([a-fA-F0-9]{64})\b/);
                if (m) {
                  expectedSha256 = m[1].toLowerCase();
                  break;
                }
              }
            }
          }
        } catch {
          // Non-fatal if checksum asset cannot be fetched
        }
      }
    }

    return {
      currentVersion: APP_VERSION,
      latestVersion,
      hasUpdate,
      updateAvailable: hasUpdate,
      releaseDate: release.published_at,
      releaseNotes: release.body || `Version ${latestVersion} is ready to install.`,
      downloadUrl,
      assetApiUrl,
      installerFilename,
      sha256: expectedSha256,
      isPrivateRepo: true,
      requiresAuth: false,
      hasTokenConfigured: true,
      channel,
      checkedAt: nowIso(),
    };
  } catch (err) {
    return {
      currentVersion: APP_VERSION,
      latestVersion: APP_VERSION,
      hasUpdate: false,
      updateAvailable: false,
      isPrivateRepo: true,
      requiresAuth: false,
      hasTokenConfigured: Boolean(token),
      channel,
      checkedAt: nowIso(),
      releaseNotes: `Could not connect to GitHub releases: ${err instanceof Error ? err.message : String(err)}. You can still install updates manually using a downloaded installer or zip package.`,
    };
  }
}

function validateAllowedGithubUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('VALIDATION: Invalid download URL');
  }
  if (parsed.protocol !== 'https:' || !ALLOWED_GITHUB_DOWNLOAD_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error('PERMISSION_DENIED: Download URL host is not an allowlisted GitHub HTTPS origin');
  }
  return parsed;
}

export async function downloadReleaseInstaller(
  dbStore: ProcuratorDatabase,
  options: {
    downloadUrl: string;
    filename: string;
    expectedSha256?: string;
    githubToken?: string;
  }
): Promise<StagedUpdatePackage> {
  const parsedUrl = validateAllowedGithubUrl(options.downloadUrl);
  const safeName = path.basename(options.filename.trim());
  if (!safeName || !/\.(exe|msi|zip|procurator)$/i.test(safeName)) {
    throw new Error('VALIDATION: Update package filename must end with .exe, .msi, or .zip');
  }

  const destPath = resolveSafeManagedPath(dbStore.paths.updatesDir, safeName);
  const tmpPath = resolveSafeManagedPath(dbStore.paths.updatesDir, `${safeName}.part`);

  currentDownloadProgress = {
    status: 'downloading',
    percent: 0,
    bytesReceived: 0,
    totalBytes: 0,
    filename: safeName,
    updatedAt: nowIso(),
  };

  try {
    const headers: Record<string, string> = {
      'User-Agent': 'Procurator-Desktop-Updater',
      Accept: parsedUrl.hostname === 'api.github.com' ? 'application/octet-stream' : '*/*',
    };
    if (options.githubToken?.trim()) {
      headers.Authorization = `Bearer ${options.githubToken.trim()}`;
    }

    const connectCtrl = new AbortController();
    const connectTimer = setTimeout(() => connectCtrl.abort(), 30_000);
    let res: Response;
    try {
      res = await fetch(parsedUrl.toString(), { headers, redirect: 'follow', signal: connectCtrl.signal });
    } finally {
      clearTimeout(connectTimer);
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} while downloading ${safeName}`);
    }

    // Verify redirected destination is still safe HTTPS GitHub host
    if (res.url) {
      validateAllowedGithubUrl(res.url);
    }

    const totalBytes = Number(res.headers.get('content-length') || 0);
    currentDownloadProgress.totalBytes = totalBytes;

    const hash = crypto.createHash('sha256');
    const outStream = fs.createWriteStream(tmpPath);

    let received = 0;
    if (res.body) {
      const reader = res.body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            const buf = Buffer.from(value);
            received += buf.length;
            hash.update(buf);
            outStream.write(buf);
            currentDownloadProgress = {
              status: 'downloading',
              percent: totalBytes > 0 ? Math.min(99, Math.round((received / totalBytes) * 100)) : 50,
              bytesReceived: received,
              totalBytes,
              filename: safeName,
              updatedAt: nowIso(),
            };
          }
        }
      } finally {
        reader.releaseLock();
      }
    } else {
      const buf = Buffer.from(await res.arrayBuffer());
      received = buf.length;
      hash.update(buf);
      outStream.write(buf);
    }

    await new Promise<void>((resolve, reject) => {
      outStream.on('finish', resolve);
      outStream.on('error', reject);
      outStream.end();
    });

    currentDownloadProgress.status = 'verifying';
    currentDownloadProgress.updatedAt = nowIso();

    const actualSha256 = hash.digest('hex').toLowerCase();
    if (options.expectedSha256 && options.expectedSha256.trim().toLowerCase() !== actualSha256) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // ignore
      }
      throw new Error(
        `CHECKSUM_MISMATCH: Expected SHA-256 ${options.expectedSha256}, got ${actualSha256}`
      );
    }

    fs.renameSync(tmpPath, destPath);
    const stat = fs.statSync(destPath);
    const verMatch = safeName.match(/(\d+\.\d+\.\d+)/);

    currentDownloadProgress = {
      status: 'completed',
      percent: 100,
      bytesReceived: stat.size,
      totalBytes: stat.size,
      filename: safeName,
      filePath: destPath,
      sha256: actualSha256,
      updatedAt: nowIso(),
    };

    return {
      filename: safeName,
      sizeBytes: stat.size,
      sha256: actualSha256,
      version: verMatch ? verMatch[1] : undefined,
      createdAt: stat.mtime.toISOString(),
      filePath: destPath,
    };
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore
    }
    const msg = err instanceof Error ? err.message : String(err);
    currentDownloadProgress = {
      status: 'error',
      percent: 0,
      bytesReceived: 0,
      totalBytes: 0,
      filename: safeName,
      error: msg,
      updatedAt: nowIso(),
    };
    throw err;
  }
}

export function listStagedUpdatePackages(updatesDir: string): StagedUpdatePackage[] {
  const list: StagedUpdatePackage[] = [];
  if (!fs.existsSync(updatesDir)) return list;

  for (const f of fs.readdirSync(updatesDir)) {
    if (!/\.(exe|zip|msi)$/i.test(f)) continue;
    try {
      const full = resolveSafeManagedPath(updatesDir, f);
      const stat = fs.statSync(full);
      if (!stat.isFile()) continue;

      const hash = crypto.createHash('sha256');
      hash.update(fs.readFileSync(full));
      const sha256 = hash.digest('hex');

      const verMatch = f.match(/(\d+\.\d+\.\d+)/);
      list.push({
        filename: f,
        sizeBytes: stat.size,
        sha256,
        version: verMatch ? verMatch[1] : undefined,
        createdAt: stat.mtime.toISOString(),
        filePath: full,
      });
    } catch {
      // skip invalid file
    }
  }

  return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function createPreUpdateRecoveryBackup(dbStore: ProcuratorDatabase): {
  filename: string;
  filePath: string;
  sizeBytes: number;
  verified: boolean;
  schemaVersion: number;
} {
  const record = createVerifiedBackupFile(dbStore, 'full', 'pre-update-safety');

  const verification = verifyBackupFileOnDisk(record.filePath);
  if (!verification.valid) {
    throw new Error(`PRE_UPDATE_BACKUP_FAILED_VERIFICATION: ${verification.errors.join('; ')}`);
  }

  return {
    filename: record.filename,
    filePath: record.filePath,
    sizeBytes: record.sizeBytes,
    verified: true,
    schemaVersion: verification.schemaVersion,
  };
}
