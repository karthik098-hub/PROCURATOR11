# Procurator MCP Server & Plugin Architecture Handover

**Version:** 2.7.0 (`MCP_SERVER_VERSION = "1.0.0"`)  
**Scope:** Local-first Model Context Protocol (MCP) server, client authentication, human-in-the-loop approvals, Vault isolation, Tool Manager UI, and complete 17-module / 153-tool registry.

---

## 1. Transports & Connection Endpoints

Procurator exposes two loopback/local MCP transports backed by the same scoped `McpServer` factory (`src/server/mcpServerFactory.ts`):

1. **Streamable HTTP (`streamable_http`)**
   - Mounted at **`http://127.0.0.1:3000/api/mcp`** (supports `POST`, `GET`, `DELETE`) in `src/server/mcpRoutes.ts`.
   - Disabled by default (`mcp_server_config.enabled = false`, `http_enabled = false`). Enable or start it locally via **Settings → AI & Integrations**.
   - **Loopback Host & Origin Validation:** Rejects non-loopback `Host` or `Origin` headers.
   - **Session Management:** Issues UUID `Mcp-Session-Id` headers persisted in `mcp_sessions` with configurable `sessionTtlMinutes` (default `60`).

2. **Stdio (`stdio`)**
   - Entrypoint: `src/mcp/stdio.ts` (`npm run mcp:stdio` or `node --import tsx src/mcp/stdio.ts`).
   - Authenticates via `PROCURATOR_MCP_TOKEN` against the local SQLite database or active HTTP server.
   - **Zero stdout noise:** Diagnostics write exclusively to `stderr` so `stdout` carries pure JSON-RPC 2.0 frames.
   - **Fail-closed under App Lock:** Refuses to start with exit code `1` whenever Application Lock is enabled.

---

## 2. Security, Authentication & Vault Isolation

### 2.1 Scrypt Bearer Token Authentication
- Client tokens use prefix **`pr_mcp_`** + 24 random bytes (`hex`).
- Raw secrets are shown **once** on creation/rotation and stored strictly as **scrypt** hashes (`N=16384, r=8, p=1`, random 16-byte salt).
- Audit logs (`mcp_audit_logs`) and `GET /api/mcp/clients` responses never contain raw tokens or password/scrypt hashes.
- Token rotation and client revocation immediately terminate active Streamable HTTP transports for that client.

### 2.2 Fail-Closed Application Lock & Rate Limiting
- Every HTTP request and stdio tool call checks `SecurityService.isAppUnlockedState()`. When locked, HTTP returns **`423 APP_LOCKED`** and active sessions are closed immediately.
- Configurable `maxPayloadBytes` (default `262144` bytes / 256 KB; HTTP returns `413 PAYLOAD_TOO_LARGE`) and per-client sliding-window `rateLimitPerMin` (default `60` req/min; returns `429`).

### 2.3 Permanent Safe Notes & Vault Isolation (`403 VAULT_ISOLATION`)
- Safe Notes, Safe Folders, Safe Attachments, PIN verifiers, Recovery Keys, and Vault tables are **hard-excluded** across `isHardExcludedTarget()` (`src/shared/mcpTypes.ts`), `isVaultEntityId()` (`src/server/integrationService.ts`), `isVaultRestrictedOwner()` (`src/server/fileOpsService.ts`), and `createScopedMcpServer()`.
- Tools attempting to read, list, search, upload, move, copy, link, export, restore, or undo Vault records immediately fail with **`403 VAULT_ISOLATION`**.
- `tools/list` never exposes any Safe Notes or Vault-named tools.

---

## 3. Human-in-the-Loop Approval Flow

High-impact mutations (`requiresApproval: true`) use a two-step preview + cryptographic nonce approval protocol managed by `McpApprovalService` (`src/server/mcpApprovalService.ts`):

1. An MCP client invokes an approval-gated tool (e.g., `delete_note`, `bulk_delete_files`, `create_transaction`, `purchase_component`, `restore_record`).
2. `handleApprovalGatedTool()` records a **`pending`** approval with:
   - Structured `McpApprovalPreview` (`affectedRecords`, `before`, `after`, `affectedLinks`, `sideEffects`).
   - Canonical `argsHash` and `expectedVersions` snapshot to prevent stale-record execution (`409 STALE_RECORD`).
   - Short-lived approval expiry window.
3. The local user reviews the preview inside **Settings → AI & Integrations → Approvals** (or via `/api/mcp/approvals/:id/approve` / `/reject`).
4. Approval consumes the single-use nonce and invokes the registered backend executor directly; clients can also poll `check_approval_status` or cancel with `cancel_approval`.

---

## 4. 17-Module RBAC & Scope Constraints

Each MCP client (`McpClientPublic`) carries per-module `{ read, create, update, delete }` flags across **17 modules** (`MCP_MODULE_LIST` in `src/shared/mcpTypes.ts`), presets (`no_access`, `read_only`, `read_create`, `read_edit`, `full_access`, `custom`), and entity allow-lists (`scopes`):

