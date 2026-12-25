# PROCURATOR — Windows-style Navigation, File Deletion and Recovery

## 1. Role and objective

Act as a senior Electron, React, TypeScript, SQLite and desktop UX engineer. Modify my existing Procurator application to provide navigation and file-management behaviour similar to Windows File Explorer. I want to go back to a previous section, forward again, move up to a parent folder, and delete files or other supported records conveniently throughout the application.

This is an implementation task, not a request for a design mockup. Inspect the actual repository, find the existing router, file managers, repositories, Notes editor, trash service, security guards and theme system. Extend them rather than assuming particular filenames exist. Do not rebuild the application or introduce competing navigation or deletion systems. Preserve existing records, working functionality, themes and the latest Home dashboard layout. Use the current project architecture; the primary target is the Windows desktop edition. If working on the hosted web edition, implement equivalent application-level behaviour using its own router, server authorization and storage, without claiming native Windows integration.

## 2. Global navigation toolbar

Add a compact shared navigation toolbar below the existing top navigation, visible on all appropriate module pages, including nested pages and file managers. On Home it may be integrated with the existing header to avoid taking unnecessary vertical space. Do not add a permanent application-wide left sidebar or alter the existing nine-widget/eight-shortcut arrangement.

Suggested arrangement:

```text
[Back] [Forward] [Up]  Home > Study Hub > Semester 4 > DSP > Notes     [Search]
```

Use consistent outline icons: left arrow, right arrow and up arrow. Provide tooltips, accessible names, keyboard focus, hover states and disabled states. Keep controls compact, approximately 28–36 CSS pixels high, subject to existing density settings. Use existing theme tokens; do not hardcode colours.

### Back / Return

Return to the actual previous application location, not always to Home and not merely to the parent folder. Remember the originating module, nested folder, subject, tab, selected item, filters, sorting and scroll position where practical. Save the current note or other autosavable edits before navigating, and protect unsaved forms with Save / Discard / Cancel when appropriate. A return action must not delete or modify data.

Example: Home > Study Hub > Semester 4 > DSP > Notes > Unit I > PDF preview. Back closes the preview and restores Unit I; successive Back actions return through the visited locations. If a project was opened from Universal Search, Back returns to the search context rather than blindly opening the Projects root.

### Forward

Return to the next location in navigation history after going Back. Navigating to a different destination after Back clears the obsolete forward branch. Repeated Back and Forward actions must not create duplicate history entries or infinite loops.

### Up / Parent

Go to the structural parent of the current location, regardless of browsing history. For example, Up from Unit I takes the user to Notes, then DSP, then Semester 4. For a child note opened through a parent text box, show a clear parent-note return action. If multiple references exist, use the relevant originating parent or display an explicit parent choice. At a root with no parent, disable Up. If a parent was deleted or access is restricted, navigate to the nearest valid permitted location and explain briefly.

### Breadcrumbs

Show the current hierarchy using clickable breadcrumb segments. Clicking a segment opens that ancestor directly. Truncate or collapse long paths gracefully. Use stable record IDs rather than titles as route identities, so renaming a folder does not break history. Never expose Safe Notes titles or confidential paths while locked. Keep navigation history separate from editing undo/redo history.

### Navigation implementation

Reuse the existing router/history if supported. If necessary, add a typed location/state model with history index, parent relationships and bounded history. Avoid conflicting browser history handlers. Support mouse Back/Forward buttons where the runtime supports them. Validate routes before restoring them and handle deleted, moved or inaccessible destinations gracefully. Start on Home if no valid saved route exists. Persist navigation preferences if useful; do not persist sensitive Safe Notes paths in ordinary history. On app lock, prevent Back/Forward from bypassing authentication.

## 3. Windows-style file manager toolbar

For Study Hub, Projects files, Resources attachments, Notes library and other real file-management surfaces, add a consistent compact command bar:

```text
[New Folder] [Upload] [Cut] [Copy] [Paste] [Rename] [Delete] [More ...]
```

Show only actions supported by the current context; disable actions requiring a selection if none exists. Upload opens the existing temporary upload dialog; do not introduce permanent drag-and-drop zones. Keep the existing grid/list views. Display the selected count and useful file metadata (name, type, size, modified date, where available). Do not implement duplicate commands that perform different hidden operations.

### File selection and context menu

Single-click selects; double-click opens. Ctrl-click toggles individual selection. Shift-click selects a contiguous range in the current visible ordering. Ctrl+A selects the current file list, not unrelated records. Clicking an empty area clears selection. Right-click a file or folder to open a context menu with Open, Preview (if supported), Cut, Copy, Paste (where relevant), Rename, Move to, Delete, Properties and other existing applicable commands. Right-clicking an unselected item selects that item first; right-clicking an already selected item preserves the multiselection. Keep equivalent accessible toolbar actions. On touch/web, provide an explicit More menu rather than depending on right-click.

