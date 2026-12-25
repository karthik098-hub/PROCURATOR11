import http from 'node:http';
import type { ProcuratorDatabase } from './db';
import { decryptLanSyncRequest, encryptLanSyncResponse, LanSyncService } from './lanSyncService';

export class LanSyncListenerManager {
  private server: http.Server | null = null;
  private currentPort = 48765;
  private currentInterface = '127.0.0.1';
  private running = false;

  constructor(private store: ProcuratorDatabase) {}

  public getStatus(): { running: boolean; port: number; bindInterface: string } {
    return {
      running: this.running,
      port: this.currentPort,
      bindInterface: this.currentInterface,
    };
  }

  public start(bindInterface: string, port: number): void {
    this.stop();
    const service = new LanSyncService(this.store);
    const config = service.getConfig();
    if (!config.listenerEnabled) {
      return;
    }

    this.currentInterface = bindInterface || config.bindInterface || '127.0.0.1';
    this.currentPort = port || config.port || 48765;

    this.server = http.createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      if (req.method !== 'POST' || req.url !== '/procurator-sync/v1/exchange') {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'NOT_FOUND' }));
        return;
      }

      const secRow = this.store.db.prepare('SELECT app_lock_enabled FROM security_config WHERE id = ?').get('default') as { app_lock_enabled: number } | undefined;
      const isLocked = secRow?.app_lock_enabled === 1;
      if (isLocked) {
        res.writeHead(423, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'APP_LOCKED', message: 'Application is locked. Verify your PIN.' }));
        return;
      }

      let totalBytes = 0;
      const chunks: Buffer[] = [];
      let responded = false;

      const sendJson = (status: number, obj: unknown) => {
        if (responded || res.writableEnded) return;
        responded = true;
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(obj));
      };

      req.setTimeout(25_000, () => {
        sendJson(408, {
          error: 'DATA_SYNC_TIMEOUT',
          message: 'LAN data synchronisation request timed out.',
        });
        req.destroy();
      });

      req.on('error', () => {
        if (!responded && !res.writableEnded) {
          sendJson(400, { error: 'REQUEST_STREAM_ERROR' });
        }
      });

      req.on('data', (chunk: Buffer | string) => {
        if (responded) return;
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.length;
        if (totalBytes > 2101248) {
          sendJson(413, { error: 'PAYLOAD_TOO_LARGE' });
          req.destroy();
          return;
        }
        chunks.push(buf);
      });

      req.on('end', () => {
        if (responded || req.destroyed) return;
        const body = Buffer.concat(chunks).toString('utf-8');
        try {
          const envelope = JSON.parse(body) as {
            version: number;
            deviceId: string;
            requestId: string;
            iv: string;
            ciphertext: string;
          };

          if (!envelope || !envelope.deviceId) {
            sendJson(400, { error: 'INVALID_REQUEST' });
            return;
          }

          const devRow = this.store.db.prepare(
            'SELECT * FROM lan_sync_devices WHERE device_id = ? AND revoked = 0'
          ).get(envelope.deviceId) as { device_id: string; pairing_key_hex: string } | undefined;

          if (!devRow) {
            sendJson(401, { error: 'DEVICE_NOT_PAIRED_OR_REVOKED' });
            return;
          }

          const { decryptedPayload } = decryptLanSyncRequest(envelope, devRow.pairing_key_hex);
          const payload = decryptedPayload as {
            kind?: string;
            entries?: Array<{ id: string; [key: string]: unknown }>;
            wantCatalogue?: boolean;
          };

          if (payload.kind !== 'exchange') {
            sendJson(400, { error: 'UNKNOWN_KIND' });
            return;
          }

          const syncService = new LanSyncService(this.store);
          const exchangeResult = syncService.processExchange(
            envelope.deviceId,
            envelope.requestId,
            payload.entries || [],
            Boolean(payload.wantCatalogue)
          );

          const responseObj = {
            kind: 'receipt',
            requestId: envelope.requestId,
            receivedAt: new Date().toISOString(),
            ...exchangeResult,
          };

          const encryptedResp = encryptLanSyncResponse(
            responseObj,
            envelope.deviceId,
            envelope.requestId,
            devRow.pairing_key_hex
          );

          sendJson(200, encryptedResp);
        } catch (err) {
          sendJson(400, {
            error: 'EXCHANGE_PROCESSING_FAILED',
            message: err instanceof Error ? err.message : String(err),
          });
        }
      });
    });

    this.server.requestTimeout = 30_000;
    this.server.headersTimeout = 15_000;
    this.server.keepAliveTimeout = 5_000;

    this.server.listen(this.currentPort, this.currentInterface, () => {
      this.running = true;
      console.log(`[LanSyncListener] Listening on http://${this.currentInterface}:${this.currentPort}/procurator-sync/v1/exchange`);
    });

    this.server.on('error', (err: NodeJS.ErrnoException) => {
      this.running = false;
      if (err && (err.code === 'EADDRNOTAVAIL' || err.code === 'EADDRINUSE' || err.code === 'EACCES')) {
        console.warn(
          `[LanSyncListener] Unable to bind ${this.currentInterface}:${this.currentPort} (${err.code}); LAN listener idle.`
        );
      } else {
        console.error('[LanSyncListener] Error:', err);
      }
    });
  }

  public stop(): void {
    if (this.server) {
      this.server.close();
      this.server = null;
    }
    this.running = false;
  }
}
