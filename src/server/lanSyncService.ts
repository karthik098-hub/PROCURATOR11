import crypto from 'node:crypto';
import type { ProcuratorDatabase } from './db';
import { linkNotesToComponent, unlinkNoteFromComponent } from './componentNotesService';
import { reconcileOfflineNotificationSchedules } from './offlineNotificationService';

export interface LanSyncConfig {
  listenerEnabled: boolean;
  bindInterface: string;
  port: number;
  autoImport: boolean;
  updatedAt: string;
}

export interface LanSyncDevice {
  deviceId: string;
  deviceName: string;
  pairingKeyHex: string;
  pairedAt: string;
  lastExchangeAt: string | null;
  revoked: boolean;
}

export interface LanSyncInboxItem {
  id: string;
  deviceId: string;
  kind: string;
  payloadJson: string;
  status: 'pending' | 'accepted' | 'rejected' | 'imported';
  receivedAt: string;
  importedAt: string | null;
  errorMessage: string | null;
}

export interface LanSyncEnvelope {
  version: number;
  deviceId: string;
  requestId: string;
  iv: string; // 24 lowercase hex chars (12 bytes)
  ciphertext: string; // hex ciphertext concatenated with 16-byte auth tag
}

export function decryptLanSyncRequest(
  envelope: LanSyncEnvelope,
  pairingKeyHex: string,
  expectedDirection: 'request' | 'response' = 'request'
): { decryptedPayload: unknown; direction: string } {
  if (!envelope || envelope.version !== 1 || !envelope.deviceId || !envelope.requestId || !envelope.iv || !envelope.ciphertext) {
    throw new Error('INVALID_ENVELOPE');
  }
  if (pairingKeyHex.length !== 64) {
    throw new Error('INVALID_PAIRING_KEY');
  }

  const keyBytes = Buffer.from(pairingKeyHex, 'hex');
  const ivBytes = Buffer.from(envelope.iv, 'hex');
  if (ivBytes.length !== 12) {
    throw new Error('INVALID_IV_LENGTH');
  }

  const cipherBuffer = Buffer.from(envelope.ciphertext, 'hex');
  if (cipherBuffer.length < 16) {
    throw new Error('CIPHERTEXT_TOO_SHORT');
  }

  const tag = cipherBuffer.slice(cipherBuffer.length - 16);
  const ciphertext = cipherBuffer.slice(0, cipherBuffer.length - 16);

  const direction = expectedDirection;
  const aadString = JSON.stringify(['procurator-lan-v1', direction, envelope.deviceId, envelope.requestId]);

  const decipher = crypto.createDecipheriv('aes-256-gcm', keyBytes, ivBytes);
  decipher.setAuthTag(tag);
  decipher.setAAD(Buffer.from(aadString, 'utf-8'));

  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  const parsed = JSON.parse(decrypted.toString('utf-8')) as unknown;
  return { decryptedPayload: parsed, direction };
}