## 4. Delete files and folders

The normal Delete command must perform recoverable deletion into Procurator's own centralized Recycle Bin. It must not permanently delete a file by default. Support single and multiple selected items. Provide the command through the toolbar, right-click context menu, item actions and Delete key when the file list has focus.

For a routine single deletion, move the item to the bin and show a concise notification with Undo. For folders containing items, bulk deletion, shared dependencies and protected data, show a confirmation that names the items or gives their count and explains the impact. Confirming a folder deletion must include its descendants or preserve the subtree as a recoverable unit. Cancel leaves everything unchanged. If an operation fails, report the error and retain the affected items; never claim success prematurely.

Immediately update the current view, file count and relevant search results after a successful deletion. Hide deleted items from active lists, Quick Access and analytics where appropriate. Preserve historical records that must remain for accounting or study history; do not silently erase linked transactions, completed study sessions or other independent records.

### Imported file ownership and references

Distinguish application-managed attachments from links to external files. Deleting an attachment from Procurator must not delete the user's original file in Downloads, Documents, Google Drive or elsewhere. Deleting a shortcut or resource link removes only its application record. If multiple notes or projects reference the same managed file, remove only the chosen reference by default; do not delete the underlying bytes while another active or recoverable reference requires them. Clearly distinguish Remove from this section from Delete everywhere if both are supported. A true external filesystem delete is outside this task and must not be silently implemented.

## 5. Recycle Bin

Extend the existing central Recycle Bin rather than create another one. Make it accessible through Settings > Data Management, Universal Search and relevant file managers or Notes library. Display deleted file names, types, original locations, deletion dates and size where known. Provide filters by source module and item type, search, sort, multi-selection and actions: Restore, Restore to another location, Permanently delete, Empty Recycle Bin.

Store deletion metadata including stable ID, kind, original parent, original path or safe location reference, deletion timestamp, deletion batch ID, original references and recoverable content/blob reference. Use the existing soft-delete schema where available. Perform linked database changes atomically. Do not physically remove managed content until permanent deletion is authorized and reference checks pass. Maintain consistent blob/database recovery if an interrupted filesystem operation occurs.

### Restore

Restore the original record and its valid relationships, retaining its identity, metadata, content, formatting and relevant progress. Prefer restoring to the original location. If the original parent is deleted, offer to restore the parent hierarchy or choose an available destination. If a file with the same name exists, offer Keep both (safe unique name), choose another name/location, or Cancel. Never overwrite an active item automatically. For bulk restore, report successes and failures accurately. Restore a deleted folder with its original recoverable descendants, without reviving records deleted separately before that folder operation unless explicitly selected.

### Permanent deletion

Permanent deletion must require an explicit confirmation that identifies the irreversible operation. Support Shift+Delete in focused file-management views as a shortcut to this confirmation, not a bypass. Empty Recycle Bin must likewise require confirmation. Do not purge content referenced elsewhere. Apply existing retention settings; if none exist, propose a configurable retention period with automatic purging disabled by default to avoid unexpected data loss. Explain that permanent deletion removes application-managed recoverability, but cannot guarantee forensic erasure from SSDs, backups or cloud snapshots. Do not delete backup archives implicitly.

## 6. Undo and editing protection

Provide a short-lived Undo action after ordinary recoverable deletion (suggested 10 seconds). It should restore the exact deletion batch, not an unrelated item. Reuse the existing global operation history if implemented. Ensure undo/redo handles conflicts safely and does not affect another user's or workspace's data. If the toast expires, the item remains recoverable in the Recycle Bin.

Keep text editing undo separate. While typing in a note, text box, input or editable field, Delete and Backspace must retain their ordinary text-editing behaviour. Ctrl+Z must undo text edits in the editor when it has focus. If a canvas object is selected and text editing is inactive, Delete may remove that object through editor undo history; it must not delete the entire note. A note or file is deleted only through the corresponding explicitly selected record or command.

## 7. Apply consistent behaviour across modules

- Study Hub: Semester, GATE, Others; subject folders, Notes, Textbooks, PYQs, Question Bank and other existing file categories.
- Notes: folder hierarchy, normal notes, child notes, attachments and the editor's return-to-parent navigation. Removing a text box or reference must not destroy shared child content still referenced elsewhere. Protect unsaved changes.
- Projects: return from project detail to the prior filtered list; delete managed attachments; distinguish project archive/drop status from deletion. Confirm project deletion and preserve independent linked expenses and inventory.
- Planner, Tasks, Calendar, Reminders, Habits, Study Log, Revision, Other Skills, Future Plans and Resources: provide Back/Forward and contextual recoverable deletion of supported records. Do not add a destructive global Delete button for arbitrary pages.
- Expenses: use existing financial correction, deletion and reconciliation rules; do not cascade into unrelated accounts or records. Preserve audit/history integrity.
- Settings: return to the previous settings section and preserve explicitly applied changes; protect uncommitted changes. Do not let ordinary Delete shortcuts remove settings or reset the database.