| Module ID | Label | Scope / Security Guard |
|---|---|---|
| `tasks` | Tasks | Standard CRUD |
| `planner` | Planner | Standard CRUD + overlap checks |
| `events` | Calendar Events | Standard CRUD |
| `reminders` | Reminders | Standard CRUD + recurrence occurrence expansion |
| `notes` | General Notes | `allowedFolderIds` scope; Safe Notes blocked (`403 VAULT_ISOLATION`); shared child delete guard (`409`) |
| `study_hub` | Study Hub | `allowedSubjectIds` scope; dynamic `study_sections` / `study_groups` / `study_material_categories` |
| `files` | Files & Folders | `allowedSubjectIds` / `allowedProjectIds` scopes; `resolveSafeManagedPath()`; 15 MB upload cap; Vault blocked (`403`) |
| `sessions` | Active Timer & Study Logs | Timer pause/resume/finish state machine |
| `revisions` | Revision & Review | Spaced repetition scheduling |
| `projects` | Projects | `allowedProjectIds` scope; 5 official statuses; ideas/logs/milestones/components |
| `learning` | Skills & Books | Reading bounds (`currentPage <= totalPages`) |
| `future_plans` | Future Plans | 6 horizon objectives & linked planner activities |
| `inventory` | Tools & Components | Stock CRUD; `purchase_component` requires both `inventory.create` + `finance.create` + `financialOptIn` + approval |
| `resources` | Resources | `http:`/`https:` URL validation; Important Links provider detection |
| `finance` | Money Manager (Finance) | **Sensitive:** Requires explicit `financialOptIn = true` + UI approval for all writes |
| `analytics` | Progress & Analytics | **Read-only only** (`readOnlyOnly: true`); authoritative server aggregation |
| `global` | Workspace Search & Trash | Permission-filtered search, links, trash, approvals & undo |

---

## 5. Complete Tool Inventory (159 Tools)

### 5.1 Planning, Tasks, Events & Reminders (`src/server/mcpTools/planningTools.ts` — 44 tools)
- **Tasks (`tasks`):** `list_tasks`, `list_recurring_tasks` *(single-bar consolidated series + streaks)*, `get_task`, `create_task` *(supports 13 recurrence modes, dueTime, targetDurationMin)*, `create_task_from_reminder` *(explicitly creates/links a task from a reminder)*, `update_task` *(supports series/occurrence scope)*, `complete_task`, `complete_task_occurrence`, `reschedule_task_occurrence`, `reopen_task`, `delete_task` *(approval, supports `series | future | occurrence` scope)*, `restore_task` *(approval)*
- **Planner (`planner`):** `list_schedule`, `get_daily_plan`, `create_activity`, `reschedule_activity` *(approval)*, `update_activity`, `cancel_activity` *(approval)*, `list_timetable`
- **Calendar Events (`events`):** `list_events`, `create_event`, `update_event`, `delete_event` *(approval)*
- **Reminders (`reminders`):** `list_reminders`, `list_reminder_series` *(single-bar series: notification-only delivery/snooze/missed stats for ordinary reminders; task completion/overdue stats only for task-linked reminders)*, `get_reminder_series`, `list_reminder_occurrences` *(paginated series occurrences OR date-range expansion)*, `get_notification_history` *(chronological delivered/snoozed/dismissed/skipped/missed/delivery_failed log)*, `create_reminder` *(notification-only by default across all 13 recurrence modes; opt-in `addToTasks` / `existingTaskId`)*, `update_reminder`, `update_reminder_series` *(series or `future` split)*, `notify_reminder_now`, `snooze_reminder` *(occurrence-isolated)*, `snooze_reminder_occurrence`, `dismiss_reminder` *(occurrence-isolated)*, `dismiss_reminder_occurrence`, `complete_reminder_occurrence` *(task-linked reminders only; rejects ordinary reminders with `400 REMINDER_NOT_TASK_LINKED`)*, `reschedule_reminder_occurrence`, `skip_reminder_occurrence`, `pause_reminder_series`, `resume_reminder_series`, `link_reminder_to_task`, `unlink_reminder_from_task` *(preserves linked task & history)*, `delete_reminder` *(approval, supports `series | future | occurrence` scope)*

