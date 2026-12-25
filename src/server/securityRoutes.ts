import type { NextFunction, Request, Response, Router } from 'express';
import multer from 'multer';
import type { LockScreenAppearance } from '../shared/securityTypes';
import type { ProcuratorDatabase } from './db';
import { clearDocumentReaderCaches } from './documentReaderService';
import { SecurityError, SecurityService } from './securityService';

export function extractAppToken(req: Request): string | null {
  const headerToken = req.header('x-procurator-app-token');
  if (headerToken && headerToken.trim()) return headerToken.trim();
  const auth = req.header('authorization');
  if (auth && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return null;
}

export function extractVaultToken(req: Request): string | null {
  const token = req.header('x-procurator-vault-token');
  return token && token.trim() ? token.trim() : null;
}

const LOCKED_ALLOWLIST = new Set<string>([
  'GET:/health',
  'GET:/security/status',
  'GET:/security/lock-appearance',
  'POST:/security/app/unlock',
  'POST:/security/app/recover',
  'POST:/security/app/lock',
]);

/**
 * Trusted server-side authorization boundary.
 * While Application Lock is enabled and locked, ALL protected API endpoints are rejected with HTTP 423.
 */
export function createAppLockGuard(security: SecurityService) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const key = `${req.method.toUpperCase()}:${req.path}`;
    if (LOCKED_ALLOWLIST.has(key)) {
      next();
      return;
    }
    const token = extractAppToken(req);
    if (!security.isAppAuthorized(token)) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(423).json({
        error: 'APP_LOCKED',
        message: 'Application is locked. Verify your PIN to access workspace data.',
      });
      return;
    }
    next();
  };
}

function handleSecurityError(res: Response, err: unknown): void {
  res.setHeader('Cache-Control', 'no-store');
  if (err instanceof SecurityError) {
    res.status(err.status).json({
      error: err.code,
      message: err.message,
      ...(err.extra || {}),
    });
    return;
  }
  const msg = err instanceof Error ? err.message : 'Security operation failed.';
  if (msg.includes('Unsupported state or unable to authenticate data') || msg.includes('DECRYPTION_FAILED')) {
    res.status(400).json({
      error: 'DECRYPTION_FAILED',
      message: 'Encrypted record failed integrity verification. Ciphertext was preserved untouched.',
    });
    return;
  }
  res.status(500).json({ error: 'SECURITY_ERROR', message: msg });
}