## 8. PIN and Safe Notes security

Integrate with the application-wide PIN and Safe Notes design if present. Enforce access in the trusted process/server, not merely by hiding buttons. Ordinary search, clipboard, navigation history, Recycle Bin, previews, logs and notifications must not reveal protected note titles, content or paths. Safe Notes deletions go to an encrypted protected trash accessible only after vault authentication. Retain encrypted content and attachments for recoverable deletion. Require appropriate fresh verification for permanent deletion or export of protected data. On lock, remove protected content from visible views and clear transient sensitive navigation state. If the PIN/vault is not implemented yet, document the dependency and do not create fake security controls or plaintext protected records.

## 9. Keyboard shortcuts

Use familiar Windows-style shortcuts where available, preserving existing custom bindings:

| Shortcut | Behaviour |
|---|---|
| Alt + Left | Back |
| Alt + Right | Forward |
| Alt + Up | Parent location |
| Delete | Move selected file/record to Recycle Bin in a file list |
| Shift + Delete | Permanent deletion confirmation in a supported list |
| F2 | Rename selected item |
| Ctrl + A | Select all in focused list or editor, as appropriate |
| Ctrl + X / C / V | Cut / Copy / Paste in focused context |
| Ctrl + Z | Contextual undo |
| Escape | Deselect or close active menu/dialog |

Do not override typing shortcuts or browser/OS controls unnecessarily. Do not assign Backspace to global Back. Register and clean up listeners appropriately. Make commands keyboard-accessible and provide clear focus indications.

## 10. Persistence, appearance and safety

Use existing repositories, IPC/preload contracts, routing and migrations. Validate IDs, permissions, destination folders and file paths. Restrict filesystem operations to managed storage; reject traversal, unsafe symlinks/reparse points and arbitrary renderer paths. Use safe staging and recovery for filesystem/database operations that cannot be made atomic together. Do not enable unrestricted Node integration or weaken Electron security. On web, enforce ownership on every relevant API and storage operation. Handle errors and concurrent updates safely; avoid stale writes resurrecting deleted records. Back up existing data before incompatible migrations. Integrate with all six themes, eight accents, adaptive colours and module/widget overrides. Keep responsive sizing and all latest Home layout constraints intact.

## 11. Required acceptance tests

Use a disposable database/workspace and temporary files; never run destructive tests against real user data. Run the actual app, type checking, linting, tests and production build. Verify at least:

1. Back through multiple nested pages, Forward again, then branch to a different page and confirm obsolete Forward is disabled.
2. Up follows structural parent even if history arrived from Search; breadcrumb links work.
3. Back restores list filter, selected item and scroll where supported; unsaved edits are saved or protected.
4. Renaming/moving/deleting a visited folder does not break history or cause an infinite loop.
5. Delete one file through toolbar, right-click and keyboard; confirm it is hidden and recoverable.
6. Select several files using Ctrl/Shift, delete and Undo; all intended records return.
7. Delete a non-empty folder and restore its subtree; unrelated previously deleted records stay deleted.
8. Restart application and restore deleted items, including attachments with intact content.
9. Restore with missing parent or duplicate name; verify no silent overwrite.
10. Cancel a permanent deletion; then confirm it in a disposable fixture and verify correct result.
11. Remove one reference to a shared attachment; another active reference and the original external file remain intact.
12. Verify failures and interrupted operations do not lose data or report false success.
13. Press Delete/Backspace in normal text and inside a note box; verify only the intended text or selected object changes.
14. If Safe Notes exists, verify locked vault cannot be accessed by history, search, direct routes or normal trash; protected restore and deletion require authentication.
15. Verify theme switching, compact toolbar, keyboard access, resizing and both 1366x768 and 1920x1080 desktop client-area scenarios where possible.

## 12. Final execution instruction

Begin with an audit of the existing navigation and deletion infrastructure. Implement shared controls, integrate them into each existing relevant route, implement recoverable file deletion and restoration, then verify all workflows. Do not stop at creating buttons or a database schema. Every visible command must actually work or be clearly unavailable. Continue without unnecessary approval gates, but do not delete real user records as part of implementation. Update implementation status and changelog with files modified, migrations, actual test results, manual verification performed, remaining limitations and any unsupported features. If an execution limit prevents full completion, leave a runnable version and document the precise remaining tasks. Do not claim completion for untested or missing functionality.
