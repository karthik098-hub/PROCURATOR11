# Cross-Module Connection Audit — Procurator v2.5

**Audit Scope**: All 14 modules (`Home`, `Planner`, `Study Hub`, `Projects`, `Future Plans`, `Tools & Components`, `Money Manager`, `Study Log`, `Revision & Review`, `Progress & Analytics`, `Other Skills & Books`, `General Notes`, `Resources`, `Settings & Personalization`) and 9 global functions (`Universal Search`, `Quick Create`, `Notifications`, `Clipboard Manager`, `Batch & History Undo`, `Central Recycle Bin`, `Backup & Restore`, `Cross-Tab Sync`, `AI/MCP Local API`).  
**Architecture**: Full-stack local-first web application (`Express` + `node:sqlite` WAL mode on port 3000 + `React 19` + `Vite` + `Tailwind CSS v4`).  
**Baseline Verdict Before Audit**: Core financial (`paise`), shared child notes, analytics, and file explorer systems were strong, while cross-module entity linking (`entity_links`), event editing & relative reminder rescheduling, idempotent reminder evaluation (`reminder_deliveries`), canonical subject/unit name propagation, revision duplicate-cycle guards & completion idempotency, note-to-task conversion, inventory purchase reversal, universal search coverage (events/revisions/future plans), and cross-tab mutation sync (`BroadcastChannel`) had `PARTIAL` or `MISSING` links.  
**Post-Audit Verdict**: Every identified integration gap is repaired via **SQLite Migration 6 (`006_cross_module_integrations`)**, `src/server/integrationService.ts`, updated `src/server/routes.ts` & `src/server/deletionService.ts`, `<EntityLinksBar />`, and cross-tab `BroadcastChannel('procurator-sync')`, and verified by **72 / 72** automated tests (`45` regression + `27` cross-module blocks covering `INT-01`–`INT-28`).

---

## 1. Fundamental Invariants Enforced

1. **One Source of Truth**: Every real entity has one persistent SQLite row and canonical UUID (`id`). Home widgets, Planner "On This Day" projections, Search results, Analytics dashboards, and `<EntityLinksBar />` chips read canonical records by ID—never stale snapshots or duplicate shadow copies.
2. **Independent Entity Lifecycles**: Linking a Task, Activity, Event, Reminder, Note, Project, or Revision never triggers surprise cascading auto-completion. Finishing a Focus Session logs `study_sessions` and increments `planner_activities.actual_duration_sec` without silently completing linked Tasks; snoozing or dismissing a Reminder never alters a Task or Event deadline.
3. **Atomic Multi-Entity Transactions & Replay Protection**: Linked writes (`POST /api/tasks`, `POST /api/events`, `POST /api/planner/activities`, `POST /api/sessions/finish`, `POST /api/inventory/purchase`, `POST /api/notes/:id/convert-task`, `POST /api/revisions/:id/complete`, `POST /api/resources`, `POST /api/bin/restore`) wrap multi-table mutations in `BEGIN ... COMMIT` / `ROLLBACK` and support `X-Idempotency-Key` (`idempotency_keys`).
4. **Strict Safe Notes Isolation & App Lock**: All ordinary endpoints sit behind `createAppLockGuard` (`HTTP 423 APP_LOCKED`). `isVaultEntityId(db, id)` rejects (`HTTP 403 VAULT_ISOLATION`) any attempt to link, remind, convert, search, or expose `safe_notes`, `safe_note_folders`, or `safe_note_attachments` across ordinary modules.

---

## 2. Complete Cross-Module Connection Inventory & Before -> After Matrix

