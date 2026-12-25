# PROCURATOR — UNIVERSAL FILE MANAGEMENT, DRAG-AND-DROP AND ACTION CONFIRMATION SYSTEM

## 1. Primary objective

Upgrade the existing Procurator application with a comprehensive Windows File Explorer-style file management system and universal action confirmation mechanism.

Implement these features consistently throughout the application.

Inspect existing functionality before making modifications. Reuse and improve existing components, APIs, database structures, Recycle Bin, navigation engine and security mechanisms.

Do not redesign unrelated modules or remove existing functionality.

## 2. Universal cancellation and confirmation system

Whenever I attempt to cancel an operation that could result in data loss, discard unsaved changes or interrupt an important process, ask for my confirmation.

Apply this to:

- Creating and editing notes.
- Creating and editing text boxes.
- Creating and editing projects.
- Creating and editing tasks.
- Editing financial transactions.
- Editing schedules and timetables.
- Editing settings and themes.
- Uploading files.
- Moving or copying files.
- Running study timers.
- Importing and exporting data.
- Restoring backups.
- Closing application windows with unsaved changes.
- Navigating away from unsaved forms.
- Cancelling long-running operations.

### Unsaved changes confirmation

Display:

**You have unsaved changes. What would you like to do?**

Provide three options:

- Save & Continue.
- Discard Changes.
- Continue Editing.

If saving fails, remain on the current page and display the error.

### Operation cancellation confirmation

Display:

**Are you sure you want to cancel this operation?**

Explain what will happen to completed work, pending changes and partially processed files.

Provide:

- Continue Operation.
- Cancel Operation.

Do not display unnecessary confirmation dialogs when no changes have been made or when an action has no meaningful consequences.

## 3. Universal deletion confirmation

Never permanently delete important user data without explicit confirmation.

Before deleting any selected items, display:

- Number of selected items.
- Item names or a scrollable summary.
- Item types.
- Total file size, where applicable.
- Associated folders.
- Linked records and potential consequences.
- Whether the action is reversible.

Provide appropriate options:

- Move to Recycle Bin.
- Permanently Delete, where permitted.
- Cancel.

Permanent deletion must require a separate, stronger confirmation.

Default ordinary deletion to the Recycle Bin.

Preserve existing protections for financial records, shared notes, encrypted Safe Notes and linked entities.

## 4. Multiple-item selection

Implement Windows-style multiple selection throughout applicable modules.

Support:

| Input | Behaviour |
|---|---|
| Left-click | Select one item |
| Ctrl + Click | Select or deselect individual items |
| Shift + Click | Select a continuous range |
| Ctrl + A | Select all eligible items in the current view |
| Escape | Clear selection |
| Click empty space | Clear selection |
| Selection checkbox | Toggle individual selection |
| Header checkbox | Select or deselect all eligible items |

Support selection in both Grid View and List View.

Allow multiple files and folders to be selected simultaneously.

Display a selection summary in the toolbar or status bar.

Example:

**7 items selected — 124.6 MB**

When filtering, searching or changing folders, clearly indicate the selection scope. Never silently include hidden or unrelated records in a destructive action.

## 5. Bulk operations

When multiple items are selected, provide appropriate bulk operations:

- Delete.
- Move to Recycle Bin.
- Restore.
- Cut.
- Copy.
- Paste.
- Move.
- Download.
- Export.
- Archive.
- Add tags.
- Change category.
- Duplicate.
- Clear selection.

Only display operations supported by the selected item types.

Support bulk operations across:

- Files and folders.
- Notes and note folders.
- Tasks.
- Projects.
- Resources.
- Inventory records.
- Study materials.
- Revision records.
- Other compatible application records.

Respect existing module-specific rules.

For example, deleting a project must not automatically delete independent financial transactions or inventory records.

For batch operations, validate all selected items before execution. Use atomic database transactions wherever appropriate and clearly report partial failures involving filesystem operations.

## 6. Multiple-file upload

Allow users to upload multiple files simultaneously.

The file selection dialog must support selecting multiple files using Ctrl and Shift, exactly like Windows File Explorer.

Support common formats including:

