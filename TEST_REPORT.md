# Test & Verification Report — Procurator v2.6

**Date**: 2026-12-13  
**Runtime**: Node.js v22.23.5 (Linux container, `node:sqlite`, `node:crypto`, Express + Vite + React 19 + Recharts 3.11)  
**See Also**: `INTEGRATION_TEST_REPORT.md` & `CROSS_MODULE_CONNECTION_AUDIT.md`

## 1. Automated Test Suite (`npm test`)
**Result**: **83 / 83 passed, 0 failed** (45 Core/Security/Analytics/Explorer Regression Tests + 27 Cross-Module Integration Blocks covering `INT-01`–`INT-28` + 11 Category, Account & Transaction Lifecycle Tests in Section 8)

| # | Test Case | Status |
| --- | --- | --- |
| 1 | Colour palette counts: 169 hexagonal + 16 grayscale (185 standard) + 20 vibrant | PASS |
| 2 | Colour conversions HEX <-> RGB <-> HSL and WCAG contrast ratio | PASS |
| 3 | Theme 4-level inheritance: widget > module > global > generated/preset + token origin | PASS |
| 4 | Adaptive OKLCH Engine: all 6 built-in presets x 8 accent presets (48 combos) preserve exact Table §3 HEX & WCAG AA | PASS |
| 5 | Adaptive OKLCH Engine: 15 extreme/arbitrary custom seeds pass WCAG AA in dark & light modes + Auto/System modes | PASS |
| 6 | Adaptive OKLCH Engine: independent Base vs Accent generation & intensity sliders | PASS |
| 7 | Theme JSON export/import round-trip validates schema and blocks script/CSS injection | PASS |
| 8 | Exact integer paise arithmetic: 3 * ₹12.50 = ₹37.50 (3750 paise) | PASS |
| 9 | Planner overlap detection & union-based daily allocation (120m non-overlapping, 90m overlapping) | PASS |
| 10 | Hourly daily reminder active window generates exact start-inclusive, end-exclusive slots | PASS |
| 11 | Revision scheduler: default offsets, weekday forward shift, 0-day pause & completed history preservation | PASS |
| 12 | Intelligent math parser preserves currency ("₹500 and $20") while detecting LaTeX + XSS sanitizer | PASS |
| 13 | Fresh database initializes with zero fake user records (tasks/projects/notes/transactions = 0) | PASS |
| 14 | Path traversal confinement blocks escaping managed data directory | PASS |
| 15 | Active session timer excludes paused interval (40m active over 50m wall-clock) & prevents double finish | PASS |
| 16 | Inventory purchase creates single shared expense transaction & updates stock | PASS |
| 17 | Money Manager loan partial repayments update outstanding balance & reject overpayment | PASS |
| 18 | Notes shared child note promotion is idempotent, syncs edits, blocks unforced delete, and detaches cleanly | PASS |
| 19 | Backup & Restore verifies SHA-256 checksum, rejects corrupted archives, and saves pre-restore safety backup | PASS |
| 20 | AI/MCP API enforces default-deny (403) and records audit trail | PASS |
| 21 | SQLite Migration 2 & Theme API: 6 immutable built-ins, favourite toggle, validated import, custom CRUD, and restart persistence | PASS |
| 22 | PIN validation: 6–12 digits, leading zeros preserved, rejects invalid inputs, warns on weak PINs | PASS |
| 23 | CryptoVault: `scrypt-v1` verifier, `AES-256-GCM` unique nonces, AAD binding, tamper detection, key wrap/unwrap | PASS |
| 24 | Application PIN setup (leading zeros), active study timer continuity, persisted rate-limit cooldowns, and `HTTP 423` enforcement across restart | PASS |
| 25 | Safe Notes Vault: setup, `AES-256-GCM` CRUD, synced child notes, encrypted attachments, restart persistence, zero SQLite/blob/backup plaintext leakage & strict isolation | PASS |
| 26 | Transactional Move General -> Safe (with linked child closure & inbound link scrub) and PIN-verified Safe -> General | PASS |
| 27 | PIN change rewraps vault key, App Recovery keeps vault locked, App Lock disable preserves Vault, Vault Recovery, ciphertext tamper check & Encrypted Export | PASS |
| 28 | Cross-device encrypted `.procurator-safe` bundle import (notes + attachments) into a fresh Safe Notes Vault | PASS |
| 29 | Analytics: empty workspace, invalid custom range (`HTTP 400`), zero denominators render cleanly without `NaN`/`Infinity` | PASS |
| 30 | Analytics: 60m study + 30m practice (8 attempts) + 20m project + 10m revision => 120m, exact donut shares (`50%`/`25%`/`16.7%`/`8.3%`), date filter exclusion (`90m`, `0` attempts) | PASS |
| 31 | Analytics: 60m timer with 15m pause => 45 active min, midnight segment split across two local days (`20m` + `25m`) | PASS |
| 32 | Analytics: Execution rate (1 completed, 1 skipped due, 1 future => `50%`) and uncapped `150%` planned vs actual | PASS |
| 33 | Analytics: Habit created Wednesday, completed Wed & Thu, evaluated Friday => `2/3` (`66.7%`, pre-creation Mon/Tue & future excluded) | PASS |
| 34 | Analytics: Unassessed units excluded from mean (`40` & `80` => `60%`), prospective snapshots append only on real updates (`0` before, `2` after) | PASS |
| 35 | Analytics: Book `75/300` => `25%`, unknown total => `null`/`N/A` (no divide-by-zero), empty Future Plan => `assessed: false` | PASS |
| 36 | Analytics: Live mutations (edit session, soft-delete, recycle-bin restore without duplication, 5-status project counts, uncapped `200%` target attainment / `100%` clamped visual fill) | PASS |
| 37 | Analytics: CSV export, `HTTP 423` PIN lock enforcement, and strict Safe Notes Vault zero-leakage isolation | PASS |
| 38 | Navigation Engine: Back, Forward, Branching, structural Up, Deleted-Folder Fallback & Safe Notes Lock Scrubbing | PASS |
| 39 | Explorer Files: single file soft-delete + 1-click batch Undo restores file & intact managed blob | PASS |
| 40 | Explorer Subtree Delete: preserves pre-existing deleted sibling in Bin & supports multi-select batch Undo | PASS |
| 41 | Explorer Restore Conflicts: `HTTP 409 PARENT_DELETED` (restore to root) & `409 NAME_CONFLICT` (`keep_both` & custom `rename`, zero silent overwrites) | PASS |
| 42 | Explorer Cut/Copy/Paste (`bulk-move` / `bulk-copy`), Rename, Stale-Edit `404` Guard & Reference-Counted Blob Protection | PASS |
| 43 | Notes Folder Rename & Subtree Soft-Delete + Batch Undo + Project Delete Preserving Independent Expenses & Inventory | PASS |
| 44 | Restart Persistence: soft-deleted file survives server restart & restores byte-for-byte + `binAutoPurgeEnabled` default OFF + Empty Bin `{ confirm: true }` guard | PASS |
| 45 | Safe Notes Security: fresh Vault PIN required (`HTTP 401` without/wrong PIN, `200` with valid PIN) for permanent Safe Note delete, ordinary Bin/Search isolation & `HTTP 423` lock gating on `/api/bin` & `/api/files` | PASS |
| 46–72 | Section 7 Cross-Module Integration Audit Acceptance Suite (`INT-01`–`INT-28`; full breakdown in `INTEGRATION_TEST_REPORT.md`) | PASS (27/27) |
| 73 | `CAT-01`: Default categories seeded across 9 scopes; rename & delete persist across DB close + restart without resurrection | PASS |
| 74 | `CAT-02`: Restore Defaults preview & `{ confirm: true }` restores missing defaults without duplicating active or renamed entries | PASS |
| 75 | `CAT-03`: Custom category CRUD, case-insensitive `409 NAME_CONFLICT`, reorder & archive | PASS |
| 76 | `CAT-04`: Category deletion modes, `409 FINANCIAL_HISTORY_PROTECTED` guard, and `confirmDependents` guard | PASS |
| 77 | `CAT-05`: Category restore `409 JOURNAL_CONFLICT` (`restore_unmodified_only`, `force_reattach_all`, `category_only`) & repeat restore idempotency | PASS |
| 78 | `CAT-06`: `Uncategorized` system fallback rejects delete (`409 SYSTEM_LOCKED`) while permitting rename & archive | PASS |
| 79 | `CAT-07`: Note folder rename, cycle prevention (`400 FOLDER_CYCLE`), archive, and Recycle Bin delete/restore | PASS |
| 80 | `ACC-01..ACC-03`: Empty zero-balance delete/restore, non-zero empty reject, archive hides & blocks new TX, `409 CURRENCY_LOCKED` after TX | PASS |
| 81 | `ACC-04 & ACC-05`: Account reassignment guards (`409 CURRENCY_MISMATCH`, `SELF_TRANSFER_CONFLICT`, `NONZERO_BALANCE_DECISION_REQUIRED`), active-loan guard (`409 UNRESOLVED_DEPENDENCIES`), cascade delete & Recycle Bin restore with subscription relink | PASS |
| 82 | `TXN-01 & TXN-02`: Exact integer `paise` arithmetic, edit preserving ID, duplicate with new ID, atomic `bulk-delete` rollback, paired & cross-currency transfers, inventory stock reversal & `/impact` audit history | PASS |
| 83 | `SEC-01`: `HTTP 423 APP_LOCKED` & Safe Notes strict vault isolation enforced across `/api/categories` and `/api/money/*` | PASS |

