import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { ProcuratorDatabase } from './src/server/db';
import { createApiRouter } from './src/server/routes';
import { LanSyncListenerManager } from './src/server/lanSyncListener';
import { LanSyncService } from './src/server/lanSyncService';
import { registerNotificationReconcileHook } from './src/server/offlineNotificationService';
import { syncWindowsTaskScheduler } from './src/electron/notificationHelperCore';
import { cancelAllPresentationConversions } from './src/server/presentationRenderService';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';
const isSafeMode =
  process.argv.includes('--safe-mode') ||
  String(process.env.PROCURATOR_SAFE_MODE || '').trim() === '1';

function emitStage(stage: string, message: string, extra?: Record<string, unknown>): void {
  try {
    console.log(
      `[PROCURATOR_STAGE] ${JSON.stringify({ stage, message, safeMode: isSafeMode, ...(extra || {}) })}`
    );
  } catch {
    // ignore stdout formatting error
  }
}

function resolveDistDir(): string {
  const candidates = [
    process.env.PROCURATOR_DIST_DIR,
    process.env.PROCURATOR_APP_DIR ? path.resolve(process.env.PROCURATOR_APP_DIR, 'dist') : undefined,
    path.resolve(process.cwd(), 'dist'),
    typeof __dirname !== 'undefined' ? path.resolve(__dirname) : undefined,
    typeof __dirname !== 'undefined' ? path.resolve(__dirname, 'dist') : undefined,
    typeof __dirname !== 'undefined' ? path.resolve(__dirname, '..', 'dist') : undefined,
  ].filter((p): p is string => Boolean(p));

  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) {
      return dir;
    }
  }
  return path.resolve(process.cwd(), 'dist');
}

export function buildProcuratorCspHeader(prod: boolean): string {
  const directives = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "form-action 'self'",
    "script-src 'self' 'unsafe-inline' blob: https://www.youtube.com https://s.ytimg.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' blob: data: https:",
    "media-src 'self' blob: data:",
    "worker-src 'self' blob:",
    "frame-src 'self' blob: data: https://www.youtube.com https://www.youtube-nocookie.com",
    "connect-src 'self' https://www.youtube.com https://www.youtube-nocookie.com ws: wss:",
  ];
  if (prod) {
    directives.push("frame-ancestors 'self'");
  }
  return directives.join('; ');
}

export async function startServer() {
  const app = express();
  app.use((_req, res, next) => {
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Content-Security-Policy', buildProcuratorCspHeader(isProduction));
    next();
  });
  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ extended: true, limit: '50mb' }));

  emitStage('CHECKING_DATABASE', 'Connecting to database...');
  const store = new ProcuratorDatabase(undefined, {
    onProgress: (info) => {
      emitStage('CHECKING_DATABASE', info.message, { migrating: Boolean(info.migrating) });
    },
  });
  emitStage('CHECKING_DATABASE', 'Checking database compatibility...', {
    dbInitMs: store.dbInitMs,
    schemaVersion: store.getSchemaVersion(),
  });

  if (process.platform === 'win32' && !isSafeMode) {
    let syncTimer: ReturnType<typeof setTimeout> | null = null;
    registerNotificationReconcileHook((payload, rootDir) => {
      if (syncTimer) clearTimeout(syncTimer);
      syncTimer = setTimeout(() => {
        const helperScriptPath = path.join(resolveDistDir(), 'notification-helper.cjs');
        if (!fs.existsSync(helperScriptPath)) return;
        syncWindowsTaskScheduler({
          dataDir: rootDir,
          payload,
          nodeExePath: process.execPath,
          helperScriptPath,
        }).catch((err) => {
          console.warn('[notifications] Failed to sync Windows Task Scheduler:', err instanceof Error ? err.message : String(err));
        });
      }, 200);
    });
  }

  const lanListener = new LanSyncListenerManager(store);
  const lanService = new LanSyncService(store);
  const lanConfig = lanService.getConfig();
  if (lanConfig.listenerEnabled) {
    lanListener.start(lanConfig.bindInterface, lanConfig.port);
  }

  app.use('/api', createApiRouter(store, undefined, lanListener));

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = resolveDistDir();
    const assetsPrefix = path.resolve(distDir, 'assets') + path.sep;
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          const lower = filePath.toLowerCase();
          if (lower.endsWith('index.html')) {
            // Never cache index.html so upgrades always point to current hashed JS chunks
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
            res.setHeader('Pragma', 'no-cache');
            return;
          }
          if (lower.endsWith('.wasm')) {
            res.setHeader('Content-Type', 'application/wasm');
          } else if (lower.endsWith('.mjs') || lower.endsWith('.js')) {
            res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
          } else if (lower.endsWith('.bcmap')) {
            res.setHeader('Content-Type', 'application/octet-stream');
          }
          if (path.resolve(filePath).startsWith(assetsPrefix)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.use('/pdfjs', (_req, res) => {
      res.status(404).end('PDF.js asset not found');
    });
    app.use('/assets', (_req, res) => {
      res.status(404).end('Asset not found');
    });
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return new Promise<{ app: express.Express; store: ProcuratorDatabase; port: number }>((resolve, reject) => {
    const host = process.env.PROCURATOR_HOST || (isProduction ? '127.0.0.1' : '0.0.0.0');
    const httpServer = app.listen(PORT, host, () => {
      console.log(
        `Procurator server running at http://localhost:${PORT} (storage: ${store.paths.rootDir}, dbInitMs: ${store.dbInitMs}, safeMode: ${isSafeMode})`
      );
      resolve({ app, store, port: PORT });
    });
    httpServer.keepAliveTimeout = 65_000;
    httpServer.headersTimeout = 66_000;
    httpServer.on('error', (err) => {
      reject(err);
    });
  });
}

let shutdownHooksInstalled = false;
if (!shutdownHooksInstalled) {
  shutdownHooksInstalled = true;
  const handleShutdown = () => {
    cancelAllPresentationConversions();
  };
  process.once('SIGINT', () => {
    handleShutdown();
    process.exit(0);
  });
  process.once('SIGTERM', () => {
    handleShutdown();
    process.exit(0);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Procurator server:', err);
  process.exit(1);
});