- PDF.
- DOC and DOCX.
- PPT and PPTX.
- XLS and XLSX.
- TXT and Markdown.
- Images.
- Audio.
- Video.
- ZIP archives.
- Source code files.
- Other permitted file formats.

Display an upload queue containing:

- File name.
- File size.
- File type.
- Destination folder.
- Individual upload progress.
- Overall upload progress.
- Upload status.
- Cancel and Retry controls.

Allow additional files to be added while an upload queue exists.

Do not silently overwrite existing files.

## 7. Drag-and-drop file upload

Allow files to be dragged directly from Windows File Explorer into Procurator.

Support:

- Single-file upload.
- Multiple-file upload.
- Folder upload where supported.
- Multiple-folder upload where supported.
- Dragging mixed files and folders.
- Dropping files into the currently opened folder.
- Dropping files directly onto another visible folder.
- Dropping files onto folders in the navigation tree.

When dragging external files over the application:

- Highlight valid drop destinations.
- Display a clear upload indicator.
- Show the destination folder.
- Display the number of files being dragged when available.
- Reject invalid destinations gracefully.

Example:

**Drop 12 files here to upload to DSP → Textbooks**

External files must be copied into Procurator's managed storage.

Never delete or modify the original Windows files during upload.

Preserve nested folder structures during directory import wherever the runtime supports it.

If the browser or desktop runtime cannot import folders through drag-and-drop, provide a folder-selection alternative.

## 8. Internal drag-and-drop file movement

Implement native Windows-style movement of files and folders within Procurator.

Allow me to:

- Drag one file into another folder.
- Drag multiple selected files into another folder.
- Drag entire folders into another folder.
- Drag multiple folders simultaneously.
- Drag mixed selections of files and folders.
- Drag items onto folders in the sidebar tree.
- Drag items onto valid breadcrumb destinations.
- Drag items between compatible modules.
- Drag items between separate application panes or windows, if supported.

### Drag-and-drop behaviour

| Action | Result |
|---|---|
| Drag internal files | Move |
| Ctrl + Drag | Copy |
| Shift + Drag | Move |
| External Windows file drop | Import a managed copy |
| Drag over folder | Highlight destination |
| Hover over collapsed folder | Expand folder after a short delay |
| Hover near scroll boundary | Automatically scroll |

Display a drag preview showing the item name or number of selected items.

Examples:

**Move 8 items to Analog Electronics**

**Copy 3 items to GATE → Engineering Mathematics**

Distinguish internal drag operations from external file uploads.

Do not upload duplicate copies when the intended operation is an internal move.

## 9. Safe file and folder movement

Moving an existing file must preserve its identity wherever possible.

Preserve:

- Existing file ID.
- Creation date.
- Metadata.
- Tags.
- Bookmarks.
- Linked notes.
- PDF annotations, if available.
- Project associations.
- Existing internal references.
- Reading progress.
- Relevant permissions.

Do not implement movement by deleting the original database record and creating an unrelated replacement.

Prevent:

- Moving a folder into itself.
- Moving a folder into one of its descendants.
- Circular folder relationships.
- Moving items into deleted or inaccessible folders.
- Unauthorized cross-module movement.
- Movement into incompatible storage types.
- Accidental duplication.
- Broken internal references.
- Orphaned managed files.

For cross-module operations, validate destination compatibility and explain any consequences before moving.

Never allow ordinary drag-and-drop operations to bypass Safe Notes Vault isolation.

## 10. File and folder name conflicts

When a file or folder with the same name already exists in the destination, display a Windows-style conflict resolution dialog.

Provide:

- Replace.
- Skip.
- Keep Both.
- Rename.
- Cancel.

For folders, provide a safe merge option where appropriate.

For multiple conflicts, include:

**Apply this decision to all remaining conflicts.**

Display the source and destination information, including modification date and file size.

When keeping both files, generate safe names such as:

- Signals.pdf
- Signals (1).pdf
- Signals (2).pdf

Never silently overwrite an existing file.

Replacing a file must preserve a recoverable previous version or Recycle Bin entry wherever technically feasible.

## 11. Cut, Copy and Paste

