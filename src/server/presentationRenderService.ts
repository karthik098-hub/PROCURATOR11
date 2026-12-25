import { execFile, spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { getLowerExtension, type PresentationCapabilitiesPayload, type PreviewCacheStatsPayload } from '../shared/filePreview';
import { resolveSafeManagedPath } from './db';

export const PRESENTATION_RENDERER_VERSION = 'v2-libreoffice-impress-1';
export const PREVIEW_CACHE_MAX_BYTES = 256 * 1024 * 1024; // 256 MB bounded LRU derivative cache
const CONVERSION_TIMEOUT_MS = 60_000;

export const LIBREOFFICE_CONVERTIBLE_EXTENSIONS = new Set([
  'pptx',
  'ppsx',
  'pptm',
  'ppsm',
  'potx',
  'potm',
  'ppt',
  'pps',
  'pot',
  'odp',
]);

export interface LibreOfficeDetectionResult {
  available: boolean;
  executablePath: string | null;
  version: string | null;
  source: string;
}

export interface PreviewCacheManifestEntry {
  cacheKey: string;
  fileId: string;
  displayName: string;
  relativePath: string;
  sizeBytes: number;
  rendererVersion: string;
  createdAt: string;
  lastAccessedAt: string;
}

interface PreviewCacheManifest {
  version: number;
  entries: Record<string, PreviewCacheManifestEntry>;
}

export interface RenderedPresentationPdfResult {
  ok: true;
  pdfPath: string;
  sizeBytes: number;
  cacheKey: string;
  cacheHit: boolean;
  engine: 'libreoffice-pdf';
}

export interface RenderedPresentationPdfFailure {
  ok: false;
  code: 'RENDER_ENGINE_UNAVAILABLE' | 'UNSUPPORTED_FORMAT' | 'CONVERSION_TIMEOUT' | 'CONVERSION_CANCELLED' | 'CONVERSION_FAILED';
  message: string;
  details?: string;
}

let cachedDetection: LibreOfficeDetectionResult | null = null;
const activeChildProcesses = new Set<ChildProcess>();
const inFlightConversions = new Map<string, Promise<RenderedPresentationPdfResult | RenderedPresentationPdfFailure>>();
let activeConversionWorkers = 0;
const conversionWaitQueue: Array<() => void> = [];

async function acquireConversionSlot(): Promise<void> {
  if (activeConversionWorkers < 1) {
    activeConversionWorkers += 1;
    return;
  }
  await new Promise<void>((resolve) => {
    conversionWaitQueue.push(() => {
      activeConversionWorkers += 1;
      resolve();
    });
  });
}

function releaseConversionSlot(): void {
  activeConversionWorkers = Math.max(0, activeConversionWorkers - 1);
  const next = conversionWaitQueue.shift();
  if (next) next();
}

function terminateChildTree(proc: ChildProcess): void {
  try {
    if (process.platform === 'win32' && proc.pid) {
      execFile('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { shell: false, windowsHide: true }, () => {
        // best effort tree termination
      });
    }
    if (!proc.killed) {
      proc.kill('SIGKILL');
    }
  } catch {
    // ignore already-exited child
  }
}

export function cancelAllPresentationConversions(): void {
  for (const child of Array.from(activeChildProcesses)) {
    terminateChildTree(child);
    activeChildProcesses.delete(child);
  }
}

// Register process exit hooks once so headless soffice never orphans
let exitHooksRegistered = false;
function ensureExitHooks(): void {
  if (exitHooksRegistered) return;
  exitHooksRegistered = true;
  process.once('exit', () => cancelAllPresentationConversions());
}

function execFileQuick(cmd: string, args: string[], timeoutMs = 4000): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      execFile(
        cmd,
        args,
        { shell: false, windowsHide: true, timeout: timeoutMs, maxBuffer: 256 * 1024 },
        (err, stdout) => {
          if (err && !stdout) {
            resolve(null);
            return;
          }
          resolve(String(stdout || '').trim() || null);
        }
      );
    } catch {
      resolve(null);
    }
  });
}

