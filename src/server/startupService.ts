import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response, Router } from 'express';
import multer from 'multer';
import { DEFAULT_PREFERENCES } from '../shared/themes';
import type { AppPreferences, StartupPreferences, StartupVideoMetadata } from '../shared/types';
import { APP_VERSION } from '../shared/version';
import { sanitizeDiagnosticText } from '../shared/startupStateMachine';
import { nowIso, type ProcuratorDatabase, resolveSafeManagedPath } from './db';

export interface VideoSignatureValidation {
  valid: boolean;
  format: 'mp4' | 'webm' | 'unknown';
  error?: string;
}

export function validateVideoMagicBytes(filePath: string): VideoSignatureValidation {
  try {
    if (!fs.existsSync(filePath)) {
      return { valid: false, format: 'unknown', error: 'File does not exist' };
    }
    const stat = fs.statSync(filePath);
    if (stat.size < 16) {
      return { valid: false, format: 'unknown', error: 'File is too small to be a valid video' };
    }
    const fd = fs.openSync(filePath, 'r');
    const buffer = Buffer.alloc(16);
    const bytesRead = fs.readSync(fd, buffer, 0, 16, 0);
    fs.closeSync(fd);

    if (bytesRead < 8) {
      return { valid: false, format: 'unknown', error: 'Incomplete file header' };
    }

    // WebM EBML header signature: 1A 45 DF A3
    if (buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) {
      return { valid: true, format: 'webm' };
    }

    // MP4 signature: bytes 4..7 contain 'ftyp'
    if (buffer.toString('latin1', 4, 8) === 'ftyp') {
      return { valid: true, format: 'mp4' };
    }

    return {
      valid: false,
      format: 'unknown',
      error: 'Unsupported file signature. Only MP4 (H.264) and WebM (VP8/VP9) video files are accepted.',
    };
  } catch (err) {
    return {
      valid: false,
      format: 'unknown',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export interface ActiveVideoInfo {
  found: boolean;
  filePath: string;
  format: 'mp4' | 'webm' | string;
  isCustom: boolean;
  filename: string;
  sizeBytes: number;
  updatedAt: string;
}

export function getStartupVideoInfo(
  store: ProcuratorDatabase,
  customVideoFile: string | null | undefined
): ActiveVideoInfo | null {
  // 1. Check custom video in permanent startupDir
  if (customVideoFile && typeof customVideoFile === 'string' && customVideoFile.trim().length > 0) {
    try {
      const customPath = resolveSafeManagedPath(store.paths.startupDir, customVideoFile.trim());
      if (fs.existsSync(customPath) && fs.statSync(customPath).isFile()) {
        const stat = fs.statSync(customPath);
        const ext = path.extname(customPath).toLowerCase().replace('.', '');
        return {
          found: true,
          filePath: customPath,
          format: ext === 'webm' ? 'webm' : 'mp4',
          isCustom: true,
          filename: path.basename(customPath),
          sizeBytes: stat.size,
          updatedAt: stat.mtime.toISOString(),
        };
      }
    } catch {
      // Ignore unresolvable or invalid path and proceed to default fallback
    }
  }

  // 2. Check default built-in video locations across dev, dist, and packaged ASAR directories
  const baseDirs = [
    process.env.PROCURATOR_DIST_DIR ? path.resolve(process.env.PROCURATOR_DIST_DIR) : null,
    process.env.PROCURATOR_APP_DIR ? path.resolve(process.env.PROCURATOR_APP_DIR) : null,
    process.cwd(),
  ].filter((d): d is string => Boolean(d));

  const candidateDefaultPaths: string[] = [];
  for (const base of baseDirs) {
    candidateDefaultPaths.push(
      path.join(base, 'assets', 'startup', 'procurator-intro.mp4'),
      path.join(base, 'assets', 'startup', 'procurator-intro.webm'),
      path.join(base, 'public', 'assets', 'startup', 'procurator-intro.mp4'),
      path.join(base, 'public', 'assets', 'startup', 'procurator-intro.webm'),
      path.join(base, 'dist', 'assets', 'startup', 'procurator-intro.mp4'),
      path.join(base, 'dist', 'assets', 'startup', 'procurator-intro.webm')
    );
  }

  for (const candidate of candidateDefaultPaths) {
    if (fs.existsSync(candidate)) {
      try {
        const stat = fs.statSync(candidate);
        if (stat.isFile() && stat.size > 0) {
          const ext = path.extname(candidate).toLowerCase().replace('.', '');
          return {
            found: true,
            filePath: candidate,
            format: ext === 'webm' ? 'webm' : 'mp4',
            isCustom: false,
            filename: path.basename(candidate),
            sizeBytes: stat.size,
            updatedAt: stat.mtime.toISOString(),
          };
        }
      } catch {
        // Continue checking
      }
    }
  }

  return null;
}

export function streamVideoWithRange(
  filePath: string,
  format: string,
  req: Request,
  res: Response
): void {
  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const mimeType = format === 'webm' ? 'video/webm' : 'video/mp4';

  const range = req.headers.range;
  if (range) {
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;

    if (isNaN(start) || start >= fileSize || end >= fileSize || start > end) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`);
      res.end();
      return;
    }

    const chunkSize = end - start + 1;
    const fileStream = fs.createReadStream(filePath, { start, end });

    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunkSize,
      'Content-Type': mimeType,
      'Cache-Control': 'no-cache',
    });

    fileStream.pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Length': fileSize,
      'Accept-Ranges': 'bytes',
      'Content-Type': mimeType,
      'Cache-Control': 'no-cache',
    });

    fs.createReadStream(filePath).pipe(res);
  }
}

export function mountStartupRoutes(
  router: Router,
  store: ProcuratorDatabase,
  getPreferences: () => AppPreferences,
  savePreferences: (updated: AppPreferences) => void
): void {
  // 50 MB file size limit as mandated by specification
  const startupVideoUpload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, store.paths.startupDir),
      filename: (_req, file, cb) => {
        const cleanName = path
          .basename(file.originalname)
          .replace(/[^A-Za-z0-9._-]/g, '_')
          .slice(0, 80);
        cb(null, `tmp-upload-${Date.now()}-${cleanName}`);
      },
    }),
    limits: { fileSize: 50 * 1024 * 1024 },
  });

  // 1. Startup Status
  router.get('/startup/status', (_req: Request, res: Response) => {
    const prefs = getPreferences();
    const activeVideo = getStartupVideoInfo(store, prefs.startup?.customVideoFile);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ready: true,
      dbConnected: true,
      schemaVersion: store.getSchemaVersion(),
      appVersion: APP_VERSION,
      startup: prefs.startup || DEFAULT_PREFERENCES.startup,
      hasVideo: Boolean(activeVideo),
      activeVideo: activeVideo
        ? {
            filename: activeVideo.filename,
            format: activeVideo.format,
            isCustom: activeVideo.isCustom,
            sizeBytes: activeVideo.sizeBytes,
          }
        : null,
    });
  });

  // 2. Stream Active Startup Video
  router.get('/startup/video', (req: Request, res: Response) => {
    const prefs = getPreferences();
    const activeVideo = getStartupVideoInfo(store, prefs.startup?.customVideoFile);

    if (!activeVideo) {
      res.status(404).json({
        error: 'NO_VIDEO',
        message: 'No startup video configured or available',
      });
      return;
    }

    try {
      streamVideoWithRange(activeVideo.filePath, activeVideo.format, req, res);
    } catch (err) {
      res.status(500).json({
        error: 'VIDEO_STREAM_ERROR',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // 3. Video Metadata
  router.get('/startup/video/metadata', (_req: Request, res: Response) => {
    const prefs = getPreferences();
    const activeVideo = getStartupVideoInfo(store, prefs.startup?.customVideoFile);
    res.setHeader('Cache-Control', 'no-store');

    if (!activeVideo) {
      res.json({
        hasVideo: false,
        isCustom: false,
      });
      return;
    }

    const customMeta = prefs.startup?.customVideoMetadata;

    res.json({
      hasVideo: true,
      isCustom: activeVideo.isCustom,
      filename: activeVideo.filename,
      format: activeVideo.format,
      sizeBytes: activeVideo.sizeBytes,
      updatedAt: activeVideo.updatedAt,
      durationSec: customMeta?.durationSec,
      width: customMeta?.width,
      height: customMeta?.height,
      resolution: customMeta?.resolution || '1280x720',
    });
  });

  // 4. Video Upload
  router.post('/startup/video/upload', startupVideoUpload.single('file'), (req: Request, res: Response) => {
    if (!req.file) {
      res.status(400).json({ error: 'VALIDATION', message: 'No video file uploaded' });
      return;
    }

    const tempPath = req.file.path;

    // Validate magic bytes & container signature
    const validation = validateVideoMagicBytes(tempPath);
    if (!validation.valid || validation.format === 'unknown') {
      try {
        fs.unlinkSync(tempPath);
      } catch {
        // ignore
      }
      res.status(400).json({
        error: 'INVALID_VIDEO',
        message: validation.error || 'Invalid video file signature or unsupported format',
      });
      return;
    }

    try {
      const ext = validation.format === 'webm' ? '.webm' : '.mp4';
      const targetFilename = `custom-intro-${Date.now()}${ext}`;
      const finalPath = resolveSafeManagedPath(store.paths.startupDir, targetFilename);

      // Move temp file to final managed path
      fs.renameSync(tempPath, finalPath);

      const stat = fs.statSync(finalPath);
      const prefs = getPreferences();

      // Clean up previous custom video if different
      if (prefs.startup?.customVideoFile && prefs.startup.customVideoFile !== targetFilename) {
        try {
          const oldPath = resolveSafeManagedPath(store.paths.startupDir, prefs.startup.customVideoFile);
          if (fs.existsSync(oldPath)) {
            fs.unlinkSync(oldPath);
          }
        } catch {
          // ignore cleanup error
        }
      }

      const metadata: StartupVideoMetadata = {
        filename: targetFilename,
        format: validation.format,
        sizeBytes: stat.size,
        durationSec: req.body?.durationSec ? Number(req.body.durationSec) : undefined,
        width: req.body?.width ? Number(req.body.width) : undefined,
        height: req.body?.height ? Number(req.body.height) : undefined,
        resolution: req.body?.resolution ? String(req.body.resolution) : undefined,
        isCustom: true,
        relativePath: targetFilename,
        updatedAt: nowIso(),
      };

      const updatedStartup: StartupPreferences = {
        ...(prefs.startup || DEFAULT_PREFERENCES.startup),
        customVideoFile: targetFilename,
        customVideoMetadata: metadata,
        style: 'video',
      };

      const updatedPrefs: AppPreferences = {
        ...prefs,
        startup: updatedStartup,
      };

      savePreferences(updatedPrefs);

      res.status(201).json({
        success: true,
        message: 'Startup video imported successfully into managed storage',
        metadata,
        startup: updatedStartup,
      });
    } catch (err) {
      try {
        if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
      } catch {
        // ignore
      }
      res.status(500).json({
        error: 'IMPORT_FAILED',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // 5. Remove Custom Video
  router.delete('/startup/video', (_req: Request, res: Response) => {
    const prefs = getPreferences();
    const customFile = prefs.startup?.customVideoFile;

    if (customFile) {
      try {
        const filePath = resolveSafeManagedPath(store.paths.startupDir, customFile);
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
        }
      } catch {
        // ignore
      }
    }

    const defaultVideo = getStartupVideoInfo(store, null);
    const updatedStartup: StartupPreferences = {
      ...(prefs.startup || DEFAULT_PREFERENCES.startup),
      customVideoFile: null,
      customVideoMetadata: null,
      style: defaultVideo ? 'video' : 'animated-logo',
    };

    savePreferences({
      ...prefs,
      startup: updatedStartup,
    });

    res.json({
      success: true,
      message: 'Custom startup video removed',
      startup: updatedStartup,
    });
  });

  // 6. Reset Startup Configuration to Defaults
  router.post('/startup/reset', (_req: Request, res: Response) => {
    const prefs = getPreferences();
    const customFile = prefs.startup?.customVideoFile;

    if (customFile) {
      try {
        const filePath = resolveSafeManagedPath(store.paths.startupDir, customFile);
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
        }
      } catch {
        // ignore
      }
    }

    const defaultVideo = getStartupVideoInfo(store, null);
    const resetStartup: StartupPreferences = {
      ...DEFAULT_PREFERENCES.startup,
      style: defaultVideo ? 'video' : 'animated-logo',
    };

    savePreferences({
      ...prefs,
      startup: resetStartup,
    });

    res.json({
      success: true,
      message: 'Startup preferences restored to defaults',
      startup: resetStartup,
    });
  });

  // 7. Startup Diagnostics & Sanitized Log Tail (behind App Lock)
  router.get('/startup/diagnostics', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const logPath = path.join(store.paths.logsDir, 'startup.log');
    let logTail = '';
    try {
      if (fs.existsSync(logPath)) {
        const lines = fs.readFileSync(logPath, 'utf-8').split(/\r?\n/).filter(Boolean);
        logTail = sanitizeDiagnosticText(lines.slice(-120).join('\n'));
      }
    } catch {
      logTail = '';
    }
    res.json({
      appVersion: APP_VERSION,
      schemaVersion: store.getSchemaVersion(),
      dbInitMs: store.dbInitMs,
      dbConnected: store.ping(),
      safeMode:
        process.argv.includes('--safe-mode') ||
        String(process.env.PROCURATOR_SAFE_MODE || '').trim() === '1',
      dataDir: store.paths.rootDir,
      logPath,
      logTail,
    });
  });
}