Implement a universal internal file clipboard.

Support:

| Shortcut | Function |
|---|---|
| Ctrl + X | Cut selected items |
| Ctrl + C | Copy selected items |
| Ctrl + V | Paste into the current folder |
| Ctrl + Z | Undo supported operations |
| Ctrl + Y | Redo supported operations |
| Ctrl + A | Select all |
| F2 | Rename |
| Delete | Move to Recycle Bin |
| Shift + Delete | Request permanent deletion |
| Ctrl + Shift + N | Create new folder |
| Escape | Cancel selection or drag operation |

Cut items should appear visually faded until successfully moved or the cut operation is cancelled.

Support clipboard operations across compatible modules and application windows.

Where native desktop integration permits, support pasting files copied from Windows File Explorer.

Do not interfere with normal text editing shortcuts inside Notes, text boxes or form fields.

## 12. Windows-style right-click context menu

Implement context-sensitive menus.

### File context menu

- Open.
- Open With, where supported.
- Preview.
- Cut.
- Copy.
- Paste, where applicable.
- Rename.
- Duplicate.
- Move To.
- Copy To.
- Download.
- Export.
- Add to Favorites.
- Copy Internal Link.
- Properties.
- Move to Recycle Bin.

### Folder context menu

- Open.
- Open in New Tab, where supported.
- Open in New Window, where supported.
- New Folder.
- Upload Files.
- Upload Folder.
- Cut.
- Copy.
- Paste.
- Rename.
- Move To.
- Copy To.
- Properties.
- Move to Recycle Bin.

### Empty-space context menu

- New Folder.
- Upload Files.
- Upload Folder.
- Paste.
- Select All.
- Refresh.
- View.
- Sort By.
- Group By.

### Multiple-selection context menu

- Open selected items, where appropriate.
- Cut.
- Copy.
- Move To.
- Copy To.
- Download.
- Export.
- Archive.
- Move to Recycle Bin.
- Properties.

Disable unsupported operations rather than displaying nonfunctional controls.

## 13. File Explorer toolbar

Create or improve a reusable file management toolbar containing:

- New Folder.
- Upload Files.
- Upload Folder.
- Cut.
- Copy.
- Paste.
- Rename.
- Delete.
- Move To.
- Copy To.
- Sort.
- Filter.
- View.
- Refresh.
- More Options.

The toolbar must dynamically respond to the current selection.

When multiple items are selected, display relevant bulk operation controls.

Preserve Procurator's existing visual design and customizable theme system.

## 14. Move To and Copy To destination selector

In addition to drag-and-drop, provide a destination selection window.

Display the complete hierarchy of compatible modules and folders.

Support:

- Expandable folder trees.
- Search for destination folders.
- Recently used destinations.
- Favorite destinations.
- Create new destination folder.
- Destination breadcrumb.
- Move or Copy confirmation.

Show the selected items and their destination before executing the operation.

## 15. Recycle Bin improvements

Extend the existing central Recycle Bin to fully support batch operations.

Include:

- Multiple-item selection.
- Bulk restoration.
- Bulk permanent deletion.
- Restore to original location.
- Restore to another location.
- Search.
- Filter by module.
- Filter by item type.
- Sort by deletion date.
- Original folder path.
- File size.
- Deletion batch information.
- Empty Recycle Bin.

If the original folder no longer exists, offer to restore the original folder structure or choose another valid destination.

Never silently discard recoverable items.

## 16. Undo and redo

Provide undo support for compatible operations, including:

- File deletion.
- Folder deletion.
- File movement.
- Folder movement.
- Renaming.
- Bulk movement.
- Bulk deletion.
- Copy operations.
- Category changes.
- Archiving.

Display a notification after an operation.

Example:

**12 files moved successfully. [Undo]**

Integrate with the existing persistent change history and deletion batch mechanisms.

Undoing an operation must not overwrite newer changes or delete unrelated records.

If an undo conflict occurs, display the available recovery options.

Clearly distinguish reversible operations from irreversible operations.

## 17. Operation progress and cancellation

Create a unified operation progress interface for:

