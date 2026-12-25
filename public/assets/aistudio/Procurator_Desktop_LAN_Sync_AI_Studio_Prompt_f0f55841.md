# PROCURATOR LOCAL LAN SYNC V1 — DESKTOP IMPLEMENTATION PROMPT FOR GOOGLE AI STUDIO

## Goal and scope

You are modifying my EXISTING Procurator desktop application (Electron + React + Vite + Express + SQLite, Node.js). Do not regenerate or redesign it. Read AGENTS.md, package.json, current source, migrations, API handlers and tests before altering anything. The desktop GitHub repository is https://github.com/thinesh-1115C/Overall-dashboard-for-college-students- ; phase 1/2 draft changes are in feature/offline-companion-phase1 (PR #2). The mobile repository https://github.com/thinesh-1115C/PROCURATOR-MOBILE on the same feature branch contains the mobile LAN client and exact wire implementation in src/shared/offlineLan.ts and src/shared/offlineLanSchema.ts, with capture schema in src/shared/offlineCapture.ts. If you have repository access, inspect and reuse those modules; otherwise implement the exact contract below. The laptop's current v2.9 functionality and all recent changes must remain intact. Do not overwrite it with the older mobile fork.

Implement a real, local-only, independently authenticated sync listener compatible with the mobile app. Do not claim it works until tests pass; do not use fake data, simulated success states or cloud dependencies. Desktop and mobile must continue operating independently if not connected. No Firebase, Supabase, WebDAV, external telemetry, public relay, cloud auth, internet discovery, public port forwarding, UPnP or mandatory internet. User can retain ordinary internet access on the laptop while sync uses local LAN.

## Existing requirements
- Preserve desktop identity, permanent data paths, existing SQLite migrations, backups, PIN protection, Safe Notes separation, notes canvas, original logo, all modules and changes according to AGENTS.md.
- Phase 1/2 manual encrypted exchange and reviewed imports must remain compatible. Existing /api/offline-exchange endpoints are loopback-only and behind App Lock. Never expose them or the main /api, MCP, vault, backup, file reader or SQLite to LAN. Do not change existing server bind address to 0.0.0.0 as a solution.
- The mobile daily capture journal uses encrypted IndexedDB for now. Its direct LAN client is implemented, but a native APK and physical-device validation are separate tasks. On-device full SQLite, Bluetooth Classic/BLE, Wi-Fi Direct, local USB, native alarms and full desktop parity remain later stages. Do not pretend they exist.
- Preserve Current Activity custom categories, Activity Log, progress/analytics, Money Manager integer paise, tasks, calendar, recurring reminders (reminders are NOT tasks unless explicitly linked), habits, projects, study hub, inventory, all other modules and notes. The initial wire scope is append-only capture + read-only catalogue, not whole-database bidirectional sync.

## 1. Dedicated local listener

Create a separate HTTP(S) listener, preferably in a dedicated desktop sync service, disabled by default, binding only to the user-selected private LAN IPv4 interface and a port in 1024–65535 (suggest 48765). Include loopback-only management endpoints in existing authenticated UI. List actual eligible interfaces; never bind all interfaces. Restrict Windows inbound firewall to the selected private subnet/interface and private profile; request permission explicitly if needed, no blanket firewall disable. On interface change stop listener until user reselects it or explicitly enables a safe private-interface reconnection. Do not require Internet; do not touch network routing, Wi-Fi or Bluetooth devices. Do not allow remote requests to access other APIs. The laptop may have unrelated internet access simultaneously.

Public endpoint on that listener: POST /procurator-sync/v1/exchange. A preflight OPTIONS route may be necessary for a browser/PWA. Validate Origin against the user's explicitly approved mobile origin(s); no wildcard, no credential cookies, no broad CORS on existing /api. Support required Content-Type application/json and local-network access preflight where applicable, while enforcing app-level authentication. Browser PWA may block HTTP mixed content or require local network permission or trusted HTTPS; support trusted local HTTPS (certificate with correct private-IP SAN, imported trusted CA only with user consent). Never bypass TLS validation. If using HTTP local LAN, only encrypted application packets can be transported; do not put keys/data in URLs or plaintext. Native Android transport can be added later. Report real browser compatibility limitations.