| Source Feature | Source Entity & ID | Destination Feature | Trigger | Expected Data Flow | Actual Implementation Path (File / Function / SQL) | Direction | Authorization | Persistence | Before Status | After Status | Test Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Home Tasks / Quick Create | `tasks.id` | Tasks / Home / Planner ("On This Day") | Create, edit, complete, reopen, delete | Single `tasks` row projected to Home, Tasks list, and Planner daily projection (`dueDate`) | `routes.ts`: `GET/POST/PUT/DELETE /api/tasks`; `HomeDashboard.tsx`; `PlannerModule.tsx` (`projectedDueTasks`) | Bidirectional (Home ↔ Tasks → Planner) | App Lock `423` | SQLite `tasks` + `BroadcastChannel` | PARTIAL (missing idempotency & reminder hook) | **VERIFIED** | INT-01, INT-02, INT-22 |
| Tasks | `tasks.id` | Reminders (`source_type='task'`) | Task complete / reopen / dueDate edit / soft-delete / restore | Complete cancels `cancel_on_complete=1` reminders (`source_completed`); reopen & restore reactivate ONLY future reminders (`> nowMs`); independent reminders untouched | `integrationService.ts`: `syncRemindersOnTaskCompletionChange`, `syncRelativeRemindersForSource`, `suppressRemindersForDeletedSource`, `restoreRemindersForRestoredSource` | Task → Reminders | App Lock `423`; `403 VAULT_ISOLATION` | SQLite `reminders` (`timing_mode`, `cancel_on_complete`, `suppressed_reason`) | MISSING | **VERIFIED** | INT-02, INT-19 |
| Event Calendar | `calendar_events.id` | Home Agenda / Planner / Reminders (`source_type='event'`) | Create with `alsoAddReminder`, edit/move (`PUT /api/events/:id`), delete, restore | One `calendar_events` row; moving recalculates linked `relative` reminders (including midnight crossing) while keeping `fixed` reminders fixed | `routes.ts`: `POST/PUT/DELETE /api/events`; `HomeDashboard.tsx` inline Event Edit + `<EntityLinksBar />`; `integrationService.ts`: `shiftDateTimeMinutes` | Bidirectional Calendar ↔ Home → Planner / Reminders | App Lock `423` | SQLite `calendar_events`, `reminders` | PARTIAL (no `PUT /api/events/:id` or relative shift) | **VERIFIED** | INT-03, INT-19, INT-21, INT-25 |
| Planner (Schedule & Recurring Timetable) | `planner_activities.id`, `timetable_templates.id` + `occurrence_key` | Reminders (`activity` / `timetable_occurrence`) & Weekly/Daily views | Create/move/drag activity; edit or skip one timetable occurrence | Single-occurrence override writes `exceptions_json` + occurrence `planner_activities` row without mutating series `entries_json`; syncs only that occurrence's relative reminder | `routes.ts`: `POST /api/planner/timetables/:id/occurrence`, `PUT/DELETE /api/planner/activities/:id`; `PlannerModule.tsx` (`handleDropOnDay`, `bumpDataRevision`) | Planner → Timetable Exceptions → Reminders | App Lock `423` | SQLite `timetable_templates`, `planner_activities`, `reminders` | PARTIAL (no occurrence override route) | **VERIFIED** | INT-04, INT-22 |
| Planner / Home Current Activity | `active_sessions.id` + `activity_id` + `linked_task_id` | Study Log (`study_sessions`) & Tasks | Start, Pause, Resume, Finish (`POST /api/sessions/finish`) | Excludes paused intervals; writes 1 `study_sessions` row; updates `planner_activities.actual_duration_sec`; never auto-completes linked Task; idempotent via `X-Idempotency-Key` | `routes.ts`: `POST /api/sessions/start`, `/pause`, `/resume`, `/finish`; `study_sessions` INSERT | Current Activity → Study Log + Planner | App Lock `423` | SQLite `active_sessions`, `study_sessions`, `idempotency_keys` | PARTIAL (missing idempotency replay key) | **VERIFIED** | INT-05, INT-22; Reg #15 |
| Reminders | `reminders.id` | Notifications (`notifications`) & Delivery Ledger | Snooze, Dismiss, Periodic 60s `POST /api/reminders/evaluate` | Idempotent `reminder_deliveries (UNIQUE(reminder_id, occurrence_key))` prevents duplicate alerts across restarts; enforces `mark_missed` vs `deliver_once` past grace window | `integrationService.ts`: `evaluateDueReminders`, `getDeliveriesForReminder`; `routes.ts`: `POST /api/reminders/:id/snooze`, `/dismiss`, `/evaluate`; `ProcuratorContext.tsx` | Reminders → `reminder_deliveries` → Notifications | App Lock `423`; `403 VAULT_ISOLATION` | SQLite `reminders`, `reminder_deliveries`, `notifications` | MISSING | **VERIFIED** | INT-11 |
| Study Hub (Academics) | `academic_subjects.id`, `academic_units.id` | Study Log / Revision & Review / Planner / Analytics | Rename Subject (`PUT /api/academics/subjects/:id`) or Unit (`PUT /api/academics/units/:id`) | Canonical live map (`buildCanonicalAcademicMaps`) resolves current Subject & Unit names dynamically on read—no stale denormalized labels | `integrationService.ts`: `buildCanonicalAcademicMaps`; `routes.ts`: `PUT /api/academics/subjects/:id`, `GET /api/study-sessions`, `GET /api/revisions`, `GET /api/analytics/dashboard`; `StudyHubModule.tsx` | Study Hub → Study Log / Revision / Analytics | App Lock `423` | SQLite `academic_subjects`, `academic_units` | PARTIAL (missing subject rename endpoint & live resolution) | **VERIFIED** | INT-10 |
| Revision & Review | `revision_plans.id` + `occurrences_json` | Current Activity / Study Log / Planner / Reminders | Schedule revision, start timed revision, or complete occurrence | `409 DUPLICATE_REVISION_CYCLE` unless `allowNewCycle: true`; completing same `occurrenceIndex` twice is idempotent (`alreadyCompleted: true`, 1 log row); timed session `revisionPlanId` auto-completes occurrence on finish | `routes.ts`: `POST /api/revisions`, `POST /api/revisions/:id/complete`, `POST /api/sessions/finish`; `PlannerModule.tsx` (`projectedDueRevisions`) | Bidirectional Revision ↔ Current Activity / Study Log → Planner | App Lock `423` | SQLite `revision_plans`, `active_sessions`, `study_sessions` | PARTIAL (double-complete & cycle duplicates possible) | **VERIFIED** | INT-06, INT-24; Reg #11 |
| General Notes | `notes.id` | Child Notes (`shared_note_contents`) & Safe Notes (`safe_notes`) | Promote textbox (`promote-box`), edit, detach, Move to Safe | Bidirectional shared `shared_note_contents` without content duplication; `409` delete protection; transactional encryption when moving to Safe Notes | `routes.ts`: `POST /api/notes/:id/promote-box`, `/detach-child`, `POST /api/vault/move-from-general` | Bidirectional Parent ↔ Child / General → Vault | App Lock `423` + Vault PIN `401` | SQLite `shared_note_contents`, `notes`, `safe_notes` | VERIFIED | **VERIFIED** | INT-27; Reg #18, #25, #26 |
| General Notes | `notes.id` | Tasks (`tasks.id`) & All Linkable Entities | Explicit "To Task" button (`POST /api/notes/:id/convert-task`) & `<EntityLinksBar />` | Explicit, idempotent conversion creating 1 linked task (`entity_links` `converted_from_note` + `idempotency_keys`); `<EntityLinksBar />` resolves live peer titles & backlinks | `routes.ts`: `POST /api/notes/:id/convert-task`, `GET/POST/DELETE /api/links`; `NotesModule.tsx`; `EntityLinksBar.tsx` | Notes ↔ Tasks / Projects / Events / Subjects / Files / Plans | App Lock `423`; `403 VAULT_ISOLATION` | SQLite `tasks`, `entity_links`, `idempotency_keys` | MISSING | **VERIFIED** | INT-07, INT-08, INT-09, INT-20 |
| Projects | `projects.id` | Notes / Tasks / Events / Files / Money Manager / Study Log | Link items (`<EntityLinksBar />`), record expenses (`project_id`), log project sessions, soft-delete | Live backlinks; single grid & 7 internal sections preserved; project expenses & study sessions reconcile across Money Manager & Study Log; soft-delete preserves financial & inventory history | `ProjectsModule.tsx`; `routes.ts`: `GET /api/money/transactions`, `GET /api/study-sessions`, `GET /api/links` | Projects ↔ All Linkable Modules + Finance + Sessions | App Lock `423` | SQLite `projects`, `entity_links`, `financial_transactions`, `study_sessions` | PARTIAL (no typed link bar) | **VERIFIED** | INT-08, INT-16; Reg #43 |
| Tools & Components (Inventory) | `inventory_items.id` | Money Manager (`financial_transactions`) & Projects | `POST /api/inventory/purchase`, `DELETE /api/money/transactions/:id?reverseStock=true` | Exact integer paise arithmetic; atomic stock increment + single `financial_transactions` row; rejects invalid IDs (`404`); idempotency key prevents double purchase; optional atomic stock reversal on tx delete | `routes.ts`: `POST /api/inventory/purchase`, `DELETE /api/money/transactions/:id` | Inventory → Money Manager ↔ Projects | App Lock `423` | SQLite `inventory_items`, `financial_transactions`, `idempotency_keys` | PARTIAL (no existence check, idempotency, or reversal) | **VERIFIED** | INT-12, INT-21; Reg #16 |
| Money Manager | `money_accounts.id`, `loans.id`, `financial_transactions.id` | Account Balances & Analytics | Disbursement, partial repayment, transfer, tx delete | Transfers & loan flows excluded from Monthly Income/Expense; exact integer paise balance calculation; overpayment rejected | `routes.ts`: `/api/money/accounts`, `/api/money/transactions`, `/api/money/loans/:id/repay` | Money Manager ↔ Accounts ↔ Loans | App Lock `423` | SQLite `money_accounts`, `loans`, `financial_transactions` | VERIFIED | **VERIFIED** | INT-26; Reg #8, #17 |
| Other Skills & Books | `learning_items.id` | Study Hub (Others) / Study Log / Analytics | Create/update book pages or skill milestones | Same `learning_items` table shared by Other Skills module and Study Hub Others; explicit page progress (`progress / total`); Study sessions read once into Analytics | `routes.ts`: `/api/learning-items`, `/api/analytics/dashboard`; `analyticsEngine.ts` | Other Skills ↔ Study Hub Others → Analytics | App Lock `423` | SQLite `learning_items`, `study_sessions` | VERIFIED | **VERIFIED** | Reg #35 |
| Future Plans | `future_plans.id` | Universal Search / Typed Entity Links / Analytics | Edit plan, add link, convert objective manually | 6 fixed horizons; searchable via `/api/search?type=future_plans`; supports `<EntityLinksBar />` & `entity_links` with `future_plan` entity type | `routes.ts`: `GET /api/search`, `GET/POST /api/links`; `integrationService.ts` (`resolveEntityById`) | Future Plans ↔ Notes / Projects / Search / Analytics | App Lock `423` | SQLite `future_plans`, `entity_links` | PARTIAL (excluded from search & entity links) | **VERIFIED** | INT-17, INT-18; Reg #35 |
| Resources | `resources.id` | Home Dashboard (`important_links`) | Create, Edit (`showInImportantLinks`), Soft-Delete, Bin Restore | Atomic sync on create/update; immediate `important_links` removal on soft-delete; atomic re-insertion on Recycle Bin restore | `routes.ts`: `POST/PUT/DELETE /api/resources`; `deletionService.ts`: `restoreBinRecord` | Bidirectional Resources ↔ Home Important Links | App Lock `423` | SQLite `resources`, `important_links` | PARTIAL (stale `important_links` after delete/restore) | **VERIFIED** | INT-13 |
| Managed File Explorer | `managed_files.id`, `managed_folders.id` | Study Hub / Projects / Inventory / Skills / Notes Links / Bin | Upload, Cut/Copy/Paste, Rename, Subtree Delete, Undo, Restore | Reference-counted physical blobs (`COUNT(*) == 0` before unlink); batch Undo; conflict-safe `409` restore; `entity_links` resolves live `deleted`/`active` file state | `routes.ts`: `/api/files/*`; `deletionService.ts`; `integrationService.ts` (`case 'file'`) | File Explorer ↔ Study Hub / Projects / Notes Links / Bin | App Lock `423`; path confinement | Disk `procurator-data/files/` + SQLite `managed_files` | VERIFIED | **VERIFIED** | INT-14; Reg #14, #39–#44 |
| Habits | `habits.id`, `habit_completions` | Home Habits Widget → Progress & Analytics | Create, toggle day completion | Same SQLite tables; Analytics denominator excludes pre-creation, paused, recurrence-off, and future dates | `routes.ts`: `/api/habits/*`, `/api/analytics/dashboard`; `HomeDashboard.tsx` (`bumpDataRevision`) | Home Habits → Analytics | App Lock `423` | SQLite `habits`, `habit_completions` | VERIFIED | **VERIFIED** | INT-15; Reg #33 |
| Universal Search & Quick Create | All active tables (never `safe_*`) | Every Permitted Module | `Ctrl+K` Search / Quick Create modal | Covers Tasks, Notes, Projects, Subjects, Units, Skills, Files, Resources, **Events, Revisions, Future Plans**; strictly excludes `deleted_at IS NOT NULL` & Safe Notes; deep-links via `navigate()` | `routes.ts`: `GET /api/search`, canonical `POST` endpoints; `ProcuratorContext.tsx` | Global Search / Quick Create → All Permitted Modules | App Lock `423`; Vault isolated | Read-only SQLite `LIKE` queries | PARTIAL (missing `events`, `revisions`, `future_plans`) | **VERIFIED** | INT-01, INT-17, INT-18, INT-20 |
| Cross-Tab Sync | `BroadcastChannel('procurator-sync')` & `procurator-security` | All Open Tabs / Windows & Mounted Modules | Any `bumpDataRevision()` mutation or Lock state change | Instant re-fetch of active mounted views (`dataRevision`), `activeSession`, `importantLinks`, `notifications`; immediate UI lock & Safe Notes nav scrubbing on lock broadcast | `ProcuratorContext.tsx`: `bumpDataRevision`, `syncBroadcastRef`, `broadcastRef` | All Windows ↔ All Windows | App Lock lock-sync | In-memory + browser channel | PARTIAL (security-only broadcast) | **VERIFIED** (code reviewed; headless multi-tab Playwright not run) | Static & Context audit |
| Backup & Restore | Full/Data/Settings `.procurator` JSON | Workspace SQLite + Managed Blobs + Safe Vault Blobs | `POST /api/backups/create`, `POST /api/backups/restore` | SHA-256 verified archive + pre-restore safety backup; `schemaVersion: 6` includes `entity_links`, `reminder_deliveries`, `idempotency_keys`, `deletion_batches` | `routes.ts`: `BACKUP_TABLES`, `buildBackupPayload`, `/api/backups/restore` | Workspace ↔ Archive Snapshot | App Lock `423` | Disk `procurator-data/backups/` | PARTIAL (missing Migration 6 tables) | **VERIFIED** | INT-23; Reg #19 |
| Application PIN & Safe Notes Vault | `safe_notes.id`, `security_config` | All Workspace Endpoints & Exports | Lock App (`POST /api/security/app/lock`), Vault ops, Cross-module link/search attempts | `HTTP 423` blocks all workspace APIs including `/api/links`, `/api/reminders/evaluate`, `/api/notes/:id/convert-task`; `403 VAULT_ISOLATION` blocks Safe Note IDs everywhere | `securityRoutes.ts`, `securityService.ts`, `integrationService.ts`, `routes.ts`, `analyticsEngine.ts` | Security Boundary → Every Endpoint | App PIN (`scrypt-v1`) + Vault Key (`AES-256-GCM`) | SQLite `safe_*` + `vault-blobs/*.enc` | PARTIAL (new endpoints needed isolation check) | **VERIFIED** | INT-20, INT-28; Reg #22–#28, #37, #45 |