- Uploads.
- Downloads.
- File copies.
- File moves.
- Folder imports.
- Bulk deletion.
- Exports.
- Backup and restore.

Display:

- Current operation.
- Number of completed items.
- Total number of items.
- Bytes processed, where measurable.
- Percentage completed, where measurable.
- Estimated remaining time, where reliable.
- Pause, Resume or Cancel controls where technically supported.
- Failed items.
- Retry options.

If the user requests cancellation, ask for confirmation when work could be lost or partially completed.

Ensure cancellation does not leave corrupt files, incomplete database records or broken folder structures.

Clean up temporary files and accurately report completed, cancelled and failed items.

## 18. Universal implementation scope

Apply the shared file management functionality wherever files or folders are supported, including:

- Study Hub.
- Semester subjects.
- GATE subjects.
- Notes.
- Projects.
- Tools & Components.
- Other Skills & Books.
- Resources.
- File attachments.
- Recycle Bin.
- Other existing compatible modules.

Use reusable components and shared backend services.

Do not implement a different, inconsistent file management system separately for each module.

## 19. Performance requirements

The system must remain responsive when handling:

- Thousands of files.
- Hundreds of folders.
- Deeply nested folder structures.
- Large PDFs and videos.
- Large multiple-item selections.
- Concurrent upload queues.

Use pagination, list virtualization, streaming file operations, bounded concurrency and efficient database queries wherever appropriate.

Do not load entire large files into RAM unnecessarily.

Optimize for Windows computers with 16 GB RAM and integrated graphics.

## 20. Data integrity and security

Preserve all existing user data.

Maintain:

- Permanent application data directory.
- SQLite database integrity.
- Managed file storage.
- File and folder IDs.
- Existing database relationships.
- Recycle Bin history.
- Encrypted Safe Notes.
- Application PIN protection.
- MCP permission restrictions.
- Backup compatibility.
- Future application update compatibility.

Validate file paths and prevent directory traversal, unauthorized filesystem access, symlink escapes and invalid file names.

Use safe filesystem operations, database transactions, operation journals and recovery mechanisms where appropriate.

Never expose the user's entire Windows filesystem to external AI clients.

## 21. Mandatory testing

Test all of the following:

1. Single-item selection.
2. Multiple-item selection.
3. Ctrl and Shift selection.
4. Select All.
5. Bulk deletion.
6. Bulk restoration.
7. Multiple-file upload.
8. External drag-and-drop upload.
9. Folder upload.
10. Internal drag-and-drop movement.
11. Multiple-file movement.
12. Nested folder movement.
13. Copying files using Ctrl + Drag.
14. Cut, Copy and Paste.
15. Cross-module movement.
16. File name conflict resolution.
17. Folder name conflict resolution.
18. Undo and redo.
19. Cancellation confirmation.
20. Unsaved changes protection.
21. Interrupted upload recovery.
22. Interrupted file movement recovery.
23. Application crash recovery.
24. Data persistence after restart.
25. Data preservation after application updates.
26. Large file handling.
27. Safe Notes isolation.
28. Keyboard shortcut conflicts.
29. Windows installer compatibility.
30. Portable EXE compatibility.

Use disposable test workspaces rather than my actual personal data.

## 22. Final implementation instructions

Implement all requirements directly in the existing Procurator application.

Do not merely provide a development plan.

Do not create placeholder buttons or simulated functionality.

Do not rebuild the application from scratch.

Do not unnecessarily modify the existing dashboard layout, themes, logo, module structure or unrelated features.

Audit existing implementations and fix incomplete or inconsistent behaviour before introducing new systems.

Run TypeScript checks, linting, automated tests and production builds.

Update AGENTS.md with permanent rules requiring future development to preserve universal file management, safe cancellation, deletion confirmations and data integrity.

Provide a final implementation report containing:

- Existing features audited.
- New features implemented.
- Existing features corrected.
- Files modified.
- Database migrations introduced.
- Automated test results.
- Manual test results.
- Performance observations.
- Known limitations.
- Windows-specific functionality requiring further verification.

Do not claim that a feature is complete unless its actual functionality has been implemented and appropriately tested.