Allowed addresses on mobile: literal private IPv4 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, or link-local 169.254.0.0/16; no hostnames, public IP, paths, credentials, query, fragment, redirects, leading-zero notation, port under 1024, host final octet 0 or 255. Endpoint form http://192.168.0.100:48765 or https://192.168.0.100:48765. Bind only to actual local address. Mobile never follows redirects.

## 2. Pairing and device management

Add Settings > Storage & Sync > Local device sync with listener enable/disable, eligible interface and port selector, explicit pair/confirm, list of paired devices and revoke, last exchange, inbox count, error details without secrets, and local-only status. Pair each phone individually. Generate UUID v4 lower-case and 32 random bytes using cryptographically secure RNG; encode key as exactly 64 lower-case hex digits. Never use a PIN or password directly as AES key. Show pairing code only in short-lived local UI after explicit authorization; copy once or QR code containing the same JSON. Device identity/keys must be persisted under OS secure storage (Windows DPAPI/Electron safeStorage or equivalent; fail closed if unavailable), not plaintext SQLite/preferences/logs or committed source. Pairing codes are secrets; transfer in person, never over WAN. Unpaired/revoked devices rejected. Confirm desktop pairing before use. Provide rotate/revoke, expiry of unused pairs, and no anonymous sync.

Pairing JSON format, exactly:

```json
{
  "format": "procurator-lan-pair-v1",
  "deviceId": "321f39b0-d293-4a7d-9bab-6b964d8d05e7",
  "endpoint": "http://192.168.0.100:48765",
  "key": "<64 lowercase hex digits from 32 random bytes>"
}
```

Examples are placeholders; never use fixed IDs or keys in production. Address and device ID are not secrets; key is. User pastes this code into mobile Offline daily capture > Local peer synchronization. Phone encrypts its key in its local journal. For changing IP address, allow safe re-pairing with a newly generated key and stable desktop inbox deduplication.

## 3. Exact wire protocol (must match mobile)

A JSON envelope is used in both directions:
```json
{
  "version": 1,
  "deviceId": "uuid-v4-lowercase",
  "requestId": "uuid-v4-lowercase",
  "iv": "24 lowercase hex characters",
  "ciphertext": "lowercase hex AES-GCM ciphertext concatenated with its 16-byte authentication tag"
}
```

AES-256-GCM using 32 raw bytes decoded from the pairing key hex. Fresh random 12-byte IV for every encryption, including each response. Do not reuse IVs. AAD is UTF-8 encoded JSON.stringify of the array ["procurator-lan-v1",direction,deviceId,requestId]; direction exactly "request" or "response". No whitespace in serialized AAD. Use 128-bit GCM tag. Browser WebCrypto returns ciphertext + tag together. Node createDecipheriv expects tag separately: split last 16 bytes, setAAD, setAuthTag, update, final, only parse JSON after successful final. Encrypt response with fresh nonce and append getAuthTag to ciphertext. Prefer Node WebCrypto to share the exact implementation. Never accept plaintext or fall back when auth fails. Do not log keys, ciphertext bodies or plaintext. Request id and device id in the encrypted response envelope must equal request.

Maximum plaintext 1,048,576 bytes (1 MiB), ciphertext maximum plaintext+16; maximum UTF-8 JSON wire request/response 2,101,248 bytes (2 MiB +4096). Limit before JSON parsing and validate all sizes, UUIDs, hex lengths. Reject invalid, wrong-peer or altered messages. Rate-limit by IP and device, bound concurrent requests/timeouts. No arbitrary filenames, binary transfer, SQL or API execution through listener.

Decrypted request:
```json
{
  "kind":"exchange",
  "sentAt":1797470000000,
  "entries":[
    {"kind":"quick-note","id":"0e36f82a-71ef-4d0f-9a5d-fa6b36947cf0","title":"DSP","markdown":"Equation: $x^2$"}
  ],
  "wantCatalogue":true
}
```

