import type { Request, Response, Router } from 'express';
import type { ProcuratorDatabase } from './db';
import { LanSyncListenerManager } from './lanSyncListener';
import { LanSyncService } from './lanSyncService';

export function mountLanSyncRoutes(
  router: Router,
  store: ProcuratorDatabase,
  listenerManager: LanSyncListenerManager
): void {
  const service = new LanSyncService(store);

  router.get('/lan-sync/config', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const config = service.getConfig();
    const status = listenerManager.getStatus();
    res.json({
      ...config,
      ...status,
    });
  });

  router.put('/lan-sync/config', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const patch = req.body as {
        listenerEnabled?: boolean;
        bindInterface?: string;
        port?: number;
        autoImport?: boolean;
      };
      const updated = service.updateConfig(patch);
      if (updated.listenerEnabled) {
        listenerManager.start(updated.bindInterface, updated.port);
      } else {
        listenerManager.stop();
      }
      res.json({
        ...updated,
        ...listenerManager.getStatus(),
      });
    } catch (err) {
      res.status(400).json({ error: 'CONFIG_UPDATE_FAILED', message: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get('/lan-sync/devices', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(service.getDevices());
  });

  router.post('/lan-sync/devices', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const deviceName = String(req.body?.deviceName || 'Mobile Peer').trim();
      const result = service.pairDevice(deviceName);
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: 'PAIRING_FAILED', message: err instanceof Error ? err.message : String(err) });
    }
  });

  router.delete('/lan-sync/devices/:deviceId', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      service.revokeDevice(req.params.deviceId);
      res.json({ revoked: true });
    } catch (err) {
      res.status(400).json({ error: 'REVOKE_FAILED', message: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get('/lan-sync/inbox', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(service.getInboxItems());
  });

  router.post('/lan-sync/inbox/:id/import', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const { accountId, activityCategoryId } = req.body as { accountId?: string; activityCategoryId?: string };
      service.importInboxItem(req.params.id, { accountId, activityCategoryId });
      res.json({ imported: true });
    } catch (err) {
      res.status(400).json({ error: 'IMPORT_FAILED', message: err instanceof Error ? err.message : String(err) });
    }
  });

  router.delete('/lan-sync/inbox/:id', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      service.deleteInboxItem(req.params.id);
      res.json({ deleted: true });
    } catch (err) {
      res.status(400).json({ error: 'DELETE_FAILED', message: err instanceof Error ? err.message : String(err) });
    }
  });
}
