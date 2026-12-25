# PROCURATOR — Customizable Study Hub and Windows-Style File Explorer

## 1. Objective and development workflow

Implement the following changes in the existing Procurator project in Google AI Studio, which is linked to my GitHub repository `thinesh-1115C/Overall-dashboard-for-college-students-`. Do not create a second application or rebuild existing modules from scratch. Inspect the latest project state, including any changes not yet synchronized to GitHub, before editing. Preserve all existing user data, features, themes, navigation, security and Windows packaging.

This request specifically supersedes earlier rules that required exactly three Study Hub cards, exactly eight semester groups, exactly ten GATE subject shells, or fixed file-category names. These are useful initial defaults, not permanent restrictions. Do not change unrelated dashboard or module layout rules.

The current repository has historically implemented `StudyHubModule.tsx` with fixed `root`, `semester`, `gate`, `others` section values and fixed `SEMESTER_CATEGORIES`, `GATE_CATEGORIES`, and `COURSE_CATEGORIES` arrays. Inspect the actual current code before changing these. Reuse the existing `ManagedFileManager`, academic and learning services, navigation engine, category management, Recycle Bin, and integration services wherever appropriate. Do not implement a second disconnected file manager.

## 2. Fully customizable Study Hub home page

Retain the current appearance of the three existing cards: Semester, GATE and Others. Add a clearly visible `+ Add Section` button in the Study Hub header and optionally an unobtrusive Add Section card after the last existing card. Keep the original three cards in one row on a sufficiently wide display; additional cards wrap into subsequent rows of the same size. Use a responsive grid on smaller screens.

Each section card must support a small three-dot menu and right-click context menu with:

- Open.
- Rename.
- Edit description.
- Change icon and optional theme-compatible accent color.
- Reorder / Move Left / Move Right (and drag to reorder where practical).
- Archive / Unarchive.
- Move to Recycle Bin, subject to dependency checks and confirmation.
- Properties (show actual child counts and storage information when available).

The add-section dialog must require only a name. Offer optional description, icon, color and structure template. Templates: blank/custom hierarchy, semester-style (groups, subjects and units), exam-style (subjects and topics), learning-style (courses, skills and books), or simple file collection. The blank template must not generate fake study data. Templates establish an initial structure, not an immutable constraint. Allow sections to be created with no files or children.

Examples of additional sections: TNPSC, UPSC, NPTEL, VLSI, Embedded Systems, Research, Certifications, Japanese, Personal Learning, Competitive Exams. These are examples only; do not automatically create them in my workspace.

### Rename semantics — essential

I must be able to rename GATE to `Competitive Exams`, `Other`, or any valid name; Semester to `College Studies`; and Others to `Independent Learning`. Renaming a card changes its visible label everywhere, including breadcrumbs, navigation, search, file destinations, and applicable selectors. It must not change its stable identity, underlying academic scope, existing content, or behavior. Renaming GATE to Other does not convert it into the existing Others learning section or merge their records. If an exact sibling name already exists, ask for a distinct name; do not silently merge. Support deliberate merging only if separately implemented with a safe preview and confirmation; it is not required for this task.

Keep all current records under their original sections after migration. Do not re-seed renamed, archived or deleted defaults on restart. Provide an optional explicit Restore Defaults action that previews missing defaults and never overwrites existing user customizations.

## 3. Customizable hierarchy at every relevant level

Remove unnecessary fixed limits on section and child names, counts and material categories. Preserve the current useful structures, while allowing me to extend them.

| Level | Existing examples | Required customization |
|---|---|---|
| Study Hub sections | Semester, GATE, Others | Add, rename, reorder, archive, safely delete |
| Academic groups | Semester 1–8 | Add extra groups, rename, reorder, archive |
| Subjects | DSP, Control Systems, Engineering Mathematics | Add, rename, edit code, reorder, move where compatible |
| Units/topics | Unit I, Linear Algebra | Add, rename, reorder, edit, add subtopics where supported |
| Learning groups/items | Courses, Skills, Books | Add and rename groups, create and edit compatible learning items |
| Material categories | Notes, Textbooks, PYQs, Formulae | Add, rename, reorder, move where compatible, archive |
| Folders and subfolders | User-created folders | Add, rename, move, copy, delete, nest |
| Files | PDF, images, documents | Upload, rename, move, copy, delete, preview |

Provide a consistent `+ Add` control at each applicable level. Use contextual labels such as Add Subject, Add Unit, Add Topic, Add Category, New Folder and Add Files. Provide a three-dot menu or right-click menu on each manageable item. Do not make the user navigate to Settings for routine additions or renames.