sentAt Unix epoch milliseconds. Check sane clock and bounded freshness (e.g. +/- 5 min), reject gross skew clearly in local UI. Maximum 25 entries per request, UTF-8 JSON of entries <= 512 KiB. Empty batch allowed for catalogue refresh. Validate all using the mobile validateCaptureEntry schema. Entries are append-only, no arbitrary edit/delete operations. Stable UUID v4 lowercase ID per entry. Capture fields:
- quick-note: id, title <=200 nonblank, markdown <=200000 chars. Use existing sanitized Markdown/LaTeX parser; no executable HTML.
- activity: id, title, date YYYY-MM-DD valid, activityKind study|problem_solving|project|revision|other, durationSec integer 1..604800, startedAt and endedAt ISO UTC milliseconds exactly (e.g. 2026-12-17T08:00:00.000Z); elapsed duration cannot exceed wall-clock interval. Map to latest custom category system through existing services and let user assign subject/project where needed. Never silently double-count active timers.
- money: id, title, date, txType income|expense, amountPaise positive safe integer <=10000000000. No account ID supplied by mobile capture. Stage for desktop review; user chooses an active INR account before import. No automatic defaults or currency conversion.
- reminder: id, title, date, time HH:MM, recurrence once|daily|weekly|monthly; create through existing reminder handler with addToTasks:false, preserve series and no task pollution. Review on desktop.
Reject unknown kinds, malformed date/time, duplicate IDs, and unsafe inputs. Strip untrusted extra keys. Do not accept Safe Notes or full note bodies from desktop.

Decrypted response:
```json
{
  "kind":"receipt",
  "requestId":"uuid matching request",
  "receivedAt":1797470000123,
  "results":[
    {"id":"0e36f82a-71ef-4d0f-9a5d-fa6b36947cf0","status":"accepted"}
  ],
  "catalogue":{
    "kind":"catalogue",
    "capturedAt":"2026-12-17T08:00:00.000Z",
    "notes":[],
    "files":[],
    "folders":[]
  }
}
```

Return one result for every submitted id, no duplicates or missing/extra IDs. Allowed status exactly accepted|duplicate|rejected. accepted means capture is durably committed in desktop inbox staged for review, NOT imported into financial/activity/reminder tables yet. duplicate means identical stable ID and payload was previously durably staged or imported. rejected means not accepted; mobile retains it pending. Same ID with different payload is a conflict; do not overwrite and return rejected. Never advertise acceptance before transaction commit. Catalogue is optional (omit if too large); do not falsely replace with empty snapshot if omitted. Whole response must fit 1 MiB plaintext. Catalogue maximum practical target 512 KiB JSON; if larger, omit and show desktop warning until catalogue pagination is implemented.

Each catalogue field exactly:
notes: {id:string,title:string,folderId:string|null}[]
files: {id:string,name:string,category:string,ownerType:string,ownerName:string,folderId:string|null,size:nonnegative safe integer}[]
folders: {id:string,name:string,parentId:string|null}[]
String fields <=500 chars. Arrays <=20000 entries. Real data only (including actual file filenames/extensions and sizes). Limit selection to ordinary notes headings and study-owned managed files from active subjects/units/sections/learning items; exclude Vault/Safe Notes, notes content, deleted items, storage paths, credentials and actual file bytes. No fake files. Use current stable IDs and live names. Snapshot timestamp UTC ISO. Use DB query services that respect the app lock and vault isolation.

## 4. Persistent inbox, idempotency, migration and application

Create additive transactional migration for encrypted/secure local peer metadata (no plaintext secrets), inbox rows and permanent idempotency/tombstone receipts. Keep unique capture IDs globally across paired devices; preserve canonical payload hash for conflict detection. Persist requestId + deviceId replay handling and response state with TTL; reject unexpected replays or return a safe equivalent receipt without duplicate mutations. Fresh request IDs retry safely via capture IDs. Never apply arbitrary client data as SQL. Parameterize all SQL, separate in-flight and committed state, and run migrations/backups according to AGENTS.md. Never delete all existing data or recreate database on update.

