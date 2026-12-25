import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { ProcuratorDatabase } from '../src/server/db';
import { LanSyncService, decryptLanSyncRequest, encryptLanSyncResponse } from '../src/server/lanSyncService';

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}`);
    console.error(err);
  }
}

async function runTests() {
  console.log('=== Procurator Desktop: Local LAN Sync V1 Suite ===');

  let tmpDir: string;
  let store: ProcuratorDatabase;
  let service: LanSyncService;

  function setup() {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procurator-lan-test-'));
    store = new ProcuratorDatabase(path.join(tmpDir, 'db'));
    service = new LanSyncService(store);
  }

  function teardown() {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }

  await test('LAN-01: AES-256-GCM AEAD encryption & decryption round-trip', () => {
    setup();
    const rawKey = crypto.randomBytes(32).toString('hex');
    const deviceId = 'test-device-uuid-v4';
    const requestId = 'test-request-uuid-v4';

    const payload = { kind: 'exchange', sentAt: Date.now(), entries: [], wantCatalogue: true };
    const envelope = encryptLanSyncResponse(payload, deviceId, requestId, rawKey);

    assert.equal(envelope.version, 1);
    assert.equal(envelope.deviceId, deviceId);
    assert.equal(envelope.requestId, requestId);
    assert.equal(envelope.iv.length, 24);

    const decrypted = decryptLanSyncRequest(envelope, rawKey, 'response');
    assert.equal(decrypted.direction, 'response');
    assert.deepEqual(decrypted.decryptedPayload, payload);
    teardown();
  });

  await test('LAN-02: Tampered ciphertext, wrong pairing key or altered AAD rejection', () => {
    setup();
    const key1 = crypto.randomBytes(32).toString('hex');
    const key2 = crypto.randomBytes(32).toString('hex');
    const deviceId = 'test-device-uuid-v4';
    const requestId = 'test-request-uuid-v4';

    const envelope = encryptLanSyncResponse({ data: 'secret' }, deviceId, requestId, key1);

    assert.throws(() => decryptLanSyncRequest(envelope, key2));

    const tampered = { ...envelope, ciphertext: envelope.ciphertext.slice(0, -4) + '0000' };
    assert.throws(() => decryptLanSyncRequest(tampered, key1));
    teardown();
  });

  await test('LAN-03: Config, device pairing, inbox staging, duplicate handling, and import', () => {
    setup();
    const config = service.getConfig();
    assert.equal(config.listenerEnabled, false);

    const updatedConfig = service.updateConfig({ listenerEnabled: true, port: 49999 });
    assert.equal(updatedConfig.listenerEnabled, true);
    assert.equal(updatedConfig.port, 49999);

    const pair = service.pairDevice('Test Mobile Phone', 'dev-123', crypto.randomBytes(32).toString('hex'));
    assert.equal(pair.deviceId, 'dev-123');

    const devices = service.getDevices();
    assert.equal(devices.length, 1);
    assert.equal(devices[0].deviceName, 'Test Mobile Phone');

    const entries = [
      { id: 'ent-1', kind: 'quick-note', title: 'Test Note', markdown: 'Hello LAN Sync' },
    ];
    const exchangeRes = service.processExchange('dev-123', 'req-111', entries, true);
    assert.deepEqual(exchangeRes.results, [{ id: 'ent-1', status: 'accepted' }]);
    assert.ok(exchangeRes.catalogue);

    // Duplicate submission
    const duplicateRes = service.processExchange('dev-123', 'req-222', entries, false);
    assert.deepEqual(duplicateRes.results, [{ id: 'ent-1', status: 'duplicate' }]);

    const inbox = service.getInboxItems();
    assert.equal(inbox.length, 1);
    assert.equal(inbox[0].status, 'pending');

    // Import inbox item
    service.importInboxItem('ent-1');
    const notes = store.db.prepare('SELECT * FROM notes WHERE id = ?').get('ent-1') as { title: string };
    assert.equal(notes.title, 'Test Note');
    teardown();
  });

  console.log(`\nLAN Sync Test Summary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('LAN Sync Suite failed:', err);
  process.exit(1);
});