export function mountSecurityRoutes(
  router: Router,
  _store: ProcuratorDatabase,
  security: SecurityService,
  getLockScreenAppearance: () => LockScreenAppearance
): void {
  // Memory-only Multer buffer for Safe Notes attachments (never writes plaintext temp files to disk!)
  const vaultUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 25 * 1024 * 1024, files: 1 },
  });

  // --- SECURITY STATUS & NON-SENSITIVE LOCK SCREEN APPEARANCE ---

  router.get('/security/status', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const appTok = extractAppToken(req);
    const vaultTok = extractVaultToken(req);
    const status = security.getStatus(appTok, vaultTok);
    const autoToken = security.getActiveAppSessionTokenIfUnlockedNoStartupLock();
    res.json({
      ...status,
      ...(autoToken && !appTok ? { appToken: autoToken } : {}),
    });
  });

  router.get('/security/lock-appearance', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(getLockScreenAppearance());
  });

  // --- APPLICATION LOCK ENDPOINTS ---

  router.post('/security/app/setup', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const result = await security.setupAppPin({
        pin: String(req.body?.pin ?? ''),
        confirmPin: String(req.body?.confirmPin ?? ''),
        generateAppRecoveryKey: req.body?.generateAppRecoveryKey !== false,
      });
      res.status(201).json(result);
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  router.post('/security/app/unlock', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const result = await security.unlockApp(String(req.body?.pin ?? ''));
      res.json(result);
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  router.post('/security/app/lock', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    clearDocumentReaderCaches();
    const status = security.lockApp();
    res.json({ status });
  });

  router.post('/security/app/change-pin', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const result = await security.changeAppPin({
        currentPin: String(req.body?.currentPin ?? ''),
        newPin: String(req.body?.newPin ?? ''),
        confirmNewPin: String(req.body?.confirmNewPin ?? ''),
        vaultPassphrase: req.body?.vaultPassphrase ? String(req.body.vaultPassphrase) : undefined,
      });
      res.json(result);
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  router.post('/security/app/disable', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const result = await security.disableAppLock(String(req.body?.currentPin ?? ''));
      res.json(result);
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  router.post('/security/app/recover', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const result = await security.recoverAppLockWithKey({
        recoveryKey: String(req.body?.recoveryKey ?? ''),
        newPin: req.body?.newPin !== undefined ? String(req.body.newPin) : undefined,
        confirmNewPin: req.body?.confirmNewPin !== undefined ? String(req.body.confirmNewPin) : undefined,
        disableLock: Boolean(req.body?.disableLock),
      });
      res.json(result);
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  router.post('/security/app/rotate-recovery', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const result = await security.rotateAppRecoveryKey(String(req.body?.currentPin ?? ''));
      res.json(result);
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  router.put('/security/policy', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const { currentPin, ...patch } = (req.body || {}) as Record<string, unknown>;
      const config = await security.updatePolicy(
        patch as Parameters<SecurityService['updatePolicy']>[0],
        typeof currentPin === 'string' ? currentPin : undefined
      );
      res.json({ config, status: security.getStatus(extractAppToken(req), extractVaultToken(req)) });
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  // --- SAFE NOTES VAULT CREDENTIALS & SESSION ENDPOINTS ---

  router.post('/security/vault/setup', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const result = await security.setupVault({
        useAppPin: Boolean(req.body?.useAppPin),
        pin: req.body?.pin !== undefined ? String(req.body.pin) : undefined,
        confirmPin: req.body?.confirmPin !== undefined ? String(req.body.confirmPin) : undefined,
        optionalPassphrase: req.body?.optionalPassphrase ? String(req.body.optionalPassphrase) : undefined,
        generateRecoveryKey: req.body?.generateRecoveryKey !== false,
      });
      res.status(201).json(result);
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  router.post('/security/vault/unlock', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const result = await security.unlockVault(
        String(req.body?.pin ?? ''),
        req.body?.passphrase ? String(req.body.passphrase) : undefined
      );
      res.json(result);
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  router.post('/security/vault/lock', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    security.lockVault();
    res.json({ status: security.getStatus(extractAppToken(req), null) });
  });

  router.post('/security/vault/change-pin', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const result = await security.changeVaultPin({
        currentPin: String(req.body?.currentPin ?? ''),
        currentPassphrase: req.body?.currentPassphrase ? String(req.body.currentPassphrase) : undefined,
        newPin: String(req.body?.newPin ?? ''),
        confirmNewPin: String(req.body?.confirmNewPin ?? ''),
        newPassphrase: req.body?.newPassphrase ? String(req.body.newPassphrase) : undefined,
        separateFromAppPin: req.body?.separateFromAppPin,
      });
      res.json(result);
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  router.post('/security/vault/rotate-recovery', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const result = await security.rotateVaultRecoveryKey(
        String(req.body?.currentPin ?? ''),
        req.body?.currentPassphrase ? String(req.body.currentPassphrase) : undefined
      );
      res.json(result);
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  router.post('/security/vault/recover', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const result = await security.recoverVaultWithKey({
        recoveryKey: String(req.body?.recoveryKey ?? ''),
        newPin: String(req.body?.newPin ?? ''),
        confirmNewPin: String(req.body?.confirmNewPin ?? ''),
        newPassphrase: req.body?.newPassphrase ? String(req.body.newPassphrase) : undefined,
      });
      res.json(result);
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  router.post('/security/vault/reset-destructive', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const status = security.resetVaultDestructive(String(req.body?.confirmationPhrase ?? ''));
      res.json({ status });
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  // --- ENCRYPTED SAFE NOTES VAULT CRUD (Strictly requires active vault session token!) ---

  router.get('/vault/folders', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      res.json(security.listSafeFolders(extractVaultToken(req)));
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  router.post('/vault/folders', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const created = security.createSafeFolder(extractVaultToken(req), String(req.body?.name ?? ''));
      res.status(201).json(created);
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  router.delete('/vault/folders/:id', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      security.deleteSafeFolder(extractVaultToken(req), req.params.id);
      res.json({ deleted: true });
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  router.get('/vault/notes', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const trashOnly = req.query.trash === '1' || req.query.trash === 'true';
      const search = typeof req.query.q === 'string' ? req.query.q : undefined;
      res.json(security.listSafeNotes(extractVaultToken(req), { trashOnly, search }));
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  router.get('/vault/notes/:id', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      res.json(security.getSafeNote(extractVaultToken(req), req.params.id));
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  router.post('/vault/notes', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const created = security.createSafeNote(extractVaultToken(req), req.body || {});
      res.status(201).json(created);
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  router.put('/vault/notes/:id', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const updated = security.updateSafeNote(extractVaultToken(req), req.params.id, req.body || {});
      res.json(updated);
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  router.post('/vault/notes/:id/promote-box', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const result = security.promoteSafeBoxToChild(
        extractVaultToken(req),
        req.params.id,
        String(req.body?.boxId ?? '')
      );
      res.status(result.alreadyExisted ? 200 : 201).json(result);
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  router.post('/vault/notes/:id/detach-child', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const result = security.detachSafeChildNote(extractVaultToken(req), req.params.id);
      res.json(result);
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  router.delete('/vault/notes/:id', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const force = req.query.force === '1' || req.query.force === 'true';
      security.softDeleteSafeNote(extractVaultToken(req), req.params.id, force);
      res.json({ deleted: true });
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  router.post('/vault/notes/:id/restore', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      res.json(security.restoreSafeNote(extractVaultToken(req), req.params.id));
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  router.delete('/vault/notes/:id/permanent', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const { currentPin, passphrase } = (req.body || {}) as { currentPin?: string; passphrase?: string };
      await security.permanentlyDeleteSafeNote(extractVaultToken(req), req.params.id, String(currentPin || ''), passphrase);
      res.json({ deleted: true });
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  // --- ENCRYPTED SAFE ATTACHMENTS (Memory-only decryption, no disk temp files) ---

  router.post('/vault/notes/:id/attachments', vaultUpload.single('file'), (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!req.file) {
        res.status(400).json({ error: 'VALIDATION', message: 'Attachment file is required.' });
        return;
      }
      const created = security.uploadSafeAttachment(extractVaultToken(req), req.params.id, {
        originalName: req.file.originalname || 'attachment',
        mimeType: req.file.mimetype || 'application/octet-stream',
        bytes: req.file.buffer,
      });
      // Zero Multer buffer after encryption
      req.file.buffer.fill(0);
      res.status(201).json(created);
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  router.get('/vault/attachments/:id/content', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, private, must-revalidate');
    try {
      const { bytes, meta } = security.readSafeAttachmentDecrypted(extractVaultToken(req), req.params.id);
      res.setHeader('Content-Type', meta.mimeType || 'application/octet-stream');
      res.setHeader(
        'Content-Disposition',
        `inline; filename="${meta.originalName.replace(/["\r\n]/g, '_')}"`
      );
      res.send(bytes);
      bytes.fill(0);
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  router.delete('/vault/attachments/:id', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      security.deleteSafeAttachment(extractVaultToken(req), req.params.id);
      res.json({ deleted: true });
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  // --- MOVE GENERAL NOTES <-> SAFE NOTES ---

  router.get('/vault/analyze-move/:noteId', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      res.json(security.analyzeMoveToSafe(req.params.noteId));
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  router.post('/vault/move-from-general/:noteId', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const strategy = req.body?.strategy === 'detach_copy' ? 'detach_copy' : 'move_closure';
      const targetSafeFolderId = req.body?.targetSafeFolderId ? String(req.body.targetSafeFolderId) : null;
      const result = security.moveGeneralNoteToSafe(
        extractVaultToken(req),
        req.params.noteId,
        strategy,
        targetSafeFolderId
      );
      res.status(201).json(result);
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  router.post('/vault/move-to-general/:safeNoteId', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const result = await security.moveSafeNoteToGeneral(
        extractVaultToken(req),
        req.params.safeNoteId,
        String(req.body?.currentPin ?? ''),
        req.body?.passphrase ? String(req.body.passphrase) : undefined,
        req.body?.targetFolderId ? String(req.body.targetFolderId) : null
      );
      res.json(result);
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  // --- ENCRYPTED EXPORT, CROSS-DEVICE IMPORT & PIN-VERIFIED PLAINTEXT EXPORT ---

  router.post('/vault/export-encrypted', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const noteId = req.body?.noteId ? String(req.body.noteId) : undefined;
      res.json(security.exportEncryptedBundle(extractVaultToken(req), noteId));
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  router.post('/vault/import-encrypted', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const result = await security.importEncryptedBundle(extractVaultToken(req), req.body?.bundle, {
        mode: req.body?.mode === 'recovery' ? 'recovery' : 'pin',
        secret: String(req.body?.secret ?? ''),
        passphrase: req.body?.passphrase ? String(req.body.passphrase) : undefined,
      });
      res.status(201).json(result);
    } catch (err) {
      handleSecurityError(res, err);
    }
  });

  router.post('/vault/notes/:id/authorize-plaintext-export', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const note = await security.authorizePlaintextExport(
        extractVaultToken(req),
        req.params.id,
        String(req.body?.currentPin ?? ''),
        req.body?.passphrase ? String(req.body.passphrase) : undefined
      );
      res.json({ authorized: true, note });
    } catch (err) {
      handleSecurityError(res, err);
    }
  });
}