Create inbox review in Settings: pending, accepted, rejected, imported. Show title, type, date, duration/paise and import preview; explicit account selection for money, category/subject/project mapping for activity, existing reminder configuration review and new note destination. Use current authenticated domain handlers/services (not direct arbitrary SQL) to import. Preserve transaction integrity and exact side effects, analytics and history; persistent receipt/tombstone survives recycle-bin permanent deletion to prevent recreation. If process crashes after staging or import, restart safely. Never silently overwrite a desktop edit. Acknowledge only durable staging. User can choose auto-import policy in a later phase; keep manual review by default. No bulk destructive actions.

## 5. Error handling, connection UX and security

- App Lock: refuse exchange while locked, and never return private catalogue; listener may remain bound but must fail closed. On lock cancel working jobs and purge decrypted caches. On unlock reconnect safely. If user disables listener, close socket. Revoke device credentials immediately.
- Authenticate all requests with known paired key + AEAD, validate IP, Origin, rate and payload limits. Generic auth failure to remote, local diagnostics without secrets. TLS trust optional only where supported; packet encryption is mandatory. Do not disable security features or browser mixed-content checks.
- Report real connection state only after authenticated receipt. Rate-limit failed pairing/auth, prevent DoS, retry safely. Mobile auto sync: every 45 sec while unlocked/visible; 12s request timeout, no redirects, cookies or external services, never relies on internet online flag. If it fails, mobile retains journal and retries later. Manual encrypted file exchange remains fallback.
- Ensure desktop Internet is not used for sync. No new cloud auth, DNS lookup, CDN fetch, external calls, or public relay.
- Optional future native Android transport adapters (hotspot, Wi-Fi Direct, Bluetooth Classic RFCOMM, BLE small data, USB network) should use this same wire protocol and inbox; do not implement fake adapters or claim support until native/hardware verified. Do not interrupt Bluetooth audio or other peripherals.

## 6. Verification

Build tests covering:
1. Mobile code imports exact compatible protocol or reciprocal independent reference implementation. AES-GCM round trip, wrong key/direction/device/request ID, tampering, oversize, public endpoint, redirect and replay rejected; known valid packet accepted.
2. Transactional inbox accepts durable entries and identical retry once; conflicting ID rejected; crash recovery; hard-delete tombstones; App Lock, revoked/unknown peers and Vault exclusion; no API path beyond sync endpoint exposed.
3. Capture review applies ordinary notes (including mixed Markdown/LaTeX), timer activity, exact paise money with explicit INR account and notification-only reminder series through existing domain logic. Existing all features, schema and data backup migration still work.
4. Catalogue includes actual filenames and note titles only; no note content, key, path, vault or binary leaked. Include empty batch and catalogue-only request. Mobile decrypts correlated response.
5. Laptop and phone connected to router with WAN disconnected; phone hotspot offline; laptop Internet active while sync sends only LAN packets; disconnect/reconnect/resend; PIN locked; device revoked; huge payload; bad pairing code; 320/360/412 dp usability. On physical Android verify Chrome/PWA local network permission and TLS/mixed content behavior. If browser blocks HTTP, report it and use trusted local HTTPS or native adapter later.
6. Run npm install only if needed, npm run lint, npm test, npm run build:all and Windows packaging workflow if supported. Existing packaging failures must be reported with actual error details. Do not claim any unrun tests passed. No real user data in tests.

## 7. Deliverables and acceptance

Implement files, tests and migration in the laptop repository only; preserve existing app state, versions and main-branch safety. Update README/CHANGELOG/AGENTS as appropriate and provide implementation report listing every file changed, each test run, limitations, exact pairing steps and endpoint, sample screenshot if possible. No hardcoded secrets. Create review branch or commit as configured by user; do not merge unverified changes to main. Explain how I run the listener, pair my mobile, and inspect desktop inbox. Do not say automatic sync is completed until the mobile/laptop actual exchange is verified. Continue coding until working implementation is provided; if environment cannot implement native or device steps, clearly identify them rather than fabricating.

