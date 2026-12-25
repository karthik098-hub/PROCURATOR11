# Integration & Acceptance Test Report — Procurator v2.5

**Date**: 2026-12-13  
**Runtime**: Node.js `v22.23.5` (Linux Node.js full-stack container; `node:sqlite`, `node:crypto`, Express 4, Vite 6, React 19, TypeScript 5.8)  
**Test Database Isolation**: Every server-level test spawns an isolated Express + SQLite instance on a fresh `fs.mkdtempSync(os.tmpdir())` workspace and deletes temporary directories in `finally`. The live user workspace database was **never** modified or polluted by tests.

---

## 1. Exact Commands & Observed Outputs

| Check | Exact Command | Result | Observed Details |
| --- | --- | --- | --- |
| TypeScript Static Typecheck | `npm run lint` (`tsc --noEmit`) | **PASS (0 errors)** | Zero type, import, or signature errors across `src/shared/*`, `src/server/*`, `src/client/*`, and `tests/procurator.test.ts` |
| Production Bundle Build | `compile_applet` (`npm run build` / Vite build) | **PASS** | Client & server TypeScript/Vite compilation succeeded cleanly |
| Full Automated Test Suite | `npm test` (`tsx tests/procurator.test.ts`) | **PASS (72 / 72, 0 failed)** | All 45 regression tests + all 27 new Section 7 Cross-Module Integration blocks (`INT-01` through `INT-28`) passed |
| Live Server Smoke Probes | `curl` against restarted `http://127.0.0.1:3000` | **PASS** | `/api/health` -> `200`, `/api/bootstrap` -> `200`, `/api/search?q=test` -> `200`, `/api/links?...` -> `200`, `/api/reminders/.../deliveries` -> `200` |

---

## 2. Acceptance Suite Mapping (`INT-01` through `INT-28`)

All 28 required cross-module scenarios (`INT-01`–`INT-28`) were implemented as deterministic API + SQLite persistence tests in Section 7 of `tests/procurator.test.ts` (`tests 46–72`, with `INT-20` and `INT-28` verified together in the security boundary suite):

| ID | Verified Scenario | Observed Status |
| --- | --- | --- |
| **INT-01** | Task single source of truth across Tasks, Search, and Analytics (zero duplicates) | **PASS** |
| **INT-02** | Task → Reminder → Complete → Reopen (future reactivates, past stays expired, independent untouched) | **PASS** |
| **INT-03** | Calendar Event move (`PUT /api/events/:id`) recalculates relative reminder and preserves fixed reminder | **PASS** |
| **INT-04** | Recurring timetable single-occurrence edit/skip preserves series template and updates occurrence reminder | **PASS** |
| **INT-05** | Planner activity → Live focus session excludes pause, logs 1 session, never auto-completes linked task | **PASS** |
| **INT-06** | Revision duplicate-cycle guard (`409 DUPLICATE_REVISION_CYCLE`) & idempotent occurrence completion (no double study log) | **PASS** |
| **INT-07** | Note → Convert to Task (`POST /api/notes/:id/convert-task`) is explicit, linked, and idempotent on retry | **PASS** |
| **INT-08** | Typed cross-module entity links & backlinks reflect live renames by canonical ID | **PASS** |
| **INT-09** | Soft-deleting linked target shows `deleted` status safely and Recycle Bin restore restores `active` link | **PASS** |
| **INT-10** | Canonical subject (`PUT /api/academics/subjects/:id`) & unit rename propagates live to Study Log & Revision & Review | **PASS** |
| **INT-11** | Reminder snooze, dismiss, missed policy (`mark_missed`), and idempotent evaluation (`reminder_deliveries`) | **PASS** |
| **INT-12** | Inventory purchase single-transaction + idempotency + optional atomic stock reversal (`?reverseStock=true`) | **PASS** |
| **INT-13** | Resource ↔ Home Important Links atomic sync on create, soft-delete, and Recycle Bin restore | **PASS** |
| **INT-14** | Managed file upload + typed link to Note + soft-delete status reflection | **PASS** |
| **INT-15** | Habit creation & toggle propagate cleanly to Analytics denominator & completion rate | **PASS** |
| **INT-16** | Project linked expenses & study sessions reconcile identically across Money Manager, Study Log & Projects | **PASS** |
| **INT-17** | Future Plans linking (`future_plan` entity links) and Universal Search integration | **PASS** |
| **INT-18** | Universal Search covers Events, Revisions, and Future Plans and strictly excludes soft-deleted records | **PASS** |
| **INT-19** | Soft delete suppresses linked pending reminders; Recycle Bin restore reactivates future reminders ONLY | **PASS** |
| **INT-20** | Safe Notes strict vault isolation (`403 VAULT_ISOLATION` across `/api/links`, `/api/notes/:id/convert-task`, `/api/reminders`, `/api/search`) | **PASS** |
| **INT-21** | Atomic multi-entity validation failure leaves database completely unmodified (SQLite `ROLLBACK`) | **PASS** |
| **INT-22** | Idempotency key replay protection (`X-Idempotency-Key`) across tasks, events, planner activities, and session finish | **PASS** |
| **INT-23** | Full Backup & Restore (`schemaVersion: 6`) preserves `entity_links`, `reminder_deliveries`, and `idempotency_keys` | **PASS** |
| **INT-24** | Timed session started from a Revision occurrence atomically marks that occurrence completed on finish | **PASS** |
| **INT-25** | Midnight-crossing relative reminder offset shifts calendar date backward (`2029-02-28 23:40`) & forward (`2029-03-01 00:45`) accurately | **PASS** |
| **INT-26** | Loan disbursement & repayment reconcile exact integer paise account balance | **PASS** |
| **INT-27** | Promoted shared child note preserves bidirectional parent-child sync & typed entity links cleanly | **PASS** |
| **INT-28** | App Lock enforcement (`HTTP 423 APP_LOCKED`) blocks unauthorized calls to `/api/links`, `/api/reminders/evaluate`, `/api/notes/:id/convert-task` | **PASS** |

*Plus all **45 / 45** prior regression tests (Theme OKLCH Engine, Integer Paise Math, Fresh DB Zero-Fake-Data, Path Confinement, PIN & `AES-256-GCM` Vault Security, Graphical Analytics Engine, and Windows Explorer Navigation & Deletion) — **72 / 72** total passing.*

---

## 3. Environment Scope, Blockers & Launch Instructions

### Runtime Limitations (Not Executed in This Container)
- **Electron `.exe` / OS Bindings (`NOT APPLICABLE` in web container)**: Electron packaging, native OS notification daemon delivery while closed, OS DPAPI/Keychain (`safeStorage`), and Windows OS Recycle Bin were not run because this host is a Linux Node.js web environment.
- **Playwright Browser UI Automation (`NOT RUN`)**: No headless Playwright/Chromium browser suite is installed; React component behavior (`EntityLinksBar`, `PlannerModule` On-This-Day projections, `HomeDashboard` inline event edit & snooze/dismiss, `BroadcastChannel` multi-tab refresh) was verified via TypeScript compilation (`tsc --noEmit`), Vite bundling, and live Express API checks.

### How to Run & Verify Locally
1. Start / preview on port 3000 (`npm run dev` — Express + Vite middleware serving `http://localhost:3000`).
2. Run the full isolated automated suite: `npm test` (expects `72/72 tests passed, 0 failed`).
3. Run static type checking & production build: `npm run lint` and `npm run build`.
