# PROCURATOR — Intelligent Quick Access and Exact-Location Navigation

## 1. Objective

Upgrade the existing Home Dashboard Quick Access widget so that it automatically learns the specific pages, functions, subjects, folders and workspaces I use most frequently and opens those exact destinations in one click, rather than opening only the parent module.

For example, if I frequently open Semester 4, Quick Access must display **Semester 4** and directly open the Semester 4 subject list. It must not merely open Study Hub, the Semester landing page, or the eight-semester overview.

Implement this in my existing Google AI Studio project linked to the GitHub repository `thinesh-1115C/Overall-dashboard-for-college-students-`. Preserve all existing modules, data, themes and dashboard layout. This requirement complements the customizable Study Hub and Windows-style file management prompts.

## 2. Audit and correct the existing implementation

Inspect the current source before making changes, especially:

- `src/client/context/ProcuratorContext.tsx` — `trackVisit`, navigation state and bootstrap.
- `src/client/modules/HomeDashboard.tsx` — Quick Access widget and click handler.
- `src/client/modules/StudyHubModule.tsx` — nested Study Hub destinations.
- `src/shared/navigationEngine.ts` and shared navigation/Quick Access types.
- `src/server/routes.ts` — `/api/quick-access/visit`, `/api/bootstrap` and preferences.
- `src/server/db.ts` — `quick_access` table and migrations.
- `src/client/modules/SettingsModule.tsx` — dashboard preferences.

The inspected repository currently constructs Quick Access keys from `moduleId` and optional `entityId`, discarding the complete navigation parameters. The dashboard click handler splits that key and navigates with only the module and entity ID. The backend also deletes every tracked destination outside the top seven after recording a visit. These limitations prevent accurate deep navigation and long-term frequency tracking. Verify the current revision and correct the root causes, not just the displayed labels.

## 3. Exact destination tracking

Store a validated, versioned, structured navigation target for every eligible destination, including:

- Module ID and destination type.
- Stable section, semester, subject, topic, category, folder, note, project or other entity IDs, as applicable.
- Necessary route parameters and view identifiers.
- Human-readable title and parent breadcrumb.
- Visit count, last visited timestamp and ranking information.
- Pin, hide and manual ordering preferences where applicable.

Use stable IDs rather than mutable display names as destination identities. For fixed legacy destinations, use stable canonical identifiers, such as a semester number scoped to its parent section, until migrated to persistent IDs. Normalize route parameters so equivalent destinations do not create duplicate records. Do not include transient search terms, scroll positions, modal states, credentials or arbitrary URLs in the identity. Save optional view restoration preferences separately where appropriate.

Use the existing navigation engine as the single source of truth. Do not create a parallel router or reconstruct destinations by parsing human-readable titles.

## 4. Direct navigation examples

| Frequently visited location | Quick Access label | Exact destination on click |
| --- | --- | --- |
| Study Hub > Semester > Semester 4 | Semester 4 | Semester 4 subject list |
| Semester 4 > DSP | Digital Signal Processing | DSP subject workspace |
| DSP > Textbooks | DSP — Textbooks | DSP textbook file manager |
| DSP > Textbooks > Unit 1 | DSP — Unit 1 | Exact nested folder |
| GATE > Engineering Mathematics > Linear Algebra | Linear Algebra | Exact topic workspace |
| Notes > Electronics > BJT | BJT | Exact note |
| Projects > Violet > Files & Documents | Violet — Files & Documents | Exact project section |
| Revision & Review > Today | Today's Revisions | Today's revision view |
| Planner > Weekly | Weekly Planner | Weekly planner view |
| Money Manager > Transactions | Transactions | Transaction list, only if tracking this module is allowed |

Support additional meaningful destinations across all compatible existing and future modules. Track actual supported routes, not invented screens. Do not track every minor UI action, button click or modal as a separate destination.

## 5. Semester 4 and customizable Study Hub integration

Ensure that the Semester 4 example is genuinely functional. The existing semester overview may show all eight semester cards together rather than exposing a dedicated semester-specific navigation target. If so, add a focused semester subject-list view or equivalent directly addressable filtered view, without removing the existing eight-semester overview.

Give each semester card an explicit way to open its own subject list. Track an intentional entry into that semester view as a visit. Do not count every displayed semester card as a visit. Preserve subject links, unit progress, study history, revision records and files.

Integrate with the customizable Study Hub implementation so newly added sections, renamed GATE or Semester sections, custom subjects, categories and nested folders can all be tracked and reopened. Renaming a destination must update its displayed label without resetting its visit count or breaking its shortcut. If a destination is moved, resolve its current parent path from stable IDs.

## 6. Intelligent frequency ranking

The default mode must automatically rank the actual destinations I use most often. Use local deterministic logic; no AI model, paid API or internet connection is required.

Count meaningful successful navigation events, including deliberate clicks on Quick Access. Do not count component rerenders, polling, background refreshes, automatic redirects, failed navigations, bootstrap, or incidental parent-route transitions. Deduplicate repeated events from the same navigation action. Back/Forward and breadcrumb navigation may count when the user intentionally enters a distinct destination, but must not cause duplicate counts. Do not artificially increase a parent's count whenever its child is opened.