### 5.2 General Notes, Study Hub, Study Log & Revisions (`src/server/mcpTools/knowledgeTools.ts` — 45 tools)
- **Notes (`notes`):** `search_notes`, `list_notes`, `get_note`, `create_note`, `append_note`, `update_note`, `link_note`, `move_note`, `delete_note` *(approval, `409 SHARED_CHILD_PROTECTED`)*, `edit_note_section`, `create_textbox`, `update_textbox`, `delete_textbox`, `insert_note_image` *(managedFileId or base64Data → `notes-attachments/`)*, `resize_note_image` *(width/height/aspectLocked/crop)*, `move_note_object`, `rotate_note_image`, `insert_equation` *(server-side KaTeX rendering with `<code class="pr-math-invalid">` fallback)*, `insert_table`, `export_note` *(`md | txt | html | svg | procurator`)*
- **Study Hub (`study_hub`):** `list_semesters`, `list_subjects`, `list_topics`, `get_topic_progress`, `update_topic_progress`, `list_study_files`, `link_study_material`, `create_study_section`, `create_study_group`, `create_subject`, `update_subject`, `rename_study_category`
- **Sessions & Study Log (`sessions`):** `get_current_activity`, `start_activity`, `pause_activity`, `resume_activity`, `finish_activity`, `list_study_logs`, `create_study_log`, `update_study_log`
- **Revision & Review (`revisions`):** `list_due_revisions`, `list_upcoming_revisions`, `schedule_revision`, `complete_revision`, `reschedule_revision`

### 5.3 Files & Folders (`src/server/mcpTools/fileTools.ts` — 11 tools)
- **`files`:** `list_files`, `create_folder`, `rename_folder`, `rename_file`, `move_folder`, `move_file`, `copy_file`, `upload_file` *(15 MB limit, path traversal rejection, SHA-256 checksum)*, `bulk_move_files`, `bulk_copy_files`, `bulk_delete_files` *(approval-gated, Recycle Bin soft delete)*

### 5.4 Projects, Learning, Future Plans, Inventory & Resources (`src/server/mcpTools/workspaceTools.ts` — 37 tools)
- **Projects (`projects`):** `list_projects`, `get_project`, `create_project`, `update_project`, `list_milestones`, `update_milestone`, `link_project_note`, `link_component`, `list_project_logs`, `create_project_log`, `update_project_ideas`, `delete_project` *(approval)*
- **Skills & Books (`learning`):** `list_skills`, `list_books`, `update_skill_progress`, `update_reading_progress`, `create_learning_log`, `create_skill_or_book`
- **Future Plans (`future_plans`):** `list_goals`, `create_goal`, `update_goal`, `list_goal_milestones`, `create_goal_activity`
- **Tools & Components (`inventory`):** `list_components`, `get_component`, `create_component`, `update_component_quantity`, `update_component`, `delete_component` *(approval)*, `purchase_component` *(approval + Finance opt-in)*
- **Resources & Important Links (`resources`):** `list_resources`, `create_resource`, `link_resource`, `update_resource`, `delete_resource` *(approval)*, `create_important_link` *(provider auto-detection)*, `delete_important_link` *(approval)*

### 5.5 Finance, Analytics & Global Tools (`src/server/mcpTools/financeAnalyticsGlobalTools.ts` — 22 tools)
- **Finance (`finance`, opt-in required):** `list_accounts`, `list_transactions`, `get_expense_summary`, `create_transaction` *(approval)*, `update_transaction` *(approval)*, `delete_transaction` *(approval)*, `restore_transaction` *(approval)*
- **Analytics (`analytics`, read-only):** `get_progress_summary`, `get_study_time_series`, `get_subject_progress`, `get_habit_summary`, `get_task_completion`, `get_revision_workload`, `get_project_summary`
- **Global (`global`):** `search_workspace`, `get_workspace_summary`, `get_record_relationships`, `list_trash`, `restore_record` *(approval)*, `check_approval_status` *(any authenticated client)*, `cancel_approval` *(any authenticated client)*, `undo_mcp_change` *(reverts reversible `change_history` entries; enforces Vault isolation & Finance opt-in)*

### 5.6 MCP Resources & Prompts (`src/server/mcpServerFactory.ts`)
- **Resources (read-only, Vault-isolated):** `procurator://tasks/{id}`, `procurator://notes/{id}`, `procurator://projects/{id}`, `procurator://activities/{id}`, `procurator://study-subjects/{id}`
- **Prompts:** `daily_planning`, `weekly_review`, `study_plan_prep`

---

## 6. Tool Catalog API & Tool Manager UI

- **Admin Catalog Endpoint:** `GET /api/mcp/tools?clientId=<optional>` (protected by `AppLockGuard` inside `adminRouter`).
  - Returns `{ total, clientId, modules: MCP_MODULE_LIST, tools }` where each tool includes `name`, `title`, `description`, `module`, `action`, `readOnlyHint`, `destructiveHint`, `requiresApproval`, `requiresFinanceOptIn`, `anyAuthenticatedClient`, and `permittedForClient` (`boolean | null`).
- **Tool Manager UI (`src/client/components/McpSettingsPanel.tsx`):**
  - Accessible at **Settings → AI & Integrations → Tools (`tab=tools`)**.
  - Provides live search, module filter across all 17 modules, action filter (`read | create | update | delete`), per-client effective permission preview (`Allowed` vs `Blocked` against any registered client), and safety/capability badges (`Read-Only`, `Approval Required`, `Destructive`, `Finance Opt-In`).