export function getLibreOfficeCandidatePaths(platform = process.platform): Array<{ path: string; source: string }> {
  const candidates: Array<{ path: string; source: string }> = [];

  const envPath = process.env.PROCURATOR_LIBREOFFICE_PATH?.trim();
  if (envPath) {
    candidates.push({ path: envPath, source: 'env:PROCURATOR_LIBREOFFICE_PATH' });
  }

  const procResources = (process as unknown as { resourcesPath?: string }).resourcesPath;
  if (procResources) {
    const exeName = platform === 'win32' ? 'soffice.exe' : 'soffice';
    candidates.push({
      path: path.join(procResources, 'libreoffice', 'program', exeName),
      source: 'bundled:resources',
    });
    candidates.push({
      path: path.join(procResources, 'LibreOffice', 'program', exeName),
      source: 'bundled:resources',
    });
  }

  if (platform === 'win32') {
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    candidates.push(
      { path: path.join(pf, 'LibreOffice', 'program', 'soffice.exe'), source: 'windows:ProgramFiles' },
      { path: path.join(pf86, 'LibreOffice', 'program', 'soffice.exe'), source: 'windows:ProgramFilesX86' },
      { path: path.join(localAppData, 'Programs', 'LibreOffice', 'program', 'soffice.exe'), source: 'windows:LocalAppData' }
    );
  } else if (platform === 'darwin') {
    candidates.push(
      { path: '/Applications/LibreOffice.app/Contents/MacOS/soffice', source: 'macos:Applications' },
      { path: '/opt/homebrew/bin/soffice', source: 'macos:Homebrew' },
      { path: '/usr/local/bin/soffice', source: 'macos:LocalBin' }
    );
  } else {
    candidates.push(
      { path: '/usr/bin/soffice', source: 'linux:/usr/bin/soffice' },
      { path: '/usr/bin/libreoffice', source: 'linux:/usr/bin/libreoffice' },
      { path: '/usr/local/bin/soffice', source: 'linux:/usr/local/bin/soffice' },
      { path: '/snap/bin/libreoffice', source: 'linux:snap' },
      { path: '/app/libreoffice/program/soffice', source: 'linux:flatpak-or-custom' }
    );
  }

  return candidates;
}

export async function detectLibreOfficeExecutable(forceRefresh = false): Promise<LibreOfficeDetectionResult> {
  if (cachedDetection && !forceRefresh) {
    return cachedDetection;
  }

  for (const cand of getLibreOfficeCandidatePaths()) {
    try {
      if (cand.path && fs.existsSync(cand.path)) {
        const st = fs.statSync(cand.path);
        if (st.isFile()) {
          const verOut = await execFileQuick(cand.path, ['--version'], 4000);
          cachedDetection = {
            available: true,
            executablePath: cand.path,
            version: verOut ? verOut.split(/\r?\n/)[0].trim() : null,
            source: cand.source,
          };
          return cachedDetection;
        }
      }
    } catch {
      // continue checking next candidate
    }
  }

  // Fallback PATH resolution
  if (process.platform === 'win32') {
    const whereOut = await execFileQuick('where', ['soffice.exe'], 2500);
    const firstLine = whereOut?.split(/\r?\n/)[0]?.trim();
    if (firstLine && fs.existsSync(firstLine)) {
      const verOut = await execFileQuick(firstLine, ['--version'], 4000);
      cachedDetection = {
        available: true,
        executablePath: firstLine,
        version: verOut ? verOut.split(/\r?\n/)[0].trim() : null,
        source: 'PATH:where',
      };
      return cachedDetection;
    }
  } else {
    for (const cmd of ['soffice', 'libreoffice']) {
      const whichOut = await execFileQuick('which', [cmd], 2500);
      const firstLine = whichOut?.split(/\r?\n/)[0]?.trim();
      if (firstLine && fs.existsSync(firstLine)) {
        const verOut = await execFileQuick(firstLine, ['--version'], 4000);
        cachedDetection = {
          available: true,
          executablePath: firstLine,
          version: verOut ? verOut.split(/\r?\n/)[0].trim() : null,
          source: `PATH:${cmd}`,
        };
        return cachedDetection;
      }
    }
  }

  cachedDetection = {
    available: false,
    executablePath: null,
    version: null,
    source: 'not-found',
  };
  return cachedDetection;
}

export function buildLibreOfficeConvertArgs(opts: {
  userProfileDir: string;
  outDir: string;
  inputPath: string;
}): string[] {
  const profileUrl = pathToFileURL(path.resolve(opts.userProfileDir)).href;
  return [
    '--headless',
    '--norestore',
    '--invisible',
    '--nologo',
    '--nofirststartwizard',
    '--nodefault',
    `-env:UserInstallation=${profileUrl}`,
    '--convert-to',
    'pdf',
    '--outdir',
    path.resolve(opts.outDir),
    path.resolve(opts.inputPath),
  ];
}