Retain sufficient history for new destinations to compete with old ones. Do not delete a destination merely because it falls outside the visible top seven. Use bounded local history or aggregated time buckets, with documented retention and pruning rules. Support lifetime frequency and a recent-frequency mode (default suggested: rolling 30 days, with recency as a tie-breaker). Allow newly popular destinations to rise naturally. Do not fabricate usage counts or seed fake user activity.

Keep the current Home layout: four visible Quick Access rows, with scrolling to a maximum of seven displayed shortcuts. This is a display limit, not a limit on tracked destinations. Avoid distracting reordering while the user is interacting with the widget.

## 7. Quick Access settings and manual controls

Add a compact settings gear to the existing Quick Access widget and a corresponding Settings > Dashboard > Quick Access section.

Provide these modes:

- **Most Used:** automatic frequency ranking; default.
- **Recently Used:** most recently visited eligible destinations.
- **Pinned Only:** user-selected shortcuts.
- **Hybrid:** pinned destinations first, then most-used destinations in remaining slots.

Provide options to choose recent-frequency window (7, 30, 90 days or all time), track exact pages versus module-level destinations, pause automatic tracking, include/exclude eligible modules, and clear Quick Access history with confirmation. Exact-page tracking must be enabled by default. Resetting usage history must not delete the underlying notes, files, subjects, projects or other records. Allow pins to be preserved when clearing usage history.

Allow a user to pin the current eligible page, unpin, hide from Quick Access, restore hidden entries, reorder pinned items, and open the destination directly. Add a context menu with Open, Pin/Unpin, Hide and Copy Internal Link where supported. Show a compact breadcrumb or tooltip to distinguish similarly named destinations. Respect the current theme and widget dimensions.

## 8. Persistence, migration and recovery

Use the existing SQLite database and versioned migrations. Extend or migrate the existing `quick_access` schema, preserving valid historical counts. Legacy module-only records cannot reveal historical nested destinations: keep them as module shortcuts where valid and begin learning precise destinations from future visits. Do not guess or invent old Semester 4 usage. If a legacy entity target can be resolved unambiguously, migrate it to a structured target.

Store settings and rankings persistently across restarts, Windows upgrades and backup/restore. Ensure the bootstrap endpoint and visit endpoint return the same validated ranking and destination schema. Preserve navigation history, breadcrumbs, Back/Forward/Up, search jumps and unsaved-changes protection. Clicking a shortcut must navigate through the existing guarded navigation mechanism.

If a destination is archived, deleted, inaccessible or invalid, hide it from automatic suggestions or display an explicit unavailable state. Do not silently open the parent module and pretend the exact shortcut succeeded. Offer removal or an explicit nearest-valid-parent fallback. Restore a shortcut when its destination is restored and still eligible.

## 9. Privacy and security

Preserve the existing App Lock and Safe Notes isolation. Never record Safe Notes, vault attachment IDs, sensitive navigation parameters, PINs, tokens, recovery keys or private note contents in Quick Access, analytics, logs or MCP responses. Apply sensitivity filtering on both frontend and backend; do not rely only on a client-provided flag. Clear protected UI state on lock and revalidate permissions before reopening any target. Do not expose usage history to MCP by default. Keep all usage tracking local and opt-out capable.

## 10. Mandatory acceptance tests

Use disposable workspaces and actual supported routes. Verify:

1. Repeatedly open Semester 4 and confirm its own Quick Access entry appears.
2. Click Semester 4 from Home and confirm the exact semester subject list opens, not the generic Semester overview.
3. Open Semester 3 and Semester 4 independently and verify separate counters.
4. Frequently open DSP > Textbooks > Unit 1 and verify exact nested-folder reopening.
5. Track multiple pages within the same module without merging them incorrectly.
6. Verify parent routes do not receive artificial visits from child navigation.
7. Verify rerenders, refreshes and automatic redirects do not inflate counts.
8. Visit more than seven distinct destinations; verify lower-ranked destinations retain history and can later enter the top seven.
9. Rename GATE, a semester, a subject and a folder; verify shortcut labels update and counts remain unchanged.
10. Move a folder and verify its shortcut still opens the correct destination.
11. Create a custom Study Hub section and verify it is tracked and directly reopenable.
12. Verify pinning, hiding, reordering, all four ranking modes and history reset.
13. Restart the app and verify preferences, counts and shortcuts persist.
14. Verify legacy migration preserves valid counts without inventing historical deep visits.
15. Verify deleted/restored destinations and explicit fallback handling.
16. Verify navigation guards protect unsaved edits when a shortcut is clicked.
17. Verify Safe Notes and locked destinations never leak into Quick Access or its stored history.
18. Verify offline operation and backup/restore compatibility.
19. Verify four visible rows and a scrollable maximum of seven without altering the dashboard layout.
20. Run type checking, lint, relevant automated tests and production build; test the packaged Windows application where available.

## 11. Final implementation instructions

Implement the feature directly in the existing application; do not merely describe it or add placeholder controls. Reuse the shared navigation engine and existing database. Coordinate with the customizable Study Hub migration and do not reintroduce hardcoded section restrictions. Preserve Google AI Studio–GitHub synchronization and do not overwrite unrelated Windows packaging changes. Update `AGENTS.md` to require exact-location Quick Access support for future modules and routes.

Report modified files, migration details, ranking rules, test results, and remaining limitations. Do not claim Windows verification unless an actual Windows test was performed.

The essential success criterion is: **When I frequently visit Semester 4 or any specific nested workspace, Quick Access learns that exact location and takes me directly there in one click.**