Allow new custom sections to contain user-defined groups, subjects/topics and material categories. A simple file-only section may instead open directly into a file explorer. Preserve the distinct behavior of academic subjects, manual unit progress and shared learning items. Do not force every section to use the same rigid structure or convert every existing item into a generic folder.

Example structure (illustrative only):

```text
Study Hub
├── College Studies [renamed Semester]
│   ├── Semester 4
│   │   └── Digital Signal Processing
│   │       ├── Unit I — Discrete-Time Signals
│   │       ├── Notes
│   │       ├── Textbooks
│   │       ├── PYQs
│   │       └── Lab Manuals [new category]
│   └── Internship Preparation [new group]
├── Competitive Exams [renamed GATE]
│   └── Engineering Mathematics
│       └── Linear Algebra
│           ├── Notes
│           ├── Practice Problems [renamed Question Bank]
│           └── Formulae
├── Others
├── NPTEL [new section]
│   └── Analog Electronics
│       ├── Lecture Slides
│       └── Assignments
└── VLSI [new section]
    ├── Digital Design
    └── CMOS Design
```

The example does not mandate moving existing unit-level files or changing the current Semester subject-level material layout. Preserve existing paths and provide additional unit-level or topic-level storage only when requested or created by the user.

### Material category editing

Existing Notes, Textbooks, PYQs, Question Bank, GATE Books, Formulae, My Notes and Course Materials must become editable material categories, backed by stable IDs. Add a `+ Category` control next to the existing category tabs or cards. Renaming `GATE Books` to `Reference Books` or `PYQs` to `Previous Year Questions` must retain all files, folders and associations. Adding a category to one subject or topic should affect only that workspace by default; optionally offer Apply to all subjects in this section after preview. Never unexpectedly modify all subjects. Keep existing defaults for new subjects based on their selected template, and allow customization of future defaults separately.

Material categories are file collections; do not introduce a duplicate Notes editor. Preserve existing links to General Notes and learning items. Existing learning types such as book/course/skill must retain their semantic type even if their visible group label changes.

## 4. Make adding files as easy as Windows File Explorer

When opening any material category or folder, show a clean explorer workspace using the existing theme. Place a compact command bar above the file list and show a breadcrumb path and optional collapsible folder tree. Keep the file list prominent; avoid a permanent large upload panel or multiple nested upload dialogs.

Suggested layout:

```text
Study Hub > Competitive Exams > Mathematics > Linear Algebra > Notes
[Back] [Forward] [Up] [New Folder] [+ Add Files] [Cut] [Copy] [Paste]
[Rename] [Delete] [Move To] [Sort] [View]                 [Search...]
------------------------------------------------------------------
Folder tree                 Name              Size      Modified
  Notes                     Lecture 01.pdf    2.4 MB    ...
  Textbooks                 Examples.pdf      1.1 MB    ...
  PYQs                      Practice/         Folder    ...
------------------------------------------------------------------
3 items | 0 selected
```

### One-click upload