export function computePresentationCacheKey(fileId: string, filePath: string): string {
  const st = fs.statSync(filePath);
  const hash = crypto.createHash('sha256');
  hash.update(`${fileId}|${st.size}|${Math.floor(st.mtimeMs)}|${PRESENTATION_RENDERER_VERSION}|`);
  // Hash first and last 64 KB so modified contents within same second invalidate immediately in <1ms
  const sampleLen = Math.min(65536, st.size);
  if (sampleLen > 0) {
    const fd = fs.openSync(filePath, 'r');
    try {
      const head = Buffer.allocUnsafe(sampleLen);
      fs.readSync(fd, head, 0, sampleLen, 0);
      hash.update(head);
      if (st.size > sampleLen) {
        const tail = Buffer.allocUnsafe(sampleLen);
        fs.readSync(fd, tail, 0, sampleLen, st.size - sampleLen);
        hash.update(tail);
      }
    } finally {
      fs.closeSync(fd);
    }
  }
  return hash.digest('hex').slice(0, 40);
}

export function isValidPdfFileHeader(filePath: string): boolean {
  try {
    if (!fs.existsSync(filePath)) return false;
    const st = fs.statSync(filePath);
    if (!st.isFile() || st.size < 32) return false;
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.allocUnsafe(8);
      const n = fs.readSync(fd, buf, 0, 8, 0);
      return n >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-';
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

function readManifest(cacheDir: string): PreviewCacheManifest {
  const manifestPath = path.join(cacheDir, 'manifest.json');
  try {
    if (!fs.existsSync(manifestPath)) return { version: 1, entries: {} };
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as PreviewCacheManifest;
    if (parsed && typeof parsed === 'object' && parsed.entries && typeof parsed.entries === 'object') {
      return parsed;
    }
  } catch {
    // rebuild clean manifest if corrupted
  }
  return { version: 1, entries: {} };
}

function writeManifest(cacheDir: string, manifest: PreviewCacheManifest): void {
  fs.mkdirSync(cacheDir, { recursive: true });
  const target = path.join(cacheDir, 'manifest.json');
  const tmp = path.join(cacheDir, `manifest.${process.pid}.${Date.now()}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2), 'utf8');
  fs.renameSync(tmp, target);
}

export function evictPreviewCacheIfNeeded(
  cacheDir: string,
  maxBytes = PREVIEW_CACHE_MAX_BYTES,
  protectedKey?: string
): PreviewCacheManifest {
  const manifest = readManifest(cacheDir);
  let total = 0;
  for (const key of Object.keys(manifest.entries)) {
    const e = manifest.entries[key];
    try {
      const full = resolveSafeManagedPath(cacheDir, e.relativePath);
      if (!fs.existsSync(full)) {
        delete manifest.entries[key];
        continue;
      }
      const st = fs.statSync(full);
      e.sizeBytes = st.size;
      total += st.size;
    } catch {
      delete manifest.entries[key];
    }
  }

  if (total > maxBytes) {
    const sorted = Object.values(manifest.entries).sort((a, b) =>
      String(a.lastAccessedAt || a.createdAt).localeCompare(String(b.lastAccessedAt || b.createdAt))
    );
    for (const item of sorted) {
      if (total <= maxBytes) break;
      if (protectedKey && item.cacheKey === protectedKey) continue;
      try {
        const full = resolveSafeManagedPath(cacheDir, item.relativePath);
        if (fs.existsSync(full)) fs.unlinkSync(full);
      } catch {
        // ignore unlink failure
      }
      total -= item.sizeBytes;
      delete manifest.entries[item.cacheKey];
    }
  }

  writeManifest(cacheDir, manifest);
  return manifest;
}

export function getPreviewCacheStats(cacheDir: string): PreviewCacheStatsPayload {
  fs.mkdirSync(cacheDir, { recursive: true });
  const manifest = readManifest(cacheDir);
  let count = 0;
  let totalBytes = 0;
  for (const item of Object.values(manifest.entries)) {
    try {
      const full = resolveSafeManagedPath(cacheDir, item.relativePath);
      if (fs.existsSync(full)) {
        count += 1;
        totalBytes += fs.statSync(full).size;
      }
    } catch {
      // ignore invalid
    }
  }
  return {
    entryCount: count,
    totalBytes,
    maxBytes: PREVIEW_CACHE_MAX_BYTES,
    cacheDir,
  };
}

export function clearPreviewCache(cacheDir: string): { deletedCount: number; freedBytes: number } {
  if (!fs.existsSync(cacheDir)) {
    fs.mkdirSync(cacheDir, { recursive: true });
    return { deletedCount: 0, freedBytes: 0 };
  }
  const manifest = readManifest(cacheDir);
  let deletedCount = 0;
  let freedBytes = 0;
  for (const item of Object.values(manifest.entries)) {
    try {
      const full = resolveSafeManagedPath(cacheDir, item.relativePath);
      if (fs.existsSync(full)) {
        freedBytes += fs.statSync(full).size;
        fs.unlinkSync(full);
        deletedCount += 1;
      }
    } catch {
      // ignore
    }
  }
  for (const entry of fs.readdirSync(cacheDir)) {
    if (entry.endsWith('.pdf') || entry.startsWith('work-')) {
      const full = path.join(cacheDir, entry);
      try {
        const st = fs.statSync(full);
        if (st.isFile()) {
          freedBytes += st.size;
          fs.unlinkSync(full);
          deletedCount += 1;
        } else if (st.isDirectory()) {
          fs.rmSync(full, { recursive: true, force: true });
        }
      } catch {
        // ignore
      }
    }
  }
  writeManifest(cacheDir, { version: 1, entries: {} });
  return { deletedCount, freedBytes };
}

export async function getPresentationCapabilities(
  cacheDir: string,
  forceRefresh = false
): Promise<PresentationCapabilitiesPayload> {
  const det = await detectLibreOfficeExecutable(forceRefresh);
  return {
    libreOfficeAvailable: det.available,
    libreOfficePath: det.executablePath,
    libreOfficeVersion: det.version,
    detectionSource: det.source,
    supportedConvertExtensions: Array.from(LIBREOFFICE_CONVERTIBLE_EXTENSIONS),
    cache: getPreviewCacheStats(cacheDir),
  };
}

async function runLibreOfficeToPdf(opts: {
  executablePath: string;
  sourceFilePath: string;
  sourceExt: string;
  destPdfPath: string;
}): Promise<{ ok: true } | RenderedPresentationPdfFailure> {
  ensureExitHooks();
  await acquireConversionSlot();

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-lo-'));
  const profileDir = path.join(workDir, 'profile');
  const outDir = path.join(workDir, 'out');
  fs.mkdirSync(profileDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });

  const safeExt = /^[a-z0-9]{1,8}$/i.test(opts.sourceExt) ? opts.sourceExt.toLowerCase() : 'pptx';
  const stagedInput = path.join(workDir, `presentation.${safeExt}`);
  const expectedOutPdf = path.join(outDir, 'presentation.pdf');

  try {
    // Copy original read-only so source file in managed storage is never modified or locked
    fs.copyFileSync(opts.sourceFilePath, stagedInput);
    const args = buildLibreOfficeConvertArgs({
      userProfileDir: profileDir,
      outDir,
      inputPath: stagedInput,
    });

    const outcome = await new Promise<{ ok: true } | RenderedPresentationPdfFailure>((resolve) => {
      let settled = false;
      let timedOut = false;
      let stderrBuf = '';

      const finish = (res: { ok: true } | RenderedPresentationPdfFailure) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(res);
      };

      const child = spawn(opts.executablePath, args, {
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      activeChildProcesses.add(child);

      const timer = setTimeout(() => {
        timedOut = true;
        terminateChildTree(child);
        finish({
          ok: false,
          code: 'CONVERSION_TIMEOUT',
          message: 'LibreOffice conversion timed out after 60 seconds.',
        });
      }, CONVERSION_TIMEOUT_MS);

      child.stderr?.on('data', (chunk: Buffer | string) => {
        if (stderrBuf.length < 4000) stderrBuf += String(chunk);
      });

      child.on('error', (err) => {
        activeChildProcesses.delete(child);
        finish({
          ok: false,
          code: 'CONVERSION_FAILED',
          message: 'Failed to launch LibreOffice Impress conversion engine.',
          details: err.message,
        });
      });

      child.on('close', (code, signal) => {
        activeChildProcesses.delete(child);
        if (timedOut) return;
        if (signal === 'SIGKILL' || signal === 'SIGTERM') {
          finish({
            ok: false,
            code: 'CONVERSION_CANCELLED',
            message: 'Presentation conversion was cancelled.',
          });
          return;
        }
        if (code !== 0 || !fs.existsSync(expectedOutPdf) || !isValidPdfFileHeader(expectedOutPdf)) {
          finish({
            ok: false,
            code: 'CONVERSION_FAILED',
            message: 'LibreOffice Impress could not convert this presentation into a valid PDF.',
            details: stderrBuf.trim().slice(0, 400) || `Exit code ${String(code)}`,
          });
          return;
        }
        finish({ ok: true });
      });
    });

    if (!outcome.ok) return outcome;

    fs.mkdirSync(path.dirname(opts.destPdfPath), { recursive: true });
    const tmpDest = `${opts.destPdfPath}.${process.pid}.tmp`;
    fs.copyFileSync(expectedOutPdf, tmpDest);
    fs.renameSync(tmpDest, opts.destPdfPath);
    return { ok: true };
  } finally {
    releaseConversionSlot();
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup error
    }
  }
}

export async function renderPresentationToCachedPdf(opts: {
  fileId: string;
  sourceFilePath: string;
  displayName: string;
  cacheDir: string;
}): Promise<RenderedPresentationPdfResult | RenderedPresentationPdfFailure> {
  const ext = getLowerExtension(opts.displayName);
  if (!LIBREOFFICE_CONVERTIBLE_EXTENSIONS.has(ext) && ext !== '') {
    return {
      ok: false,
      code: 'UNSUPPORTED_FORMAT',
      message: `Format ".${ext}" is not a supported presentation extension.`,
    };
  }

  const det = await detectLibreOfficeExecutable(false);
  if (!det.available || !det.executablePath) {
    return {
      ok: false,
      code: 'RENDER_ENGINE_UNAVAILABLE',
      message:
        'LibreOffice Impress is not installed on this device. Using Procurator built-in slide renderer instead.',
    };
  }

  fs.mkdirSync(opts.cacheDir, { recursive: true });
  const cacheKey = computePresentationCacheKey(opts.fileId, opts.sourceFilePath);
  const relPdf = `${cacheKey}.pdf`;
  const cachedPdfPath = resolveSafeManagedPath(opts.cacheDir, relPdf);

  // Return cached PDF if valid
  if (fs.existsSync(cachedPdfPath)) {
    if (isValidPdfFileHeader(cachedPdfPath)) {
      const st = fs.statSync(cachedPdfPath);
      const manifest = readManifest(opts.cacheDir);
      const ts = new Date().toISOString();
      manifest.entries[cacheKey] = {
        cacheKey,
        fileId: opts.fileId,
        displayName: opts.displayName,
        relativePath: relPdf,
        sizeBytes: st.size,
        rendererVersion: PRESENTATION_RENDERER_VERSION,
        createdAt: manifest.entries[cacheKey]?.createdAt || ts,
        lastAccessedAt: ts,
      };
      writeManifest(opts.cacheDir, manifest);
      return {
        ok: true,
        pdfPath: cachedPdfPath,
        sizeBytes: st.size,
        cacheKey,
        cacheHit: true,
        engine: 'libreoffice-pdf',
      };
    }
    // Auto-purge corrupt cached PDF
    try {
      fs.unlinkSync(cachedPdfPath);
    } catch {
      // ignore
    }
  }

  // Single-flight deduplication per cacheKey
  const existingPromise = inFlightConversions.get(cacheKey);
  if (existingPromise) {
    return await existingPromise;
  }

  const task = (async (): Promise<RenderedPresentationPdfResult | RenderedPresentationPdfFailure> => {
    const conv = await runLibreOfficeToPdf({
      executablePath: det.executablePath!,
      sourceFilePath: opts.sourceFilePath,
      sourceExt: ext || 'pptx',
      destPdfPath: cachedPdfPath,
    });
    if (!conv.ok) return conv;

    const st = fs.statSync(cachedPdfPath);
    const ts = new Date().toISOString();
    const manifest = readManifest(opts.cacheDir);
    manifest.entries[cacheKey] = {
      cacheKey,
      fileId: opts.fileId,
      displayName: opts.displayName,
      relativePath: relPdf,
      sizeBytes: st.size,
      rendererVersion: PRESENTATION_RENDERER_VERSION,
      createdAt: ts,
      lastAccessedAt: ts,
    };
    writeManifest(opts.cacheDir, manifest);
    evictPreviewCacheIfNeeded(opts.cacheDir, PREVIEW_CACHE_MAX_BYTES, cacheKey);

    return {
      ok: true,
      pdfPath: cachedPdfPath,
      sizeBytes: st.size,
      cacheKey,
      cacheHit: false,
      engine: 'libreoffice-pdf',
    };
  })();

  inFlightConversions.set(cacheKey, task);
  try {
    return await task;
  } finally {
    inFlightConversions.delete(cacheKey);
  }
}