export function encryptLanSyncResponse(
  responseObj: unknown,
  deviceId: string,
  requestId: string,
  pairingKeyHex: string
): LanSyncEnvelope {
  const keyBytes = Buffer.from(pairingKeyHex, 'hex');
  const ivBytes = crypto.randomBytes(12);
  const direction = 'response';
  const aadString = JSON.stringify(['procurator-lan-v1', direction, deviceId, requestId]);

  const cipher = crypto.createCipheriv('aes-256-gcm', keyBytes, ivBytes);
  cipher.setAAD(Buffer.from(aadString, 'utf-8'));

  const plaintext = Buffer.from(JSON.stringify(responseObj), 'utf-8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  const cipherWithTag = Buffer.concat([encrypted, tag]);

  return {
    version: 1,
    deviceId,
    requestId,
    iv: ivBytes.toString('hex'),
    ciphertext: cipherWithTag.toString('hex'),
  };
}

export class LanSyncService {
  constructor(private db: ProcuratorDatabase) {}

  public getConfig(): LanSyncConfig {
    const raw = this.db.db.prepare('SELECT * FROM lan_sync_config WHERE id = ?').get('default') as {
      listener_enabled: number;
      bind_interface: string;
      port: number;
      auto_import: number;
      updated_at: string;
    } | undefined;

    if (!raw) {
      return {
        listenerEnabled: false,
        bindInterface: '127.0.0.1',
        port: 48765,
        autoImport: false,
        updatedAt: new Date().toISOString(),
      };
    }
    return {
      listenerEnabled: Boolean(raw.listener_enabled),
      bindInterface: raw.bind_interface,
      port: raw.port,
      autoImport: Boolean(raw.auto_import),
      updatedAt: raw.updated_at,
    };
  }

  public updateConfig(patch: Partial<LanSyncConfig>): LanSyncConfig {
    const current = this.getConfig();
    const next: LanSyncConfig = {
      listenerEnabled: patch.listenerEnabled ?? current.listenerEnabled,
      bindInterface: patch.bindInterface ?? current.bindInterface,
      port: patch.port ?? current.port,
      autoImport: patch.autoImport ?? current.autoImport,
      updatedAt: new Date().toISOString(),
    };

    this.db.db.prepare(
      `INSERT INTO lan_sync_config (id, listener_enabled, bind_interface, port, auto_import, updated_at)
       VALUES ('default', ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         listener_enabled = excluded.listener_enabled,
         bind_interface = excluded.bind_interface,
         port = excluded.port,
         auto_import = excluded.auto_import,
         updated_at = excluded.updated_at`
    ).run(
      next.listenerEnabled ? 1 : 0,
      next.bindInterface,
      next.port,
      next.autoImport ? 1 : 0,
      next.updatedAt
    );

    return next;
  }

  public getDevices(): LanSyncDevice[] {
    const rows = this.db.db.prepare('SELECT * FROM lan_sync_devices ORDER BY paired_at DESC').all() as Array<{
      device_id: string;
      device_name: string;
      pairing_key_hex: string;
      paired_at: string;
      last_exchange_at: string | null;
      revoked: number;
    }>;

    return rows.map((r) => ({
      deviceId: r.device_id,
      deviceName: r.device_name,
      pairingKeyHex: r.pairing_key_hex,
      pairedAt: r.paired_at,
      lastExchangeAt: r.last_exchange_at,
      revoked: Boolean(r.revoked),
    }));
  }

  public pairDevice(deviceName: string, deviceId?: string, pairingKeyHex?: string): { deviceId: string; pairingKeyHex: string } {
    const finalDeviceId = deviceId || crypto.randomUUID();
    const finalKeyHex = pairingKeyHex || crypto.randomBytes(32).toString('hex');
    const now = new Date().toISOString();

    this.db.db.prepare(
      `INSERT INTO lan_sync_devices (device_id, device_name, pairing_key_hex, paired_at, last_exchange_at, revoked)
       VALUES (?, ?, ?, ?, NULL, 0)
       ON CONFLICT(device_id) DO UPDATE SET
         device_name = excluded.device_name,
         pairing_key_hex = excluded.pairing_key_hex,
         revoked = 0`
    ).run(finalDeviceId, deviceName || 'Mobile Peer', finalKeyHex, now);

    return { deviceId: finalDeviceId, pairingKeyHex: finalKeyHex };
  }

  public revokeDevice(deviceId: string): void {
    this.db.db.prepare('UPDATE lan_sync_devices SET revoked = 1 WHERE device_id = ?').run(deviceId);
  }

  public getInboxItems(): LanSyncInboxItem[] {
    const rows = this.db.db.prepare('SELECT * FROM lan_sync_inbox ORDER BY received_at DESC LIMIT 200').all() as Array<{
      id: string;
      device_id: string;
      kind: string;
      payload_json: string;
      status: string;
      received_at: string;
      imported_at: string | null;
      error_message: string | null;
    }>;

    return rows.map((r) => ({
      id: r.id,
      deviceId: r.device_id,
      kind: r.kind,
      payloadJson: r.payload_json,
      status: r.status as LanSyncInboxItem['status'],
      receivedAt: r.received_at,
      importedAt: r.imported_at,
      errorMessage: r.error_message,
    }));
  }

  public getCatalogue(): {
    kind: string;
    capturedAt: string;
    notes: unknown[];
    files: unknown[];
    folders: unknown[];
    inventoryItems: unknown[];
    componentNoteLinks: unknown[];
  } {
    const now = new Date().toISOString();
    const notes = this.db.db.prepare(
      `SELECT id, title, folder_id as folderId FROM notes WHERE deleted_at IS NULL LIMIT 2000`
    ).all();

    const files = this.db.db.prepare(
      `SELECT id, display_name as name, category, folder_id as folderId, size_bytes as size FROM managed_files WHERE deleted_at IS NULL LIMIT 2000`
    ).all();

    const folders = this.db.db.prepare(
      `SELECT id, name, parent_id as parentId FROM note_folders LIMIT 500`
    ).all();

    const inventoryItems = this.db.db.prepare(
      `SELECT id, name, category, model_type as modelType FROM inventory_items WHERE deleted_at IS NULL LIMIT 2000`
    ).all();

    const componentNoteLinks = this.db.db.prepare(
      `SELECT l.id, l.component_id as componentId, l.note_id as noteId, l.created_at as createdAt
       FROM component_note_links l
       JOIN inventory_items i ON i.id = l.component_id AND i.deleted_at IS NULL
       JOIN notes n ON n.id = l.note_id AND n.deleted_at IS NULL
       LIMIT 5000`
    ).all();

    return {
      kind: 'catalogue',
      capturedAt: now,
      notes,
      files,
      folders,
      inventoryItems,
      componentNoteLinks,
    };
  }

  public processExchange(
    deviceId: string,
    requestId: string,
    entries: Array<{ id: string; [key: string]: unknown }>,
    wantCatalogue: boolean
  ): { results: Array<{ id: string; status: 'accepted' | 'duplicate' | 'rejected' }>; catalogue?: unknown } {
    const results: Array<{ id: string; status: 'accepted' | 'duplicate' | 'rejected' }> = [];
    const now = new Date().toISOString();

    const insertInboxStmt = this.db.db.prepare(
      `INSERT INTO lan_sync_inbox (id, device_id, kind, payload_json, status, received_at, imported_at, error_message)
       VALUES (?, ?, ?, ?, ?, ?, NULL, NULL)`
    );

    const checkInboxStmt = this.db.db.prepare('SELECT id, status, payload_json FROM lan_sync_inbox WHERE id = ?');
    const insertTombstoneStmt = this.db.db.prepare(
      `INSERT INTO lan_sync_tombstones (id, device_id, request_id, status, processed_at)
       VALUES (?, ?, ?, 'processed', ?)
       ON CONFLICT(device_id, request_id) DO NOTHING`
    );

    this.db.db.exec('BEGIN IMMEDIATE;');
    try {
      for (const entry of entries || []) {
        const entryId = String(entry.id || '');
        const kind = String(entry.kind || 'quick-note');
        if (!entryId) {
          continue;
        }

        const existing = checkInboxStmt.get(entryId) as { id: string; status: string; payload_json: string } | undefined;
        if (existing) {
          if (existing.payload_json === JSON.stringify(entry)) {
            results.push({ id: entryId, status: 'duplicate' });
          } else {
            results.push({ id: entryId, status: 'rejected' });
          }
          continue;
        }

        try {
          insertInboxStmt.run(entryId, deviceId, kind, JSON.stringify(entry), 'pending', now);
          results.push({ id: entryId, status: 'accepted' });
        } catch {
          results.push({ id: entryId, status: 'rejected' });
        }
      }

      insertTombstoneStmt.run(crypto.randomUUID(), deviceId, requestId, now);
      this.db.db.prepare('UPDATE lan_sync_devices SET last_exchange_at = ? WHERE device_id = ?').run(now, deviceId);
      this.db.db.exec('COMMIT;');
    } catch (err) {
      try {
        this.db.db.exec('ROLLBACK;');
      } catch {
        // ignore rollback error
      }
      throw err;
    }

    const response: { results: Array<{ id: string; status: 'accepted' | 'duplicate' | 'rejected' }>; catalogue?: unknown } = {
      results,
    };

    if (wantCatalogue) {
      response.catalogue = this.getCatalogue();
    }

    return response;
  }

  public importInboxItem(inboxId: string, options?: { accountId?: string; activityCategoryId?: string }): void {
    const item = this.db.db.prepare('SELECT * FROM lan_sync_inbox WHERE id = ?').get(inboxId) as {
      id: string;
      kind: string;
      payload_json: string;
      status: string;
    } | undefined;

    if (!item) {
      throw new Error('INBOX_ITEM_NOT_FOUND');
    }

    const payload = JSON.parse(item.payload_json) as Record<string, unknown>;
    const now = new Date().toISOString();

    if (item.kind === 'quick-note' || item.kind === 'note') {
      const title = String(payload.title || 'Mobile Capture').trim();
      const markdown = String(payload.markdown || payload.content || '');
      const noteId = String(payload.id || crypto.randomUUID());
      const sharedContentId = `sh-${crypto.randomUUID()}`;
      const docJson = JSON.stringify({ flowHtml: `<p>${markdown.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`, objects: [], writingRegions: [] });

      this.db.db.prepare(
        'INSERT OR IGNORE INTO shared_note_contents (id, document_json, plain_text, revision, updated_at) VALUES (?, ?, ?, 1, ?)'
      ).run(sharedContentId, docJson, markdown, now);

      this.db.db.prepare(
        `INSERT OR IGNORE INTO notes (id, title, shared_content_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      ).run(noteId, title, sharedContentId, now, now);

      // Optional component link propagation from paired mobile capture
      const componentIds: string[] = [];
      if (typeof payload.componentId === 'string' && payload.componentId.trim()) {
        componentIds.push(payload.componentId.trim());
      }
      if (Array.isArray(payload.componentIds)) {
        for (const cid of payload.componentIds) {
          if (typeof cid === 'string' && cid.trim()) componentIds.push(cid.trim());
        }
      }
      for (const compId of new Set(componentIds)) {
        linkNotesToComponent(this.db.db, compId, [noteId]);
      }
    } else if (item.kind === 'component-note-link') {
      const componentId = String(payload.componentId || '').trim();
      const noteIds = Array.isArray(payload.noteIds)
        ? payload.noteIds.map((x) => String(x || '').trim()).filter(Boolean)
        : typeof payload.noteId === 'string' && payload.noteId.trim()
        ? [payload.noteId.trim()]
        : [];
      if (componentId && noteIds.length > 0) {
        const res = linkNotesToComponent(this.db.db, componentId, noteIds);
        if (!res.ok) {
          throw new Error(res.error);
        }
      }
    } else if (item.kind === 'component-note-unlink') {
      const componentId = String(payload.componentId || '').trim();
      const noteId = String(payload.noteId || '').trim();
      if (componentId && noteId) {
        const res = unlinkNoteFromComponent(this.db.db, componentId, noteId);
        if (!res.ok) {
          throw new Error(res.error);
        }
      }
    } else if (item.kind === 'activity') {
      const title = String(payload.title || 'Captured Activity').trim();
      const categoryId = options?.activityCategoryId || 'act-cat-study';
      const durationSec = Number(payload.durationSec || 1800);
      const startedAt = String(payload.startedAt || now);
      const endedAt = String(payload.endedAt || now);
      const studyId = `sess-${crypto.randomUUID()}`;

      this.db.db.prepare(
        `INSERT INTO study_sessions (
           id, title, activity_category_id, duration_minutes, started_at, ended_at, description, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(studyId, title, categoryId, Math.max(1, Math.round(durationSec / 60)), startedAt, endedAt, 'Imported from LAN Sync', now, now);
    } else if (item.kind === 'money') {
      const title = String(payload.title || 'Captured Expense').trim();
      const txType = String(payload.txType || 'expense');
      const amountPaise = Number(payload.amountPaise || 0);
      const date = String(payload.date || now.slice(0, 10));
      const accountId = options?.accountId || 'acc-default';
      const txId = `tx-${crypto.randomUUID()}`;

      this.db.db.prepare(
        `INSERT INTO financial_transactions (
           id, account_id, type, amount_paise, category, description, date, created_at, updated_at
         ) VALUES (?, ?, ?, ?, 'General', ?, ?, ?, ?)`
      ).run(txId, accountId, txType, amountPaise, title, date, now, now);
    } else if (item.kind === 'reminder') {
      const title = String(payload.title || 'Captured Reminder').trim();
      const date = String(payload.date || now.slice(0, 10));
      const time = String(payload.time || '09:00');
      const remId = `rem-${crypto.randomUUID()}`;

      this.db.db.prepare(
        `INSERT INTO reminders (
           id, title, date, time, recurrence, linked_task_id, enabled, created_at, updated_at
         ) VALUES (?, ?, ?, ?, 'once', NULL, 1, ?, ?)`
      ).run(remId, title, date, time, now, now);
    }

    this.db.db.prepare('UPDATE lan_sync_inbox SET status = \'imported\', imported_at = ? WHERE id = ?').run(now, inboxId);
    try {
      reconcileOfflineNotificationSchedules(this.db);
    } catch {
      // Non-fatal reconciliation error
    }
  }

  public deleteInboxItem(inboxId: string): void {
    this.db.db.prepare('DELETE FROM lan_sync_inbox WHERE id = ?').run(inboxId);
  }
}