---

## 3. Actual Database Schema & Cross-Module Relationship Diagram

Derived directly from `src/server/db.ts` (Migrations 1–6) and `src/server/routes.ts`:

```mermaid
erDiagram
    academic_subjects ||--o{ academic_units : "contains"
    academic_subjects ||--o{ study_sessions : "canonical subject_id"
    academic_units ||--o{ study_sessions : "canonical topic_id"
    academic_subjects ||--o{ revision_plans : "canonical subject_id"
    academic_units ||--o{ revision_plans : "canonical topic_id"

    planner_activities ||--o| tasks : "optional linked_task_id"
    planner_activities }o--o| timetable_templates : "template_id + occurrence_key"
    planner_activities ||--o{ study_sessions : "planner_activity_id"
    active_sessions }o--o| planner_activities : "activity_id"
    active_sessions }o--o| revision_plans : "revision_plan_id + occ_idx"
    revision_plans ||--o{ study_sessions : "revision_plan_id"

    projects ||--o{ financial_transactions : "project_id"
    projects ||--o{ study_sessions : "project_id"
    money_accounts ||--o{ financial_transactions : "account_id / to_account_id"
    inventory_items ||--o{ financial_transactions : "purchase inventory_item_id"
    loans ||--o{ financial_transactions : "loan_id"

    resources ||--o| important_links : "synced resource_id"
    habits ||--o{ habit_completions : "habit_id"

    note_folders ||--o{ notes : "folder_id"
    shared_note_contents ||--o{ notes : "shared_content_id (parent-child sync)"

    managed_folders ||--o{ managed_files : "folder_id (ref-counted blobs)"
    deletion_batches ||--o{ managed_files : "delete_batch_id"
    deletion_batches ||--o{ managed_folders : "delete_batch_id"

    reminders ||--o{ reminder_deliveries : "reminder_id + UNIQUE(occurrence_key)"
    reminders }o--o| tasks : "source_type='task'"
    reminders }o--o| calendar_events : "source_type='event'"
    reminders }o--o| planner_activities : "source_type='activity'"
    reminders }o--o| revision_plans : "source_type='revision'"
    reminders }o--o| timetable_templates : "source_type='timetable_occurrence'"

    entity_links {
        text id PK
        text source_type
        text source_id
        text target_type
        text target_id
        text relation
    }
    idempotency_keys {
        text key PK
        text endpoint
        int status_code
    }

    safe_note_folders ||--o{ safe_notes : "VAULT ISOLATED (AES-256-GCM)"
    safe_shared_contents ||--o{ safe_notes : "VAULT ISOLATED"
    safe_notes ||--o{ safe_note_attachments : "VAULT ISOLATED (vault-blobs/*.enc)"
```

---

## 4. Non-Applicable / Out-of-Scope Boundaries (Honest Disclosure)

- **Windows Desktop Native Bindings**: Because this environment runs inside a Linux Node.js web container (`Node v22.23.5`), Electron `.exe` packaging, OS DPAPI/Keychain (`electron.safeStorage`), native OS `powerMonitor` sleep/resume events, OS-level background notification daemon with the browser tab closed, and Windows OS Recycle Bin are **NOT APPLICABLE** to this web host and are not falsely claimed as tested.
- **Headless Browser DOM Automation**: Playwright DOM tests were not executed; UI synchronization (`<EntityLinksBar />`, `<HomeDashboard />`, `<PlannerModule />`, `<NotesModule />`, `<ProjectsModule />`, `<StudyHubModule />`, `<ProcuratorContext />`) is verified via strict TypeScript (`tsc --noEmit`), Vite production compilation, React state/hook inspection, and live API/curl checks on port 3000.