## 2. Static Type Check, Production Build & Live Endpoint Verification
- `npx tsc --noEmit`: **Passed (0 errors)**
- `npm run build` (`vite build` / `compile_applet`): **Passed**
- `npm run lint` (`lint_applet`): **Passed**
- `npm test`: **83 / 83 passed, 0 failed**
- Live server verification (`http://127.0.0.1:3000`):
  - `GET /` -> `HTTP 200` (`text/html`)
  - `GET /api/bootstrap` -> `HTTP 200` (`application/json`)
  - `GET /api/categories?includeArchived=true` -> `HTTP 200` (`application/json`)
  - `GET /api/money/accounts` -> `HTTP 200` (`application/json`)
  - `GET /api/money/transactions` -> `HTTP 200` (`application/json`)

## 3. Environment Limitations Disclosure
- Because this AI Studio workspace runs Linux Node.js rather than a Windows Electron desktop host, Windows `.exe` installer packaging, OS DPAPI/Keychain (`electron.safeStorage`), native OS `powerMonitor` sleep/lock hooks, background notification delivery when the browser/app is closed, Windows OS Recycle Bin / external host filesystem deletion, and Playwright/Chromium headless DOM automation (not installed in the container) are out of scope in this runtime. All SQLite Migrations 1–7 persistence, category/account/transaction lifecycle APIs, integer `paise` arithmetic, `409 JOURNAL_CONFLICT` recovery, cross-module sync, and security gates were verified end-to-end against live SQLite/HTTP servers in Node.js v22.23.5 on port 3000.