- Clicking `+ Add Files` immediately opens the native multi-file picker (or the browser's file picker in AI Studio preview), without a second Upload button or a mandatory metadata form.
- Support Ctrl/Shift selection in the picker. Once files are selected, start importing them into the current destination immediately. Do not require the user to enter each filename or category again.
- Provide an adjacent dropdown or menu for Add Folder, Paste Files, and other supported import methods. Folder import preserves relative directory structure when supported.
- Allow PDFs, images, office documents, Markdown, source code, archives, audio/video and other permitted files without unnecessarily restrictive type filters. Treat imported files as data; do not execute them automatically.
- Show a compact nonblocking upload queue with actual progress where available, retry, cancellation, individual results and destination. Allow further uploads while the queue is open. If progress cannot be measured, show an indeterminate indicator, not fake percentages.
- Show an unobtrusive empty-state message: `Drag files here or click Add Files`. It must not obscure the file list once files exist.
- Import managed copies; do not move or delete original Windows files. The user must be able to access imported files after the original is moved or removed.

### External drag-and-drop

Accept one or multiple files dragged from Windows File Explorer onto the file list, current folder, visible folder rows, or folder tree. Highlight the actual target and show a message such as `Drop to add files to Textbooks`. Support folder drops and mixed file/folder drops where the runtime permits; provide a folder picker fallback. Prevent the browser from navigating away when a file is dropped. Do not import the same drop twice.

### Internal drag-and-drop

Drag a selected file or folder onto another compatible folder to move it. Ctrl+Drag copies; Shift+Drag moves. Support mixed multi-selection, drag onto breadcrumb ancestors and folder tree targets, auto-scroll, and delayed expansion of collapsed folders. Display a move/copy preview. Preserve IDs and references on moves. Copies receive new IDs and valid managed file references; never duplicate bytes or metadata accidentally. Reject self-moves, descendant cycles, invalid destinations, and unauthorized cross-module moves. For moves that would change academic ownership or affect linked records, show the consequences and obtain confirmation. Do not silently merge or convert incompatible academic entities.

## 5. Windows Explorer interaction rules

Reuse and extend the existing file manager's selection and navigation functionality rather than implementing it again.

- Single click selects; double click opens a file preview or enters a folder. Enter opens the selected item. Ctrl+Click toggles individual items; Shift+Click selects a range in the displayed sort order; Ctrl+A selects eligible items in the current view. Escape clears selection or cancels an uncommitted drag. Optional checkboxes support accessible multi-selection.
- Show selected item count and total known size. Clear or explicitly display selection scope when navigating or filtering. Never include hidden selections in a destructive operation without clear disclosure.
- Support list/details and grid views, sortable Name/Type/Size/Modified columns, folder-first sorting, search within current folder and optional recursive search. Preserve view preferences.
- Support Ctrl+X, Ctrl+C, Ctrl+V, Ctrl+Z, F2, Delete, Shift+Delete, Ctrl+Shift+N, Alt+Left/Right/Up and standard mouse back/forward where already supported. Do not intercept text editing shortcuts in inputs or Notes.
- Right-click files/folders to access Open, Preview, Rename, Cut, Copy, Paste, Move To, Copy To, Properties, Download/Export and Move to Recycle Bin as applicable. Right-click empty space to create folders, add files, paste, refresh, sort and change view.
- Provide bulk move, copy, upload, delete and restore. `Move To` and `Copy To` must show a searchable tree of compatible destinations. Permit moving files between categories or subjects when compatible and explicitly requested.
- Support Windows clipboard file paste where the actual desktop runtime exposes a safe native API. Otherwise provide internal clipboard paste and native picker/drop alternatives. Do not claim native clipboard support based only on a browser simulation.
- For duplicate names, offer Keep Both, Rename, Skip, Replace and Cancel. Never silently overwrite. Replacement should retain a recoverable previous version where supported. Folder merges require a preview and safe conflict handling.
- Use Recycle Bin for ordinary deletion, with confirmation showing selected names/count and affected contents. Permanent deletion requires stronger confirmation. Support undo and conflict-aware restore. Confirm consequential cancellation and unsaved edits; do not interrupt every harmless navigation or routine file upload with redundant dialogs.

## 6. Persistence, migration and integration

Use the existing SQLite persistence architecture. Design stable section/group/material-category identifiers, editable display labels, parent relationships, sort order, optional icons/descriptions, and lifecycle state. Choose the smallest compatible schema extension after auditing existing tables and constraints. Avoid storing authoritative user configuration only in React state or localStorage. Use validated APIs and parameterized SQL.

Important implementation requirements:

1. Audit the existing academic subject scope constraints, managed folder/file owner types and category fields, learning item types, route parameters, navigation history, search, analytics, revision, study log, entity links, backup/restore and MCP schemas before changing them.
2. Introduce a versioned, transactional and idempotent migration. Seed the three default section identities exactly once for existing workspaces. Map legacy semester/gate/others scopes and existing material category names to stable identifiers without duplicating subjects, topics, files or learning records.
3. Preserve original subject/unit/learning/file/folder IDs and existing physical managed file locations wherever possible. Rename is a metadata change, not a filesystem relocation. Do not use mutable display names as foreign keys or storage paths. Do not drop or recreate existing tables destructively without a verified migration and recovery path.
4. Keep legacy route parameters and internal links resolvable; update navigation and breadcrumbs to resolve current display labels from IDs. Back/Forward/Up, search results, bookmarks and deleted-item fallback must work with custom sections. Do not hardcode GATE or Semester display labels in navigation after customization.
5. Extend study timers, Study Log, Revision & Review, Planner, analytics and applicable subject selectors to resolve compatible custom academic entities. Preserve historical records and manual progress values. File-only sections must not create fictitious study subjects or progress.
6. Preserve shared Others/Other Skills/Personal Learning records; do not create duplicate copies when moving or renaming their presentation groups. Preserve existing category manager semantics for finance, projects and other unrelated modules.
7. Update full backup/restore coverage to include new metadata, ordering, archived/deleted items and all managed files. If the existing backup implementation is incomplete, report and address the required dependency; do not claim a metadata-only export is a complete recovery backup. Test migration on a disposable copy with real-shaped test fixtures, never on my actual personal database.
8. Keep application PIN, Safe Notes isolation, file path confinement, authorization, MCP per-client permissions and approvals. New endpoints must enforce the same security policies. Do not expose new write capabilities through MCP automatically or broaden existing grants.
9. Update AGENTS.md and any implementation/specification documents that enforce exactly three cards or fixed categories. Replace those rules with customizable, persistent structures and preserve all unrelated invariants.

## 7. Deletion, recovery and data safety

Before archiving or deleting a populated section, group, subject, topic, material category or folder, show a dependency summary (children, files, linked study records and relevant references). Offer archive, move eligible children to a compatible destination, or move the hierarchy to Recycle Bin where supported. Do not silently cascade permanent deletion into study history, financial records, shared notes or unrelated modules. Prevent deleting a required internal identity if doing so would break existing data; explain the limitation and offer hiding/archiving instead. Renaming and reordering must not alter data ownership or file contents.

For uploads and moves, validate filenames, relative paths, size limits and permissions; prevent traversal, symlink escapes and folder cycles. Use bounded concurrency, streaming where available, temporary files, operation journals and transactional metadata changes. Recover safely from interruptions. Report partial failures accurately and clean up temporary/orphaned files without deleting valid data. Preserve the permanent data directory and Windows upgrade compatibility.

## 8. Acceptance tests

Implement and actually run relevant automated tests. Use disposable workspaces and compare before/after record counts, IDs, links and file hashes where appropriate.

- Existing three cards and all old content survive migration and restart.
- Add a fourth and fifth section; grid wraps correctly; names and ordering persist.
- Rename GATE to Competitive Exams and then Other (when no sibling has that exact name); its subjects, files, revision links and study history remain intact.
- Rename Semester, a semester group, a subject, a topic, and a material category; verify updated breadcrumbs and search results without changing IDs or file bytes.
- Add a custom group, subject, topic, material category and nested folders; navigate back/forward/up and reopen after restart.
- Add a new category to one subject; other subjects are unchanged unless explicitly selected.
- Existing Others learning items remain shared with Other Skills and Personal Learning.
- One click opens multi-file picker; selecting several files imports directly into the active folder. Verify duplicate name handling and original Windows files are unchanged.
- Drag external files onto current folder and onto a different visible folder. Verify correct destinations and no duplicate imports.
- Import nested folders where supported; verify hierarchy and safe fallback.
- Select multiple files, drag to move, Ctrl+Drag to copy, cut/paste, rename, bulk delete, undo and restore. Verify stable IDs on move and correct new IDs on copy.
- Reject moving a folder into its descendant; reject invalid or incompatible destinations and unauthorized operations.
- Confirm cancellation and unsaved changes only when consequential. Verify interrupted imports and failed moves leave consistent data.
- Verify archive, restore, name conflict, populated deletion protection and no resurrection of renamed defaults.
- Verify complete backup/restore and upgrade migration preserve new sections and existing attachments.
- Verify locked application and Safe Notes isolation, MCP permission boundaries, and path validation.
- Verify large file lists remain responsive and accessibility/keyboard controls work.
- Run TypeScript checks, lint, existing tests, new tests and production build. Verify native Windows picker, Explorer drag-and-drop, clipboard support and packaged installer on Windows when the environment permits.

## 9. Completion and GitHub synchronization

Implement the feature, not just a proposal or mockup. Do not introduce placeholder buttons or fake progress. Preserve existing appearance and functionality outside Study Hub except for necessary shared file-manager and integration fixes.

Work within the Google AI Studio project and its linked GitHub workflow. Do not overwrite unrelated `.github/workflows/build-windows.yml`, packaging, update, splash-screen or security changes. If a synchronization conflict exists, inspect and reconcile it instead of replacing the entire file blindly. Keep user data and secrets out of GitHub.

Report modified files, schema migration, compatibility strategy, tests actually run, failures, remaining limitations and any Windows-only verification still required. Do not claim to have installed or tested a Windows EXE if only a browser/Linux build was available. The final result must allow me to create and rename Study Hub sections and subcategories freely, and manage files with the same ease as Windows File Explorer.
