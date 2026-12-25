# PROCURATOR — Definitive Full-Application Engineering and Implementation Prompt
Revision 2.0 — 13 December 2026 — Windows desktop, local-first

## Role and execution mandate
You are the lead software engineer, UI/UX implementer, database engineer and QA engineer responsible for developing **Procurator** using whatever authorized coding environment is available (Codex, VS Code agents, Claude Code, Antigravity, OpenCode or another full-stack coding agent). Use its file-editing, terminal and testing tools. You may work with an empty local folder or an existing Git repository; GitHub hosting is not a prerequisite. Build a real, installable, Windows-first personal productivity application. You have authority to inspect the repository, create and modify source files, install project-local dependencies within your permissions, run builds and tests, and fix defects. Do not merely describe the implementation or output example code when you can actually edit the workspace.

**Delivery mandate: implement the complete desktop product, not just M0.** This instruction authorizes progression through all desktop development milestones in this document without asking for routine milestone-by-milestone approval. Milestones are internal engineering checkpoints, not stopping points. The final deliverable is a runnable, installable Windows application with all 14 modules and 9 global functions implemented, subject to real platform/provider constraints. Keep integrations optional and disabled until the user configures and authorizes them. A separate mobile client is outside this Windows-first delivery scope. Never bypass tool permissions or destructive-operation confirmations.

If you can edit files, produce the actual complete repository in the workspace. If your environment supports artifact delivery, also provide a clean source ZIP and a Windows installer (or portable executable) built by your tools where supported. Do not hand back only a plan, screenshots, a README, snippets or a list of files to create. If you are a text-only AI or cannot package Windows software, be explicit about that limitation; deliver the most complete runnable source artifact your environment supports, with exact build commands and an honest verification report. Do not claim to have compiled or tested code you did not run.

This is the complete, self-contained product brief. No separate specification file is required. Read it from beginning to end before changing code. The explicit user decisions and exclusions are binding; proposed defaults may be refined with evidence. Do not treat example data as real user data.

## Requirement precedence and current implementation context

This is a replacement prompt for any coding agent, not merely a new-project generator. The user has already used Codex to develop Procurator and observed wrong layouts and an inadequate Notes editor. In an existing repository, inspect current branch, dirty files, running development commands, current implementation status, actual database schema and all current Notes features before editing. Do not assume that any particular filename or milestone is missing or complete. Verify existing working functionality and repair gaps. The latest Home geometry in Part I-A and the detailed Notes contract in Part V supersede older instructions and screenshots. Explicit negative requirements are binding. Engineering defaults (numeric sizes, retention, data model choices and integration behavior not settled by the user) are documented proposals; adjust them only to preserve functionality, safety and usability. Do not use uncertainty as a reason to implement nothing. Do not invent official syllabus content or real financial records.

## How to execute
1. Inspect the repository and development environment first. Preserve existing work and inspect Git status before editing. If empty, initialize the proposed stack; if existing code is compatible, build on it. Do not delete unrelated files, discard user changes, force-push, publish, or expose private data. Do not change OS security settings, install global dependencies, use paid services or request credentials unnecessarily.
2. Create or update `AGENTS.md` with the binding development rules and a reference to this brief, `README.md`, `IMPLEMENTATION_STATUS.md`, `CHANGELOG.md`, `DECISIONS.md`, and `TEST_REPORT.md`. Keep these updated with each milestone. Maintain a checklist of every feature, distinguishing implemented, tested, partial, pending and blocked. Document material deviations from this brief.
3. Follow M0–M7 in section 19 and Part III. Start at the first incomplete checkpoint and continue automatically after each checkpoint passes its relevant tests. Do not stop after M0, do not wait for routine milestone approval, and do not leave the final version as a foundation with placeholder modules. M6 includes automated and manual workflow simulation, with a real-user trial checklist for later use; do not invent user feedback or approval. M7 covers optional desktop integration implementations, not a mandatory cloud account or a separate mobile app. If a session limit interrupts execution, preserve a runnable checkpoint and record the precise remaining work. Do not claim background execution or completion you did not perform.
4. Build the application in small coherent increments. Keep stable record IDs, transactions, migrations, typed services, shared schemas, recoverable deletions, safe local storage, and validation. Do not invent elaborate cross-module automations: the user wants those refined during daily use. Provide only the connections necessary for functional current workflows, preventing duplicate study duration or expense totals from the start.
5. Use meaningful empty states, real CRUD operations and persisted records. A planned feature must be visibly marked as pending; do not create misleading enabled controls, fake synchronization, fake AI integration, fake analytics, or sample records in a real workspace. Development-only fixtures must be isolated and removable.
6. At M0, implement real theme editing (global/module/widget overrides), colour picker and persistence, navigation, dashboard layout, local preferences, SQLite and file storage foundation. Verify restart persistence, navigation, theme application/reset, migration tests, keyboard access, offline startup, and production build. Later milestones must follow the complete specification below, including the advanced Notes editor and safety/recovery functions.
7. Run relevant type checking, linting, unit/integration tests and production build after each milestone. Add end-to-end tests where the available environment supports them. Test against a temporary workspace, never destroy real user data in tests. If the build environment is not Windows, do not claim Windows-specific installer or GUI testing; give exact reproducible commands for local verification. Prefer stable compatible dependency versions and commit the lockfile. Use a private repository if the user chooses; exclude local databases, uploads, backups, logs containing personal information, secrets, credentials and generated binaries from version control.
8. At the end of each completed milestone report: implemented features; files changed; launch/build/test commands; actual test outcomes; limitations; provisional decisions; unresolved issues; next milestone or user trial checklist. Do not mark the product complete until the required functional workflows have been implemented and tested. No mandatory cloud services, AI subscriptions or API keys for core functionality.

## Environment target
Windows laptop, Intel Core i5-13420H class CPU, 16 GB RAM, integrated graphics. Use this as a performance target, not a claim about the actual environment. Optimize for ordinary laptop screen sizes (including 1366×768 and 1920×1080), lightweight initial startup, lazy-loading document viewers and charts, smooth keyboard/mouse interactions, and efficient local file access. Measure actual resource use when possible. Preserve the agreed compact horizontal-navigation layout; do not replace it with a generic left-sidebar dashboard.

## Part I — Complete product specification

# Procurator — Master Development Specification
Revision 2.0 | Windows-first, local-first | 13 December 2026

## 1. Product intent and scope
Procurator is a personal productivity, academic, knowledge, project and financial management application. Build the laptop experience first; mobile and cloud synchronization follow later. It is a real application, not a static dashboard or a set of disconnected mockups. Core functionality must work offline, with persistent storage and no mandatory paid service. The user intends to receive a complete working desktop build from an AI coding agent, then refine it during real usage.

This specification consolidates the initial interface decisions. Requirements described as **proposed** are defaults or technical recommendations, not final user-approved rules. Detailed cross-module behavior, data relationships and automation are intentionally deferred for refinement through real trials. Implement the minimum data integrity required for the current milestone, not a speculative comprehensive automation engine. Earlier visual examples and numerical data are illustrative, not actual user records.

## 2. Non-negotiable design decisions
- Top-level navigation is horizontal at the top, not a permanent left navigation sidebar. Individual pages may have local sidebars, e.g. file folders or note folders.
- Keep the desktop dashboard compact, information-dense, readable and customizable. Do not replace its agreed layout with a generic dashboard template.
- All interface colours must be configurable; allow global, module and widget-level overrides. No fixed palette-only limitation.
- Academic Notes, Textbooks, PYQs, Question Banks and equivalent Study Hub categories are file managers, not writing editors. General Notes is the separate full editor.
- Drag-and-drop upload zones appear only after choosing Upload Files, not permanently on a file-management page. Note canvas object movement is a different interaction and remains supported.
- Study time, problem attempts and syllabus mastery are separate measures. Do not infer mastery from hours spent. Problem Solving tracks attempts, not accuracy, correct or incorrect answers.
- Project status is displayed on individual external project cards and changed inside each project via settings. No status columns or aggregate status counters on the main Projects page. No project-specific Tasks section.
- Money Manager has no Budget or Savings modules.
- No mandatory cloud login, AI dependency or fabricated integration success. Do not put example data into the actual user workspace automatically.

## 3. Recommended implementation stack (proposed)
Electron desktop shell, React + TypeScript, Vite, Electron Forge packaging, CSS custom properties for theme tokens, SQLite for structured records, managed local filesystem for uploaded files. Tiptap/ProseMirror and KaTeX for the rich-text editor and math. PDF.js for PDF viewing, Recharts for analytics, Lucide for icons. Use a small state management library or React state as appropriate, not a second database in the renderer. Select compatible stable package versions at implementation time and commit a lockfile. Prefer free/open-source components; verify licenses and avoid paid-only extensions unless explicitly approved.

Separate renderer UI, typed preload interface, Electron main-process services, persistence/repositories, and shared schemas. Validate input at service boundaries. Use context isolation, sandboxing, nodeIntegration disabled in renderers and narrowly scoped IPC; do not expose arbitrary filesystem, shell, SQL or privileged APIs. Isolate untrusted external content, validate URLs, and never grant embedded websites native capabilities. Store files and database in a persistent user-data directory, not the source tree or install directory. Large files should not be embedded in SQLite or base64 UI state. Use durable transactions, migrations, stable IDs, file metadata, explicit error handling and recoverable deletion. Lazy-load heavy views and document previews.

Reference documentation (technical proposals):
- https://www.electronjs.org/docs/latest/tutorial/security
- https://www.electronjs.org/docs/latest/tutorial/context-isolation
- https://www.electronforge.io/templates/vite-%2B-typescript
- https://www.sqlite.org/backup.html
- https://tiptap.dev/docs/editor/getting-started/overview
- https://tiptap.dev/docs/editor/extensions/nodes/mathematics

## 4. Home / Dashboard
Top header: Procurator branding, personal workspace, search, quick create, notifications, settings/profile; clipboard, sync and history affordances as their features arrive. Avoid overcrowding the header. Initial navigation: Home, Planner, Notes, Academics (Study Hub), Projects, Future Plans, Resources, Progress. Settings is accessible from the header. Other modules accessible from shortcuts or relevant modules.

Desktop layout: left workspace approximately 67% width, right workspace approximately 33%. The left contains six widgets in three columns and two aligned bands, then eight compact square shortcuts in one row confined to the left workspace. The right contains Event Calendar, Reminders, Tasks vertically stacked from the top to the absolute bottom of the complete dashboard, including the shortcut-row height. The detailed geometry in Part I-A is authoritative.

- Quick Access: automatically most visited internal pages, four visible, maximum seven stored, vertical scrolling. Proposed ranking by recent visit frequency.
- Important Links: directly below Quick Access; manually saved links, add/edit, independent vertical scroll, external-open affordance. Four visible is proposed.
- Current Activity: current topic/activity name, elapsed time, Pause/Resume and Finish, next activity, settings. Actual active time excludes pauses. Manual start. Optional timer/stopwatch/Pomodoro settings remain proposed.
- Personal Learning: directly below Current Activity; current skills/books, type, current chapter/topic/page, add and scroll; three visible proposed.
- Habit Tracker: week grid Mon–Sun, clickable day completion cells, custom habits. Streaks and stats proposed. Do not substitute a progress widget.
- Projects: below Habit Tracker; three visible project rows proposed, title/stage/status, click into project, add/view all. No Home progress bars for projects.
- Event Calendar: agenda only, grouped by dates containing events, chronological, date/event name visible; click to reveal time/details. No monthly grid in this widget.
- Reminders: between Event Calendar and Tasks, today only, one visible at a time, scroll and edit. Support daily and hourly repeating reminders; active time window configurable.
- Tasks: right-bottom checkbox list, add, scroll, completed strikethrough. Independent of project workspace.
- Exactly eight compact square shortcuts at the bottom of the LEFT workspace only, in order: Notes, Tools & Components, Study Hub, Study Log, Progress, Money Manager, Other Skills, Revision & Review. Notes shortcut opens standalone Notes; no editor or note preview on Home.

## 5. Planner
Tabs: Daily Schedule, Weekly Planner, Timetable, Future Schedule.
Daily: chronological schedule, unscheduled activities, time allocation, add/edit/reschedule/delete, start/end/duration, overlap warning, planned versus actual, complete/skip/postpone. Weekly: seven-day view, drag/reschedule, targets, copy days/weeks and unfinished work redistribution proposed. Timetable: recurring templates with days/effective dates, enable/disable, skip single occurrence, modify an occurrence without altering template. Future Schedule: dated work/deadlines/reminders, distinguished from Future Plans (goals).
Unscheduled backlog stores title, priority, estimated duration, optional deadline. Time allocation considers full day including personal routines, scheduled/free time and planned/actual. Add Activity form: title, category (Semester/GATE/Skill/Book/Project/Revision/Personal/Other), optional linked subject/topic/project, date/time/duration, priority, recurrence, deadline, reminder, notes/status. Classify tracked work as Study, Problem Solving or Project; Revision tracked separately. Optional Also add to Tasks and reminder checkboxes. Task-link defaults and whether finishing a session completes a task are provisional; avoid destructive assumptions. A session can finish without the broader task being finished.

## 6. Study Hub
Landing page contains only three equal cards: Semester, GATE, Others, in that order.
### Semester
Eight semester cards, four columns by two rows on desktop. Subject names directly clickable inside each semester card. Current semester display behavior may be adjusted during trials; do not add an unnecessary subject navigation page. Subject workspace contains exactly Notes, Textbooks, PYQs, Question Bank. At top, list only unit headings with independently adjustable 0–100% progress sliders, completion option. Equal-weight aggregate and 5% slider increments proposed. No extra subject tabs for syllabus, study logs or formulae.
### GATE
Subject cards: Engineering Mathematics, Networks, Signals & Systems, Electronic Devices, Analog Circuits, Digital Circuits, Control Systems, Communications, Electromagnetics, General Aptitude (initial labels; validate exact syllabus when supplied). Engineering Mathematics opens main syllabus topics before topic file categories; populate from official syllabus, not guessed content. Example topics: Linear Algebra, Calculus, Differential Equations, Vector Analysis, Complex Analysis, Probability & Statistics. Extend hierarchy to other subjects as appropriate. Six categories: Notes, PYQs, Question Bank, GATE Books, Formulae, My Notes. Notes = reference files; My Notes = personally prepared files, not a built-in editor. Progress by topic. General subject books access proposed.
### Others
Add custom learning item as Course, Skill or Book, with appropriate fields (course topics, skill milestones, book chapters/pages), progress and learning files. Filters by type. Share records with Other Skills eventually; avoid duplicate copies. Course workspace categories proposed: Notes, Textbooks, Question Bank, Formulae, My Notes, Course Materials.
### File manager (all applicable modules)
Local folder navigation, searchable file list, upload, new folder, preview, rename, move, copy, download/export, delete to bin, metadata. Unit folders I–V and Uncategorized where applicable; custom folders supported. Upload Files opens a temporary modal with destination, drag/drop and browse, multi-file support, cancel and upload results. No permanent drop zone. File errors and storage limits must be explicit; preserve original file names safely and prevent traversal/overwrites.

## 7. Projects
Main page grid of project cards, no status grouping/counters or main progress bars. Exactly five statuses: Completed, On Hold, In Progress, Yet to Start, Dropped. Default Yet to Start proposed. Status read-only on each card, editable only in individual project's settings; Dropped does not delete records. Individual project workspace: title, settings gear and exactly seven sections:
1. Project Plan — objective, requirements, stages/milestones, reorder, checkboxes.
2. Files & Documents — code, drawings, reports, PDFs and images.
3. Tools & Components — equipment/software required, inventory association.
4. Important Links — GitHub, documentation, tutorials.
5. Project Log — work, experiments, results, dates.
6. Expenses — project purchases and costs.
7. Ideas & Problems — improvements, issues, proposed solutions.
No internal Tasks section. Project activities can be scheduled through the central Planner/Tasks. Overall project progress slider not finalized.

## 8. Future Plans
Cards: 10-Year Vision, 3-Year Plan, 1-Year Plan, 3-Month Plan, 1-Month Plan, Custom Plan. Editable date ranges, objectives, milestone checklist, optional priority/link/description and progress. Manual conversion of milestones into daily activities proposed; no unapproved automatic tasks.

## 9. Tools & Components
Six categories: Electronic Components, Development Boards, Sensors & Modules, Physical Tools, Software Tools, Expenses. Search and Add Item. Inventory quantity, availability, type, storage, price; quantity increment/decrement. Detail sections: Datasheets, Specifications, Important Links, Linked Projects, Purchase History, Images & Files. Software includes purpose, installed/version, website/docs and optional license. Expenses: add item/category/date/quantity/unit rate, auto total; total spent, items, history and breakdown. Receipt upload proposed. A purchase recorded in multiple views must not double-count money; eventual project and finance associations use shared references. Deleting or consuming inventory must not erase valid historical purchases.

## 10. Money Manager
Dashboard: Available Balance, Monthly Income, Monthly Expenses; recent transactions, expense breakdown, month selection. Exactly five areas: Accounts, Transactions, Borrowed & Lent, Subscriptions, Analytics. No Budget or Savings. Manual records only, no automatic bank access. Income/Expense/Transfer; amount, account/category/date/description; transfers between owned accounts are not income/expense. Accounts include cash/bank/wallet/custom, opening and current balances. Borrowed & Lent: person, amount, partial repayments, pending amount, due date/history. Subscriptions: recurrence, renewal date, amount, reminders. Analytics: date-filtered income/expense and category distributions. Currency INR proposed default. Single transaction identity for shared component/project expense views when connected.

## 11. Study Log
Landing contains three cards: Study, Problem Solving, Projects. Each displays total duration; Problem Solving additionally shows attempted questions. Study and Problem Solving hierarchy Semester/GATE/Others → subject → topic. Study records conceptual learning, date, duration, optional summary/difficulty/next topic. Problem Solving records date, topic, duration, questions attempted ONLY; do not add correct/incorrect/accuracy. Projects retrieves project names and records duration/date/work description/last activity. Manual session entry and optional automatic time tracking. Pauses excluded. Editing/deletion/export proposed. Revision time tracked separately in analytics. A session shown in multiple modules still counts once.

## 12. Revision & Review
Landing: Revision and Review.
Revision: Semester/GATE/Others hierarchy; today/overdue/upcoming, topic first studied, revision number, date, time, optional linked materials/recall rating, complete. Default offsets after first study: 15, 30, 37, 44, 51, 58 days. Default eligible days Friday, Saturday, Sunday. All seven days independently toggleable, including removal of defaults. Compact gear pop-up, day circles, editable numeric interval chips with add/remove, reminders; advanced collapsed, adaptive scheduling optional and off by default. Proposed shift to next enabled day, preserve completed history; if none enabled, flag schedule paused rather than looping. Exact collision/missed session rules to test.
Review: Daily, Weekly, Monthly, Quarterly, Yearly, History. Automatically derive available summaries of planned/actual time, tasks, habits, questions, projects, academic progress and goals; optional reflections on successes, obstacles, next improvements. Do not fabricate missing metrics.

## 13. Progress & Analytics
Date range Today/Week/Month/Year/All time/Custom. Six summary metrics: Productive time, Study time, Problem solving time, Project work, Revision time, Execution rate (definition to be validated). Daily stacked activity chart, time allocation chart, subject-wise performance table Study/Practice/Total/Qs/Progress, filters All/Semester/GATE/Others, habits week grid, performance summary. Six drill-down categories Academics, Problem Solving, Projects, Skills & Books, Habits & Tasks, Future Plans. Additional period comparison, annual productivity heatmap, widget customization proposed. Analytics read from authoritative records, not independent editable totals. Explicit metric definitions and empty states; don't show fake data. Project status statistics permitted here, not on main Projects page. No problem-solving accuracy.

## 14. Other Skills
Categories: Technical Skills, Languages, Business & Entrepreneurship, Cognitive Skills, Humanities, Creative Skills, Interpersonal Skills, Books, Add Category. Custom categories and add skill. Skill cards show current topic, time and progress. Skill roadmap with editable topics and 0–100% progress sliders. Proposed six sections Notes, Books, Resources, Practice, My Notes, Learning History. File categories remain file managers. Book workspace: current/total pages, reading progress, time, Book Files, My Notes, Reading History, Important Links. Proposed statuses Yet to Start, Reading, On Hold, Completed. Show in Personal Learning option. Eventually share learning records with Study Hub Others, Study Log, Revision and Progress.

## 15. General Notes (standalone advanced editor)
Main page: folder sidebar, All Notes/Pinned/Recent, user folders/subfolders, search, trash, new note/folder, grid/list, pin, autosave. Note editor is separate from academic file storage. **Normal continuous typing like Word/Google Docs is the default**; optional independent text boxes and embeds are additions, not mandatory blocks.
- Rich text, headings, paragraphs, checklists, lists, tables, code, equations, images, links, attachments. Note checklists do not automatically become global tasks.
- Optional text boxes, movable/resizable objects and expandable canvas. Wrapping modes Inline, Wrap Text and Free Positioning. Drag objects directly; resize with mouse handles, no separate size-settings panel. Proportional corners for images/videos, side adjustment where supported. Selection handles hidden on deselect. Proposed alignment guides, snapping, grid, zoom, grouping, layer controls, locking and multi-select. Store positions, dimensions, layout mode and content.
- Long boxes: Expanded, Compact with internal scroll, Collapsed to title/preview; preserve content and allow dragging in all modes.
- URL detection: Link, Bookmark or Embed. Supported YouTube player, image, PDF, Drive preview (subject to permission), GitHub preview, ordinary site bookmark. Unavailable/restricted embeds fall back to safe links. Open original, fullscreen where allowed, replace, copy link, convert, remove. Do not bypass provider restrictions or execute untrusted scripts with native access.
- Intelligent Paste: recognize HTML, Markdown, LaTeX and plaintext; render supported equations locally; repair recognizable syntax only, preserve mathematical meaning and original content for recovery. Never silently alter formulas or pretend to verify correctness. Paste into normal editor by default; optional paste into a box; editable math source/preview. Ambiguous notation may need manual review. AI repair is optional later.
- Link other notes by search; inline links/cards/preview; backlinks and knowledge graph proposed. Box gear includes Open as Separate Note: create child note when first requested, retain single shared content with parent backlink and bidirectional updates. Nested children possible; avoid recursive embed loops. Child can use full editor. Do not create a child for every box automatically.
- Smart export: PDF preserves layout, selectable text/math where possible and clickable previews linking to original pages; no live video/site promised in PDF. HTML may preserve supported live embeds. DOCX/PPTX best-effort editable layouts; PNG/JPG snapshot without clickable links; SVG, Markdown, TXT and native .procurator proposed. Original canvas default, printable A4/A3/Letter pages, selection export, theme choice, quality, no watermark default, preserve links. Options for collapsed/expanded and linked note inclusion. Test representative notes for layout, links and math; report format limitations, not fake fidelity.

## 16. Resources
Categories: Websites, Courses, YouTube, Books & Documents, Research Papers, GitHub Repositories, Online Tools, Custom Collections. Add custom category, search, rename/reorder proposed. Category list/grid, title/icon/URL/description/tags, pin, external open. Add resource with URL/name/category and optional description; Also display in Important Links. Fetch metadata only where supported; fall back to manual entry. Shared resource links to Notes/Projects/Study Hub/Skills are eventual; avoid duplicate resource records. Resources ≠ Tools inventory ≠ academic files ≠ General Notes.

## 17. Settings & Personalization
12 cards: General, Appearance, Dashboard, Planner & Activity, Notifications, Notes & Editor, Storage & Sync, AI & Integrations, Privacy & Security, Data Management, Keyboard Shortcuts, About Procurator. General profile, locale/time format, startup page, autosave. Dashboard widgets/shortcuts customizable; preserve agreed default arrangement. Module-specific settings accessible locally and centrally. Proposed privacy lock, optional note lock, active devices and data export. Never implement cosmetic password protection and present it as encryption.
### Appearance — complete colour customization
Global → module → widget override inheritance. Set every relevant background, panel, header, nav, sidebar, title/text/link, icon, border, button and hover/pressed state, input, focus/selection, calendar, habits, categories, status, chart series, notes canvas/boxes/equations/grid/handles, scrollbar, modal, overlay and notification colour. Presets optional, not a restriction. Custom themes create/duplicate/name/save/import/export, per-colour reset, full reset, contrast warning, light/dark/system, font and density proposed.
Use the reference-style **hexagonal spectrum arrangement of round colour balls** (not rectangular palette or conventional slider-only picker). Standard spectrum ~169 swatches plus 16 grayscale separately underneath (185 standard, within original 100–200 range). Dedicated vibrant/neon palette of ~20 extra swatches; if treating 200 as strict total, adjust later with user. Named colours for every swatch, hover name/HEX, selected name and RGB, search by name, optional labels, favourites/recent, custom HEX/RGB/HSL/opacity, new/current preview and Apply/Cancel. Eyedropper where supported. Preserve full colour customization independent of preset palette. Actual names should match hue and shade; no incorrect generated name mapping. No need for true 3D cube. User's latest reference supersedes previous rectangular grid.

## 18. Global functions
### Universal Search
Header search or Ctrl+K; filters by notes, subjects, files, tasks, projects, skills, goals, resources, inventory; recent searches, exact/fuzzy match, local indexing and supported document text. Open exact destination. Index only authorized local content, exclude deleted items, indicate indexing progress and unsupported files.
### Quick Create
Header +; 12 proposed types Task, Activity, Note, Reminder, Event, Project, Expense, Resource, Study Log, Component, Skill/Book, Revision. Opens same validated module form with optional context and return to previous page; customizable order/visibility. Not a separate store. Keyboard shortcut provisional.
### Notification Centre
Header bell; All/Unread/Snoozed, read all, expand, dismiss, snooze (10/30/60 min proposed). In-app bottom-right and OS notifications where available, type-specific actions, sound, duration, lead time, categories, quiet hours. Dismiss/read does not complete underlying work. Recurring reminders independent from current snooze. When app is closed, behavior depends on OS scheduling/background implementation; don't promise until tested.
### Global Clipboard
Internal history, typed text/math/table/code/images/files/links/boxes/record references, pins, search/filter, paste compatible content and retain references where useful. Proposed 100 items/30 days; pinned excluded from cleanup. External clipboard capture and cross-device sync off by default. Sensitive data excluded where identifiable. Intelligent Paste shared with Notes. No global surveillance by default.
### Global Undo/Redo
Ctrl+Z/Y; note editor prioritizes local edit history. Reversible record changes, quick undo notice, change history and recoverable related edits. Proposed 100 operations/30 days. External/irreversible actions not falsely reversible. Historical conflict handling refined in trials. Preserve data consistency over arbitrary undo.
### Recycle Bin
Central search/filter, individual/bulk restore and delete, original location, no silent overwrite, recover folder hierarchy. Proposed retention 30 days and configurable auto-clear; notify before expiry if enabled. Permanent manual delete always requires explicit confirmation. Deleted records excluded from active search and analytics; valid references restored when possible. Backup retention independent of bin deletion.
### Backup & Restore
Full, data-only, settings-only and selective backups; manual local backup first. File format proposed .procurator archive with manifest, schema version, checksums, database snapshot and files. Use consistent DB backup mechanism, not blind copying an open SQLite database. Verify archives and restore in a temporary location before replacing workspace. Create recovery backup before restore. Local/external destinations, encrypted backups with secure key/password handling, scheduled and incremental, merge/individual restore and cloud destinations proposed later. Local-only backup does not protect from drive failure.
### Offline & Synchronization
Core functions offline. Future cloud sync opt-in, automatic/manual/local-only, device-specific downloaded/cloud/local-only files, selective modules, pending changes, retry, conflict resolution (preserve both if unsafe). Implement opt-in desktop synchronization after the standalone local workflows are verified; real account setup and data transfer require user authorization. Provide a testable sync backend or self-hostable implementation and a local test mode; no mandatory paid provider. External web content and cloud AI may require internet.
### AI Integration & MCP
Implement a secure optional desktop integration API and compatible MCP server with local test client. External AI accounts/models and provider connections are optional and require user configuration. Read/create/edit/delete permission scopes per module; default deny until connected, financial/settings inaccessible unless granted. Explicit approval for significant changes, record action history, revoke/disconnect. Keep MCP/API behind secure services; no unrestricted SQL, file or shell access. No assumptions about ChatGPT plan compatibility or provider charges. Test current provider capabilities before implementation. No AI required for core features.

## 19. Implementation milestones and acceptance gates (proposed)
M0 — Foundation: installable Windows shell, top navigation and routes for all 14 modules, accurate Home layout, theme tokens and persistent custom colour picker, SQLite/file storage migration foundation, typed IPC, empty states and development-only sample fixtures. Verify restart persistence, desktop sizing, keyboard focus, offline launch, and production build. Clearly label unimplemented pages; no fake buttons.
M1 — Functional daily workflow: Planner, central Tasks, Current Activity, reminders/events and Habit Tracker. Test schedule creation/edit, pause/resume/finish, task completion, recurrence, restart and offline. Keep task/session completion distinct until user validates linking rules.
M2 — Academic workflows: Study Hub including hierarchy/file upload, progress sliders, Study Log, Revision & Review, Progress basics. Test upload modal, persistence, file preview, time totals, question attempts and editable revision days/intervals.
M3 — Personal/project management: Projects, Tools & Components, Money Manager, Future Plans, Other Skills, Resources. Test CRUD, statuses, inventory and transaction correctness, links, book progress; refine practical shared references, no duplication.
M4 — General Notes: unified normal editor, paste/math, local links, hybrid canvas/boxes, embeds, shared child notes, exports; obey the detailed Notes engineering contract in Part V. Test rich text and math round-trip, direct drag/resize, save/reopen, collapsed content, linked note consistency, clickable PDF export. Implement complex features as separate tested checkpoints; disclose partial export fidelity.
M5 — Global tools: search, quick create, notifications, clipboard, undo/recycle, safe backup/restore, polish. Add essential safety and backup capabilities earlier wherever real data is created. Test real recovery in temporary workspace, not only UI.
M6 — Verification and release preparation: exercise representative daily workflows using isolated test data, fix defects, stabilize migrations and module relationships, provide a real-user trial checklist. No unapproved broad redesign. Package release build and verify on Windows when available.
M7 — Optional desktop integrations: implement opt-in synchronization, secure integration API and MCP, and optional provider configuration. Verify provider/client capabilities and permissions at implementation time. Do not activate an external account or transfer actual data without authorization. A separate mobile client and optional built-in AI model remain future expansion, not required for desktop delivery.

## 20. Trial checklist and unresolved decisions
- Dashboard fits typical laptop window, preserves hierarchy; no overlapping/clipped text or unusable controls. Every visible enabled control performs a meaningful action.
- App data survives restart, offline work, and update; local file uploads are accessible; destructive operations have safe recovery.
- No study time or expenses counted twice; mastery manually changed. Validate task/session completion semantics and all shared record automation during trial.
- Verify default revision offsets, eligible-day shifting, conflicts and recurrence across date/time changes.
- Test all custom theme overrides and contrast, palette names, apply/reset and persistence. Standard vs total colour count distinction noted above.
- Test advanced note layout/reflow, embed restrictions, export fidelity, undo scope and keyboard shortcuts. Do not claim every format is pixel-identical.
- Determine realistic file limits, storage locations, backup encryption, sync/provider and integration compatibility during implementation.
- Exact official semester/GATE syllabus content must be supplied or verified separately; no fabricated unit/topic list treated as official.
- Performance target: remain responsive on a typical 16 GB Windows laptop; benchmark real RAM/CPU and large file operations, rather than claiming a fixed resource figure before tests.
- Keep a changelog, decision log, test report and list of known limitations. Document what is implemented versus planned.

End of product overview. The detailed contracts in the following parts expand these requirements. Unsettled module connections remain subject to iterative testing and user decisions.


## Part I-A — Binding Home dashboard contract (latest user correction)

### A1. Mandatory geometry and intended visual hierarchy

The most recent user decision supersedes every old four-column/bottom-full-width-shortcut layout. Do not move the three right-side widgets to a horizontal bottom row. Do not move shortcuts to a side grid. Do not leave shortcut cards under Tasks. The current dashboard screenshot showed eight oversized squares across the full width; correct this, not the user's preferred widget identities. The right-side Event Calendar, Reminders and Tasks column must span the **entire height** of the dashboard; the eight shortcut squares must be substantially smaller and occupy only the left region beneath the six main widgets.

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ Procurator  Personal workspace       Search  +  Clipboard  Bell  Settings   │
├──────────────────────────────────────────────────────────────────────────────┤
│ Home  Planner  Notes  Academics  Projects  Future Plans  Resources  Progress  │
├────────────┬────────────────┬──────────────────────┬────────────────────────┤
│ Quick      │ Current        │ Habit Tracker        │ Event Calendar         │
│ Access     │ Activity       │                      │                        │
│            │                │                      │                        │
├────────────┼────────────────┼──────────────────────┤                        │
│ Important  │ Personal       │ Projects             ├────────────────────────┤
│ Links      │ Learning       │                      │ Reminders              │
│            │                │                      ├────────────────────────┤
│            │                │                      │ Tasks                  │
├────────────┴────────────────┴──────────────────────┤                        │
│ [N] [TC] [SH] [SL] [P] [MM] [OS] [RR]               │                        │
└────────────────────────────────────────────────────┴────────────────────────┘
```

The schematic illustrates adjacency, not exact pixel placement of the independent right-hand row boundaries. The two left rows align internally; right-side rows need not align to the left rows. Top of Event Calendar aligns with top of Quick Access. Bottom of Tasks aligns with bottom of the shortcut squares/left dashboard region. Use the available client area beneath the fixed global header and navigation; no forced empty bottom strip at ordinary desktop sizes. On very tall displays a bounded overall dashboard is acceptable if both regions still share the same bottom boundary. Do not stretch the shortcut squares to fill spare height or width.

### A2. Layout implementation details

Use one parent grid with two tracks, roughly 67:33 after accounting for gaps. The left region contains a six-widget grid and a shortcut strip. The six-widget grid has three tracks roughly 16:19:32 relative to one another (normalize over their sum, not total screen width), and two shared bands approximately 48:52. The right region has its own three tracks roughly 35:12:53; treat reminders as a compact bounded row, not a huge percentage-based empty panel. Calendar is taller than reminders. Tasks receives the remaining right-hand space. Use 10–12 px gaps and 12–16 px outer margins at normal density. Choose actual band heights based on the client area and required content rows. If the window is too short, let the whole dashboard scroll rather than overlapping or clipping controls. Retain the app's existing theme, density, font size and user preferences.

Illustrative CSS (adapt to the existing renderer; do not assume these files/classes exist):

```css
.home-workspace {
  display: grid;
  grid-template-columns: minmax(0, 67fr) minmax(0, 33fr);
  gap: var(--dashboard-gap, 12px);
  align-items: stretch;
  min-width: 0;
  min-height: 0;
}
.home-left {
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto;
  gap: var(--dashboard-gap, 12px);
  min-width: 0;
  min-height: 0;
  container-type: inline-size;
}
.home-six {
  display: grid;
  grid-template-columns: minmax(0,16fr) minmax(0,19fr) minmax(0,32fr);
  grid-template-rows: minmax(0,48fr) minmax(0,52fr);
  grid-template-areas: "quick activity habits" "links learning projects";
  gap: var(--dashboard-gap, 12px);
  min-width: 0;
  min-height: 0;
}
.home-right {
  display: grid;
  grid-template-rows: minmax(0,35fr) var(--reminder-height, 80px) minmax(0,53fr);
  gap: var(--dashboard-gap, 12px);
  min-width: 0;
  min-height: 0;
}
.home-shortcuts {
  --shortcut-gap: 8px;
  /* Container-relative sizing uses the LEFT region, not full window width. */
  --shortcut-side: clamp(70px, calc((100cqw - 7 * var(--shortcut-gap)) / 8), 100px);
  display: grid;
  grid-template-columns: repeat(8, var(--shortcut-side));
  gap: var(--shortcut-gap);
  justify-content: start;
  overflow-x: auto;
  min-width: 0;
}
.home-shortcut {
  box-sizing: border-box;
  width: var(--shortcut-side);
  aspect-ratio: 1 / 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-width: 0;
}
.widget { display: flex; flex-direction: column; min-width: 0; min-height: 0; box-sizing: border-box; }
.widget-header { flex: 0 0 auto; }
.widget-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; }
```

Establish a definite available height or a measured min-height on the parent using its existing shell; fractional tracks cannot consume an undefined height predictably. The CSS is conceptual; use compatible equivalents if the Electron version does not support container units or the project's design system differs. Use ResizeObserver only if necessary, with cleanup and loop protection. Do not change application zoom to disguise bad geometry. Do not use `height:100vh` for children under a header. Avoid CSS grid auto-track sizing that lets a long title force an entire column wider than its allocated track. Avoid fixed monitor-pixel assumptions under Windows DPI scaling. On narrow windows permit the shortcut strip to scroll independently before labels become unreadable; if necessary use an explicitly documented stacked dashboard responsive fallback, preserving all widgets and destinations.

### A3. Widget layout and interaction

| Widget | Location | Default visible content | Constraints |
|---|---|---|---|
| Quick Access | Left column 1, upper | Four complete internal page entries | Retain max seven, rank by visit frequency, scroll to others, no partial fifth at rest |
| Current Activity | Left column 2, upper | Activity, topic, timer, start/pause/resume/finish, next | Clear timer and compact controls; no unnecessary spacer that pushes actions to bottom |
| Habit Tracker | Left column 3, upper | Habit names and seven square day cells per row | Target four rows; scroll additional habits; header add control stays visible |
| Important Links | Left column 1, lower | Custom links | Target four complete rows, add/edit/delete, external indicator, own scroll |
| Personal Learning | Left column 2, lower | Three active skill/book entries | Topic/chapter/page, add, own scroll |
| Projects | Left column 3, lower | Three project rows | Title, stage, status, add and view all; no progress bars/status counters |
| Event Calendar | Right, first | Chronological dated agenda | No month grid; only dates with events; open details; own scroll |
| Reminders | Right, second | One complete reminder for today | Independently scroll extra reminders; compact 72–90 px target adjusted for density |
| Tasks | Right, last | Add task and checklist | Takes remaining height to the dashboard bottom; complete/uncomplete, strikethrough, own scroll |

Keep fixed headers, consistent border radii, 12–14 px inner padding, readable 12–14 px content and 13–15 px titles at normal density. Use concise empty states, not oversized placeholder panels full of milestone prose. Do not seed fake data. The six left widget positions and header controls do not change. Eight shortcuts in exact order: Notes, Tools & Components, Study Hub, Study Log, Progress, Money Manager, Other Skills, Revision & Review. Square side target 70–100 CSS px, equal sizes, 8–10 px gaps, icons centred above wrapping labels. Do not use an eight-track grid stretching across the full app width. Keep all eight visible at ordinary target desktop sizes, and accessible by scrolling on a smaller window. The user can later customize the dashboard but restoring defaults must restore this exact arrangement.

### A4. Geometry acceptance tests

Use the actual running Electron renderer (not just screenshots of a browser mockup) and a disposable workspace. At client sizes corresponding to 1366×768 and 1920×1080, and an intermediate resize, record bounding rectangles. Assert left upper widgets share top and bottom coordinates within 2 CSS px; left lower widgets share top and bottom coordinates within 2 px; right Calendar top equals left Quick Access top within 2 px; right Tasks bottom equals left shortcut-row bottom within 2 px; no shortcut lies in the right region; the left row is compact with 8 equal squares whose sides differ by no more than 2 px, bounded to the specified default range. Calendar, Reminders and Tasks do not overlap, fill the right column with only intended gaps, and scroll internally. No unnecessary empty strip remains under Tasks at normal full-height dashboard sizes. Do not require Tasks top to align with Projects top. Assert every button is accessible and all shortcuts navigate correctly. Test default theme and an alternate saved theme, alternate density, zoom/DPI and long titles. Run with zero records and temporary populated fixtures. Confirm theme and data persistence after restart. Capture before/after images if supported; report unavailable GUI verification explicitly.

## Part II — Detailed M0 implementation contract

The following M0 engineering instructions supplement Part I. They retain the precise dashboard, colour palette, settings, database, security, test and build requirements from the earlier VS Code foundation prompt. Section numbers in this part are local to the foundation contract. References to pending features apply to M0 only, not the final application. If a proposed technical default conflicts with an explicit product decision in Part I, the explicit decision wins. The 185-colour standard spectrum plus a separate 20-colour vibrant tab is intentional; custom colours are unlimited. Use Windows 11 as the target OS, with 512 GB SSD-class storage, 16 GB RAM, Intel i5-13420H-class CPU and integrated graphics. Adapt to the actual environment without claiming unmeasured performance.

### 4. TECHNOLOGY STACK

Use the following proposed technology stack:

| Technology | Purpose |
|---|---|
| Electron | Desktop application |
| React | User interface |
| TypeScript | Type-safe application development |
| Vite | Development and build system |
| Electron Forge | Desktop packaging |
| SQLite | Persistent local database |
| CSS custom properties | Theme customization |
| Lucide React | Interface icons |
| React Router or equivalent | Navigation |
| Zustand or equivalent lightweight state management | UI state |
| Zod or equivalent | Input validation |
| Vitest | Unit and integration testing |
| Playwright or equivalent | End-to-end testing where practical |
| ESLint | Code quality |
| Prettier | Code formatting |

Use stable, mutually compatible dependency versions.

If an existing implementation is present, inspect it and preserve working functionality rather than unnecessarily restarting the project.

Document any justified deviation from this technology stack.

### 5. PROJECT ARCHITECTURE

Maintain clear separation between the Electron main process, preload bridge, renderer, shared types, services and persistent storage.

Use a modular structure similar to:

```text
Procurator/
├── src/
│   ├── main/
│   ├── preload/
│   ├── renderer/
│   │   ├── components/
│   │   ├── layouts/
│   │   ├── modules/
│   │   ├── navigation/
│   │   ├── settings/
│   │   ├── themes/
│   │   ├── hooks/
│   │   └── styles/
│   ├── shared/
│   ├── database/
│   ├── services/
│   └── types/
├── assets/
├── tests/
├── docs/
├── migrations/
├── AGENTS.md
├── README.md
├── IMPLEMENTATION_STATUS.md
├── CHANGELOG.md
├── DECISIONS.md
└── TEST_REPORT.md
```

Adapt the exact structure to the Electron build system where necessary.

Do not create unnecessary empty files simply to imitate this folder structure.

### 6. APPLICATION MODULES

Create navigable routes for all 14 major modules:

1. Home
2. Planner
3. Study Hub
4. Projects
5. Future Plans
6. Tools & Components
7. Money Manager
8. Study Log
9. Revision & Review
10. Progress & Analytics
11. Other Skills
12. Notes
13. Resources
14. Settings

All routes must be accessible through the relevant navigation controls.

Modules whose functionality belongs to later milestones must have clearly designed landing pages and explicitly labelled pending features.

Do not pretend that unimplemented features are functional.

### 7. GLOBAL APPLICATION LAYOUT

Use a horizontal navigation structure.

Do not introduce a permanent left-hand navigation sidebar.

The interface should have three principal regions:

- Top application header.
- Horizontal navigation bar.
- Main workspace.

Individual modules may contain local sidebars when required, such as folder navigation in Notes or file managers.

#### 7.1 Application header

Include:

- Procurator logo and application name on the left.
- Personal workspace label.
- Universal Search icon.
- Quick Create icon.
- Notification bell.
- Settings icon.
- Profile control.

Search, Quick Create and notifications may be visibly marked as pending until their implementation milestones.

Do not provide misleading enabled controls.

#### 7.2 Main navigation bar

Display the following tabs in this exact order:

1. Home
2. Planner
3. Notes
4. Academics
5. Projects
6. Future Plans
7. Resources
8. Progress

Academics must navigate to Study Hub.

Indicate the active page clearly using customizable theme colours.

Navigation must work without reloading the entire application.

### 8. HOME DASHBOARD — EXACT LAYOUT

Implement Part I-A, the latest binding geometry. Left 67%: three columns, two rows of six widgets, compact eight-square shortcut row below them. Right 33%: Event Calendar, Reminders, Tasks stacked for the complete height from top of Quick Access to bottom of left shortcuts. Do not use a full-width bottom strip, right-side shortcut grid, or a Tasks row capped at the lower main-widget boundary. All subsequent widget position descriptions refer to this two-region layout.

#### 8.1 Quick Access

Position: First column, upper section.

Requirements:

- Display four recently or frequently visited internal pages.
- Maximum seven retained entries.
- Vertical scrolling when more than four entries exist.
- Clicking an entry opens the corresponding page.
- Track navigation history locally.
- Persist the navigation history after restart.

Implement this widget functionally during M0.

#### 8.2 Important Links

Position: Directly below Quick Access.

Design for:

- Manually added links.
- Custom link names.
- External link indicators.
- Independent vertical scrolling.
- Add, edit and delete controls.
- Safe external URL opening.

Basic local link management may be implemented during M0 if it does not interfere with the primary foundation.

#### 8.3 Current Activity

Position: Second column, upper section.

Reserve space for:

- Current activity name.
- Subject or topic.
- Elapsed time.
- Pause/Resume.
- Finish.
- Next scheduled activity.
- Settings.

Full activity tracking belongs to M1.

#### 8.4 Personal Learning

Position: Directly below Current Activity.

Reserve space for:

- Current skills.
- Currently reading books.
- Courses or languages.
- Current topic, chapter or page.
- Three visible entries with scrolling.

#### 8.5 Habit Tracker

Position: Third column, upper section.

Design a weekly habit grid containing:

```text
Habit         M  T  W  T  F  S  S
```

Completion cells should use customizable semantic colours.

Do not replace this widget with an analytics or progress overview.

Functional habit tracking belongs to M1.

#### 8.6 Projects

Position: Directly below Habit Tracker.

Display space for:

- Project title.
- Current stage.
- Project status.
- Add project.
- View all projects.

Three visible entries with independent scrolling.

Do not introduce project progress bars on the Home dashboard.

#### 8.7 Event Calendar

Position: Right workspace, first row.

Use an agenda-style interface.

Do not use a conventional monthly calendar grid.

Display dates containing events and their associated event names.

#### 8.8 Reminders

Position: Between Event Calendar and Tasks.

Use a compact widget.

Only one reminder should be visible at a time, with vertical scrolling for additional reminders.

Future reminder functionality must support hourly recurring reminders that repeat daily within configurable time windows.

#### 8.9 Tasks

Position: Right workspace, final row, spanning to the absolute dashboard bottom.

Design for:

- Task name.
- Completion checkbox.
- Completed text strikethrough.
- Add task.
- Independent scrolling.

Functional task management belongs to M1.

### 9. COMPACT LEFT-BOTTOM SHORTCUT CARDS

Create exactly eight square shortcut cards in one row within the left workspace only, 70–100 CSS px each by default, in this order:

1. Notes
2. Tools & Components
3. Study Hub
4. Study Log
5. Progress
6. Money Manager
7. Other Skills
8. Revision & Review

Each card must contain:

- Recognizable icon.
- Module name.
- Customizable background.
- Customizable border.
- Hover state.
- Functional navigation.

Do not add more shortcut cards.

The Notes card must open the standalone Notes workspace. Do not embed a writing editor or note preview inside the dashboard.

### 10. VISUAL DESIGN SYSTEM

Use a professional, information-dense, modern desktop application style.

The default theme should be dark with muted colours, while allowing vibrant customization.

Suggested default colour tokens:

| Element | Default HEX |
|---|---|
| Application background | #111318 |
| Header | #191C23 |
| Navigation | #20242E |
| Panel background | #1A1E26 |
| Border | #303641 |
| Primary text | #E0E5ED |
| Secondary text | #92A1B5 |
| Accent | #8EAFD2 |
| Input background | #151922 |
| Success | #83A99A |
| Warning | #E0B16F |
| Error | #DF7E86 |

These are defaults, not permanent restrictions.

Use subtle borders, consistent spacing, readable typography, moderate corner radii and restrained shadows.

Avoid excessive gradients, glassmorphism, oversized headings, enormous cards and unnecessary decorative animations.

### 11. COMPLETE THEME CUSTOMIZATION

This is a major M0 requirement.

Every relevant interface colour must be customizable.

Implement a three-level inheritance architecture:

```text
Global Theme
    └── Module Theme
            └── Individual Widget Theme
```

If a widget has no override, inherit the module theme.

If the module has no override, inherit the global theme.

Use CSS custom properties and semantic theme tokens.

Support customization of:

- Application background.
- Header.
- Navigation bar.
- Sidebar.
- Panel backgrounds.
- Panel borders.
- Primary and secondary text.
- Headings.
- Icons.
- Hyperlinks.
- Buttons.
- Button text.
- Hover states.
- Pressed states.
- Focus states.
- Input backgrounds.
- Input borders.
- Placeholder text.
- Selection colours.
- Scrollbars.
- Pop-ups.
- Dialog overlays.
- Notifications.
- Success colours.
- Warning colours.
- Error colours.
- Calendar colours.
- Habit Tracker colours.
- Project status colours.
- Progress bars.
- Chart series.
- Notes canvas.
- Text boxes.
- Grid lines.
- Selection handles.

Tokens for future modules should already be extensible.

Do not scatter hardcoded colours throughout React components.

#### 11.1 Theme management

Implement:

- Create custom theme.
- Name custom theme.
- Save theme.
- Duplicate theme.
- Rename theme.
- Delete custom theme.
- Apply saved theme.
- Restore default theme.
- Reset individual colours.
- Global overrides.
- Module overrides.
- Widget overrides.
- Live preview.
- Import theme configuration.
- Export theme configuration.
- Text contrast warnings.

Support dark and light themes. System theme switching may also be implemented if reliable.

All theme changes must persist after application restart.

### 12. ADVANCED COLOUR PICKER

Do not use only the browser's standard colour picker.

Create a dedicated Procurator colour selection pop-up.

The picker must contain a **hexagonal colour spectrum made from individually selectable round colour balls**.

The overall arrangement should resemble a traditional hexagonal colour spectrum, but every individual swatch must be circular.

#### 12.1 Standard palette

Generate a standard hexagonal palette with:

- 169 circular spectrum colours.
- 16 separate grayscale shades below the spectrum.
- Total standard palette: 185 colours.

Arrange colours systematically by hue, saturation and lightness.

The spectrum should contain:

- Red.
- Orange.
- Yellow.
- Green.
- Cyan.
- Blue.
- Indigo.
- Violet.
- Pink.
- Brown.
- Pastel shades.
- Muted shades.
- Dark shades.

The hexadecimal arrangement must be a genuine visual spectrum, not a rectangular grid of unrelated colours.

#### 12.2 Vibrant palette

Provide a separate Vibrant tab containing approximately 20 additional highly saturated colours.

Examples:

| Colour name | HEX |
|---|---|
| Electric Blue | #0080FF |
| Neon Green | #39FF14 |
| Electric Violet | #8F00FF |
| Hot Pink | #FF69B4 |
| Neon Pink | #FF10F0 |
| Cyan | #00FFFF |
| Vivid Orange | #FF5F00 |
| Lemon Yellow | #FFF700 |
| Crimson | #DC143C |
| Magenta | #FF00FF |
| Royal Blue | #4169E1 |
| Turquoise | #40E0D0 |
| Lime | #00FF00 |
| Coral | #FF7F50 |
| Gold | #FFD700 |
| Spring Green | #00FF7F |
| Deep Pink | #FF1493 |
| Chartreuse | #7FFF00 |
| Scarlet | #FF2400 |
| Bright Purple | #BF00FF |

These colours must be available for every customizable interface element, including backgrounds, borders, text and widgets.

#### 12.3 Colour names

Every predefined colour must have:

- Unique identifier.
- Human-readable colour name.
- HEX value.
- RGB value.
- HSL value.

Use accurate descriptive names corresponding to the actual colour.

When hovering over a colour ball, display its name and HEX value.

When selecting a colour, display:

- Colour name.
- HEX.
- RGB.
- HSL.
- Current colour preview.
- New colour preview.

Include an optional setting to display colour names below swatches.

#### 12.4 Colour picker tabs

Create four tabs:

- Standard
- Vibrant
- Custom
- Favourites

#### 12.5 Custom colour controls

Support:

- HEX input.
- RGB input.
- HSL input.
- Opacity control.
- Colour search by name.
- Search by HEX.
- Recently used colours.
- Favourite colours.
- Custom colour names.
- Copy HEX.
- Apply.
- Cancel.

An eyedropper may be included where supported by the desktop environment.

Ensure custom colours are not restricted to the predefined palette.

#### 12.6 Colour picker acceptance requirements

Verify that:

- Clicking a swatch selects the correct colour.
- Hovering displays the correct name.
- Searching returns relevant swatches.
- Custom HEX values are validated.
- RGB and HSL conversions are accurate.
- Applying a colour updates the interface.
- Cancelling does not permanently modify the theme.
- Reset restores the correct inherited or default value.
- Favourite colours survive application restart.
- Saved theme colours survive application restart.
- Module and widget overrides do not incorrectly affect unrelated components.

### 13. SETTINGS INTERFACE

Create a Settings landing page containing exactly these 12 categories:

1. General
2. Appearance
3. Dashboard
4. Planner & Activity
5. Notifications
6. Notes & Editor
7. Storage & Sync
8. AI & Integrations
9. Privacy & Security
10. Data Management
11. Keyboard Shortcuts
12. About Procurator

#### 13.1 General settings

Implement persistent controls for:

- Profile name.
- Application language preference.
- 12-hour or 24-hour time format.
- First day of the week.
- Default startup page.
- Restore last workspace preference.

Do not claim that full Tamil localization is available unless it has actually been implemented.

#### 13.2 Appearance settings

Implement the full theme management and colour customization features specified above.

Include:

- Theme selection.
- Global colours.
- Module colours.
- Widget colours.
- Font size.
- Interface density.
- Live preview.

#### 13.3 Dashboard settings

Provide controls for:

- Showing or hiding dashboard widgets.
- Restoring the default dashboard arrangement.
- Configuring visible shortcuts while retaining the specified eight-card default.

Advanced rearrangement and resizing may be deferred past M0, but implement them by desktop release. Provide a restore-default option and prevent user customization from causing unusable clipping.

#### 13.4 Storage settings

Display actual local storage information where obtainable:

- Database storage location.
- Application data directory.
- Database size.
- Managed file storage size.

Do not fabricate storage statistics.

#### 13.5 About Procurator

Display:

- Application name.
- Version.
- Current milestone: M0.
- Local-first architecture.
- Build information.
- Implementation status.

Other settings categories may remain pending until their respective implementation milestones.

### 14. SQLITE DATABASE FOUNDATION

Implement a real SQLite database.

Do not use browser localStorage as the primary application database.

Use a persistent application data directory provided by Electron.

Create an initial schema supporting M0 requirements, such as:

- Application preferences.
- Themes.
- Theme overrides.
- Custom colours.
- Favourite colours.
- Recent colours.
- Navigation history.
- Dashboard preferences.
- Schema migration history.
- Important links if implemented.

Use appropriate primary keys, validation, transactions and indexes.

Establish a migration system that supports future database changes without unnecessarily losing user information.

Do not implement the complete database schema for all future modules yet.

Detailed cross-module relationships will be refined later.

### 15. LOCAL FILE STORAGE

Establish a managed local storage directory for future modules.

Reserve appropriate storage locations for:

- Documents.
- Images.
- Notes attachments.
- Academic materials.
- Project files.
- Exports.
- Backups.

Store files separately from the SQLite database.

The database should store file metadata and references when file management is implemented.

Do not embed large PDF or image files directly inside the database.

Ensure the application database and personal files are not stored in the Git repository.

Do not implement the entire academic file manager in M0.

### 16. ELECTRON SECURITY

Apply appropriate Electron security practices.

Mandatory requirements:

- Enable context isolation.
- Disable renderer Node.js integration.
- Enable renderer sandboxing where applicable.
- Use a narrowly scoped typed preload bridge.
- Validate IPC requests.
- Restrict filesystem access.
- Prevent arbitrary shell execution through renderer interfaces.
- Restrict unexpected window creation.
- Validate external URLs.
- Isolate untrusted external content.
- Use an appropriate Content Security Policy.
- Avoid exposing database credentials or unrestricted SQL operations to the renderer.

Do not disable security protections merely to make development easier.

Do not request administrator privileges unless a genuinely necessary operation requires them.

### 17. PERFORMANCE REQUIREMENTS

Keep the foundation lightweight.

Implement:

- Efficient application startup.
- Lazy-loaded module routes where appropriate.
- Component-level rendering.
- Minimal unnecessary state updates.
- Efficient SQLite queries.
- Proper event listener cleanup.
- Responsive scrolling.
- Appropriate caching.
- Graceful window resizing.

Do not load future document editors, PDF viewers or analytics libraries during Home startup unnecessarily.

Test actual startup performance and memory usage when the environment permits.

Do not claim performance figures without measurements.

### 19. TESTING REQUIREMENTS

Create automated tests covering M0 functionality.

At minimum, test:

1. Application navigation.
2. All 14 module routes.
3. Eight shortcut destinations.
4. Active navigation states.
5. SQLite initialization.
6. Database migrations.
7. Persistent preferences.
8. Theme creation and saving.
9. Theme application.
10. Theme reset.
11. Global theme inheritance.
12. Module overrides.
13. Widget overrides.
14. Colour conversion.
15. Colour search.
16. Invalid colour rejection.
17. Favourite colour persistence.
18. Application restart persistence.
19. Offline application startup.
20. Production build.

Where practical, test the dashboard at:

- 1366 × 768.
- 1920 × 1080.
- Smaller resized desktop windows.

Verify keyboard accessibility, visible focus states and dialog operation.

Use temporary test databases and directories.

Never delete or overwrite actual user data during testing.

### 20. DEVELOPMENT DOCUMENTATION

Create and maintain the following files.

#### AGENTS.md

Contains development rules, architecture constraints, security requirements, product decisions and milestone restrictions.

#### README.md

Contains:

- Project introduction.
- Installation instructions.
- Development commands.
- Build commands.
- Testing commands.
- Application data location.
- Project structure.

#### IMPLEMENTATION_STATUS.md

Maintain a checklist distinguishing:

- Implemented.
- Tested.
- Partially implemented.
- Pending.
- Blocked.

#### CHANGELOG.md

Record significant changes with dates and version numbers.

#### DECISIONS.md

Record architectural decisions, dependencies, provisional defaults, technical tradeoffs and deviations from the specification.

#### TEST_REPORT.md

Record:

- Tests actually executed.
- Passed tests.
- Failed tests.
- Errors resolved.
- Untested functionality.
- Known limitations.

Do not fabricate successful tests.

### 21. GIT MANAGEMENT

Inspect the repository before making changes.

Create an appropriate `.gitignore` excluding:

- node_modules.
- Build outputs.
- Environment secrets.
- Local databases.
- Personal files.
- Uploaded documents.
- Backups.
- Sensitive logs.

Preserve existing user changes.

Do not force-push, delete branches or publish private information.

Keep the dependency lockfile in version control.

Create logical development checkpoints if Git access and permissions permit.

### 22. IMPLEMENTATION SEQUENCE

Execute M0 in the following order.

#### M0.1 — Environment and foundation

- Inspect repository.
- Check Node.js, npm and Git availability.
- Initialize compatible Electron, React, TypeScript and Vite architecture.
- Configure build tools.
- Launch a working desktop window.

#### M0.2 — Application shell

- Create header.
- Create horizontal navigation.
- Establish routing.
- Create all 14 module landing pages.
- Verify navigation.

#### M0.3 — Dashboard

- Implement the exact nine-widget layout.
- Implement eight shortcut cards.
- Implement responsive sizing.
- Implement persistent Quick Access history.
- Add meaningful empty states.

#### M0.4 — Database

- Initialize SQLite.
- Implement migrations.
- Establish typed persistence services.
- Create application data directories.
- Verify restart persistence.

#### M0.5 — Theme engine

- Define semantic theme tokens.
- Implement global themes.
- Implement module overrides.
- Implement widget overrides.
- Implement persistent theme management.

#### M0.6 — Colour picker

- Implement hexagonal round-ball colour spectrum.
- Implement named colours.
- Implement grayscale and vibrant palettes.
- Implement custom colours.
- Implement favourites and recent colours.
- Verify conversion and persistence.

#### M0.7 — Settings

- Implement the 12-category Settings landing page.
- Implement General settings.
- Implement Appearance settings.
- Implement Dashboard preferences.
- Implement local storage information.
- Implement About Procurator.

#### M0.8 — Verification

- Execute type checking.
- Execute linting.
- Execute unit tests.
- Execute integration tests.
- Execute end-to-end tests where supported.
- Build the production application.
- Package a Windows installer if the environment supports it.
- Resolve identified errors.
- Update all development documentation.

### 23. M0 ACCEPTANCE CRITERIA

M0 is considered complete only when:

- Procurator launches as an actual desktop application.
- The dashboard follows the specified layout.
- All 14 module routes are accessible.
- All eight shortcut cards navigate correctly.
- The application uses horizontal top navigation.
- SQLite is operational.
- Preferences persist after restart.
- Themes persist after restart.
- The named hexagonal colour spectrum works.
- Vibrant colours are available.
- Arbitrary custom colours are supported.
- Global, module and widget overrides work.
- The application launches offline.
- No mandatory cloud account is required.
- No misleading enabled controls exist.
- No real user data is exposed through Git.
- Relevant automated tests have been executed.
- The production build succeeds or any genuine blocker is documented.
- Documentation accurately represents implementation status.

## Part III — Detailed implementation and acceptance gates for M1–M7

These instructions supplement the product requirements, rather than expanding the user's scope. Implement the product requirements in Part I in full, within their milestone. Use documented reasonable defaults for unsettled details. All user data must persist; every visible enabled control must work, and pending functionality must be marked honestly. Introduce safety, migrations, soft deletion and basic recoverable backups as early as actual data creation requires them.

### M1 — Daily productivity

- Implement the four Planner views, including chronological daily schedule, unscheduled backlog, daily time allocation, weekly rescheduling, recurring timetable templates and future schedule.
- Implement central Tasks, agenda-style Event Calendar, Reminders and Habit Tracker. Connect their Home widgets to real records, not duplicate stores. Important Links must support persistent CRUD if not completed in M0.
- Implement Current Activity with manual start, pause/resume and finish. Persist timing state and use elapsed timestamps rather than relying on renderer tick counts. Prevent overlapping active sessions unless the user later requests them. Handle restart and sleep/resume explicitly. Classify work and capture actual active duration; preserve planned duration independently.
- Allow optional task/reminder association; finishing a session must not silently finish a broader unfinished task. A user can mark the task complete separately. Keep later integration refinements configurable.
- Test creating and editing scheduled and unscheduled work, overlap warnings, recurring template exceptions, day/week/month boundaries, hourly daily reminders and configured active windows, habit date selection, task completion and elapsed active time excluding pauses. Test offline restart and safe deletion. Use a controllable clock in automated tests. Test notification behavior only for delivery modes actually implemented.
- Gate: the user can plan and execute a complete ordinary day and reopen the same records after restart.

### M2 — Academic management

- Build Semester, GATE and Others hierarchies as specified. Provide editable academic data and import facilities where justified; do not invent an official syllabus. Show the actual user-provided syllabus only when available and distinguish any example seed from real records.
- Implement the shared file manager with upload-modal-only drop area, folder hierarchy, safe import, metadata, rename, move, copy, preview, export and recoverable deletion. Test path traversal, naming collisions, cancellation, unsupported previews, large files and missing or inaccessible files. Stream large files rather than loading them all into UI memory.
- Implement manual unit/topic progress sliders and aggregate displays. Implement Study Log's three categories and recording of attempted questions without correctness or accuracy. Store one session duration, never duplicate it across displayed categories. Allow manual session correction without altering unrelated topic mastery.
- Implement Revision and Review with editable offsets and eligible days, compact settings, completed history and reminders. Calculate offsets from initial study date, shift to an eligible day under the proposed rule, handle collisions visibly and pause scheduling if every day is disabled. Preserve original completed sessions when preferences change.
- Implement initial Progress & Analytics based on actual records. Clearly define date boundaries, totals, execution rate and empty states; exclude revision from other session categories to avoid double counting. Display proposed full analytics sections as they become supported by subsequent modules.
- Test study hierarchy navigation, category restrictions, upload lifecycle, persistence, mastery independence, logging, pause exclusion, question attempts, revision offsets 15/30/37/44/51/58 and Friday/Saturday/Sunday defaults, editing all seven days, review summaries and data reconciliation.
- Gate: user can manage materials, study, practice problems, record time and schedule revision for a topic end to end without needing the standalone Notes editor.

### M3 — Personal and project management

- Complete Projects with five statuses and seven inner sections. Preserve the main project grid, read-only card status and settings-only status change. Implement all project records and file/link workflows; no internal Tasks section.
- Complete Tools & Components inventory, purchase history and Expenses; validate quantity and unit cost; preserve historical purchase records. Connect project requirements using stable references where implemented.
- Complete Money Manager's three summary cards and five sections. Store currency amounts using integer minor units or a suitable exact decimal representation; validate transfer amounts and account references. Transfers affect account balances but not combined income/expense. Partial loan repayments and subscriptions must reconcile correctly. Use one transaction identity for shared expense views. Do not add Budget or Savings.
- Implement Future Plans and objectives/milestones, Other Skills and Books, and Resources with their required layouts. Show user-selected learning items in Personal Learning. Avoid duplicating Study Hub Others records. Keep URL metadata retrieval optional, with safe offline manual entry.
- Complete project, learning, financial and goal-related analytics as supported by actual data. Keep calculations read-only with corrections made at source.
- Test status transitions, dropped project preservation, inventory increments/decrements, purchase amount rounding, transfers, partial repayment, historical record preservation, linked expense totals, resource pinning, editable learning progress, goal milestones and restart.
- Gate: projects, personal learning, inventory, finances and resources are practically usable; financial totals reconcile and shared views do not double count.

### M4 — Advanced standalone Notes

Implement in tested increments; the editor must not be replaced with a simple text area.

1. Persistent editor and folders: normal continuous rich-text typing, selection, formatting, lists, tables, code, images, links, attachments, note titles, folders, pinning, search, grid/list, autosave and recoverable deletion. Persist editor format/version and migrations. Ensure text selection, cursor placement, keyboard shortcuts and undo remain usable.
2. Math and intelligent paste: parse supported clipboard formats, render and edit LaTeX, preserve original source for recovery. Repair recognizable formatting syntax, not the meaning of ambiguous equations. Test common AI-generated formulas, matrices, multiline equations, mixed prose/math, Markdown tables and code blocks. Never silently invent missing mathematical content.
3. Canvas objects: support optional text boxes and embeds with direct dragging and mouse handles, Inline/Wrap Text/Free Positioning, expand the canvas as needed, optional snapping/guides/grid/zoom/layer controls. Persist dimensions, coordinates and wrapping. Support expanded, compact scrollable and collapsed long concept boxes without truncating the underlying content. Resize images/videos proportionally by default; allow PDF previews independent width and height. No separate size panel.
4. Links and embeds: safe Link/Bookmark/Embed representations for supported URLs, embedded video/image/PDF previews where supported, Drive and GitHub where permitted, fallback to ordinary links. Never bypass authentication, CSP or provider embedding restrictions. Isolate untrusted content. Note links support selecting any existing note. Box settings include Open as Separate Note with shared content, not two diverging copies. Test backlink navigation, missing target and circular reference handling.
5. Exports: prioritize native editable format, PDF layout with working clickable links, HTML and common snapshots, then remaining DOCX/PPTX/SVG/Markdown/TXT options. Preserve screen layout where the target format permits; document fidelity limitations. Test original canvas, paginated output, collapsed versus expanded boxes, links, equations, images, selected items and linked-note inclusion. Never claim live video in PDF or exact layout in plain text.

Gate: a real note can be written normally, extended with movable content, saved, reopened, linked, edited through a child note and exported. Tests must demonstrate these workflows with representative documents. Report every still-pending export format or layout feature; do not declare complete merely because the toolbar exists.

### M5 — Global functions and recovery

- Finish Universal Search: index eligible local records and supported file text, display exact/fuzzy matches and filters, navigate to precise records, exclude bin contents, handle index updates and unavailable documents.
- Implement Quick Create through existing validated forms with workspace context, not a separate duplicate storage model.
- Finish Notification Centre, action routing, snooze, read/dismiss semantics, settings, quiet hours and OS delivery where verified. Keep notification actions distinct from deleting or completing underlying records.
- Implement internal Global Clipboard with compatible content types, pinned history, search, privacy-safe retention and intelligent paste. External capture remains off by default. Restrict unsupported content safely.
- Implement Undo/Redo and change history for reversible operations; note editor retains local undo priority. Use transactions for related edits. Do not reverse irreversible actions or silently corrupt later changes. Record unsupported undo cases.
- Complete central Recycle Bin, restore-to-original-location behavior, hierarchy recovery, conflict handling and confirmation before permanent deletion.
- Implement full/data-only/settings-only/selective local backup and safe restore. Use a consistent SQLite snapshot, manifest, integrity checks and staging validation. Preserve existing workspace before a restore. Test damaged backup handling, missing references, unsafe archive paths and partial failure. Implement encryption, scheduling, incremental backup or selective merge only with reliable semantics; otherwise mark those capabilities pending rather than simulating them.
- Test keyboard shortcuts and accessibility, settings persistence, offline work, search freshness, action approvals, undo/redo, bin restoration, backup/restore round trips and interrupted file operations. Test with disposable data, never destructive tests on the live workspace.
- Gate: global functions operate on genuine records across supported modules and recovery tests prove that the user can recover their information.

### M6 — End-to-end verification and release preparation

- Provide a runnable Windows build and a clear user trial checklist. Do not fabricate a daily-use trial or claim the user approved features they have not tested.
- Identify actual defects through automated and manual workflow tests; incorporate user feedback if available, otherwise record the trial checklist for later use. Refine data relationships and workflows incrementally, with migrations and compatibility tests. Keep time and expense deduplication correct. Do not implement speculative automation merely because it is possible.
- Test representative user journeys, window resizing, long lists, large documents, restart, sleep/resume, interrupted writes, updates, offline launch and data recovery. Profile startup time, renderer/main memory, CPU, storage and file I/O on available hardware; report measured conditions.
- Fix regressions, finalize installation/uninstallation instructions and document how user data is preserved. Build and verify an installer in a suitable Windows environment. Record release version, limitations and recovery instructions.
- Gate: end-to-end and regression tests support a release candidate for real user trials. Do not claim real daily use until it occurs. If important features remain incomplete, do not label the application fully complete.

### M7 — Optional desktop integrations and synchronization

Implement the desktop-side capabilities and testable local or self-hostable services now. Activation, external accounts, secrets, remote deployment and real data transfer require separate authorization. Keep the local application usable independently.

- Mobile readiness: keep schemas and business logic portable for a later touch-oriented client. Do not deliver a separate mobile app as part of this Windows-first build.
- Cloud synchronization: provide a documented optional self-hostable or configurable backend, real opt-in identity/authentication, encrypted transport for network deployments, selective file/module sync, offline queues, retry and conflict preservation. Test locally with isolated workspaces; never enable remote access by default. Test two offline edits, duplicate delivery, stale writes, deletion conflicts and account disconnect. Never silently overwrite conflicting note content.
- AI and MCP: expose narrow authorized operations via an internal service interface. Use compatible current SDKs and verify the requested AI client's actual plan/platform support. Default deny, per-module read/create/edit/delete permissions, explicit approval for significant writes, revocation, audit history and no unrestricted file, SQL or shell access. Treat external content as untrusted data, not executable instructions. Financial records and settings inaccessible by default. Local or cloud models optional; disclose resource/cost requirements and never require an AI key for core operation.
- Gate: each enabled integration is actually connected and tested, not just displayed in Settings. If a provider or plan does not support it, document the limitation and keep the standalone workflow functional.

## Part IV — Detailed functional contracts, screen behavior, and failure handling

Read Parts IV–VI as a continuation of the same specification, not separate optional projects. It adds interaction details, engineering defaults, acceptance examples and edge cases. Where a technical choice is not explicitly settled by the user, treat it as a proposed default and record the choice in DECISIONS.md. All examples are isolated test fixtures. Never insert them into a real workspace without the user's request. Do not create unnecessary screens solely to expose internal implementation details.

### IV.1 — Common interaction language and application shell

**Navigation:** The application shell remains present across ordinary pages. Header branding opens Home or remains a non-interactive label; use one consistent behavior. The top navigation is Home, Planner, Notes, Academics, Projects, Future Plans, Resources, Progress. Academics leads to Study Hub, not to a new duplicate academic module. Other modules are accessible through the eight Home shortcuts, direct search results, relevant linked records and optional compact More menu. More may expose existing destinations, not new competing modules. Settings opens from its gear. Nested pages show breadcrumbs or back affordances. Opening a note from another note retains a return path even when that destination belongs to a different folder. Browser-style back navigation should not lose edits. Restore the last opened route only if its record still exists and the startup preference allows it; otherwise open Home.

**Editing:** A form must distinguish a new record from modifying an existing one. Save validates, writes through a narrow service, awaits a successful result, refreshes dependent views and closes only when appropriate. Cancel never commits draft values. If a form autosaves instead, label that behavior and support reversible changes where feasible. A failed write leaves recoverable input visible, with an actionable error message. Disable duplicate submission while a request is in flight. A successful create returns the real persistent identifier. Avoid relying on stale array indexes for edit and delete actions. A field can be optional without conflating an empty value with zero. Preserve Unicode text, including Tamil, punctuation, mathematical symbols and emoji. Trim accidental surrounding whitespace in titles, but do not strip meaningful formatting or line breaks from document content.

**Dialogs:** Modal dialogs trap focus, expose a title and accessible close/cancel control, return focus to their opener, and do not trigger underlying keyboard commands. Escape closes the topmost applicable pop-up; if editing a dirty form, handle unsaved changes safely. Validate before moving focus away from an invalid field. Prefer small dialogs for simple additions and a full workspace for extensive editing. Avoid multiple nested confirmation dialogs. Permanent destruction requires a clear description of what will be removed and whether shared data will be affected.

**Lists:** Use stable IDs as keys. Empty lists show a concise message and a relevant create command when that operation exists. Loading is distinct from empty, error and unavailable. Sorting is stable; filters never delete or change underlying records. Search results are clickable and identify their parent location. Large lists need measured lazy loading, indexing, or virtualization where appropriate. Selecting a row and activating its secondary action must not accidentally navigate, toggle, or delete the row. All meaningful actions have tooltips or labels and work by keyboard. Avoid placing tiny hit targets directly next to destructive icons without separation.

**Local date and time:** Default to the computer's current time zone and locale, with configurable 12/24-hour presentation. Store local calendar dates separately from absolute instants; a deadline of a particular calendar day is not equivalent to UTC midnight. Store duration as a numeric unit with one explicit canonical representation (seconds recommended), not formatted text. Define how sessions spanning midnight are attributed in analytics, how daylight-saving transitions are handled when relevant, and how recurring local-time activities behave after clock or zone changes. Preserve historical calendar meaning rather than recomputing all dates from a new zone. Test boundary dates with an injectable clock. Display a recoverable warning if the system clock moves backwards during a session; never generate negative study time.

**Themes and accessibility:** All backgrounds, text, focus rings and status colors are resolved via the theme engine. Status is conveyed by text or icon in addition to color. Text remains readable at supported font sizes. Keep tab order logical; expose ARIA labels for icon-only controls and color swatches. Reduced motion, visible focus, predictable scroll behavior and contrast warnings are required. Do not force users to accept a suggested contrast color; offer a preview and correction while allowing their chosen palette.

**Shared service defaults:** Use structured, typed validation and consistent errors such as VALIDATION, NOT_FOUND, CONFLICT, PERMISSION_DENIED, STORAGE_UNAVAILABLE and UNSUPPORTED. Do not expose raw SQL, filesystem paths outside the authorized context or stack traces to the renderer. Log enough to troubleshoot without storing copied private content or credentials. Test write failures, denied paths and stale records. UI queries should invalidate affected data after successful mutations rather than forcing full app reloads.

### IV.2 — Home interactive behavior and data sources

Implement the geometry in Part I-A exactly as the default. Home is a view of existing records rather than another source of independent data. Preserve the user's six primary widgets, three full-height right-side widgets and eight compact left-bottom shortcuts. Do not replace empty space with unrelated motivational quotes, fake data, charts or a giant calendar.

Quick Access records successful visits to meaningful internal destinations, not every mouse movement or dialog open. Choose a documented ranking window (seven days is the earlier proposal), rank by frequency with recency as tie breaker, keep at most seven valid destinations and show four fully visible rows at rest. When a record disappears, remove or disable its route safely. Pinned resource links remain Important Links, not Quick Access. A click takes the user to the exact page. Do not hardcode the user's frequently visited destinations.

Important Links: Add opens a name/URL form, optionally selects an already saved Resource, and validates the supported URL scheme. Edit, remove and open-original are distinct commands. Removing a Home shortcut to a resource does not delete the resource itself. Offline users can manage links and open local supported resources; unavailable external sites do not make the application fail. Use compact rows, allow tooltip for truncated text.

Current Activity: In the idle state display no active session, the timer at zero, Start Activity and next activity if available. Starting an existing scheduled item or a manual item uses the same session service. The settings gear may provide the proposed stopwatch, timer or Pomodoro modes; these modes must not obscure the active-session controls or create competing clocks. A paused state visibly indicates pause and preserves elapsed active time; Finish records the final elapsed duration once. Show the actual next scheduled activity, not a fictitious placeholder. If none exists, show a short empty message. A completed session can leave its task open. A running session stays visible when visiting other modules.

Personal Learning: Use selected current learning items from Study Hub Others/Other Skills, not a duplicated title-only list. Display item name, type, current topic/chapter/page and optionally last work. Add selects or creates a learning record. Remove from Home does not delete the skill or book. A completed or on-hold item may be removed from the current list based on a documented preference; never discard its history.

Habit Tracker: The Home week is a consistent seven-day grid. Default week starts Monday unless a user changes general week preference. Each cell refers to a specific date and habit ID; changing the displayed week cannot change historic dates. Click toggles completion. Future-date policy is a proposed preference (recommended disallow by default or require explicit entry). Multiple habits remain independently scrollable. Habit edits and archive must preserve historic completion logs. Do not treat a blank day before a habit was created as missed. Show completion using shape/text/accessibility in addition to color.

Projects: Show a compact list of real projects and current stage/status. Clicking title opens project; Add and View all use existing routes/forms. No status-summary legend consisting of five empty badges and no progress bars. Stage display reflects the project record rather than calculated time spent. Keep Dropped and Completed records in Projects; Home may default to active items with a documented filter. Do not change status through this Home widget.

Event Calendar: Only actual dates with events are listed chronologically. Multiple events on the same day share date heading. Event rows show names; opening reveals time, description, optional link/reminder. Add opens event editor. All-day events remain all-day. Past-event display policy is configurable; default today/upcoming. Do not show every empty date. A monthly calendar is not the Home widget.

Reminders: A single complete current-day reminder fits in the compact list viewport. Scroll to additional current-day reminders. Add/edit allows once, daily, hourly daily or custom interval with active hours where needed. Show the real current occurrence; do not silently convert hourly repeat into a one-time alert. Marking a notification dismissed leaves future recurrence intact. If no reminder today, compact empty state. Long reminder titles should be inspectable without enlarging the full panel.

Tasks: right column final widget consumes the remaining height, reaches the dashboard's bottom and has fixed header/add form with scrollable checklist. A completed row shows checkbox/strikethrough; checking again reverses completion. Avoid instantly hiding completed rows unless selected filter says so. Delete, edit, schedule and task completion are distinct actions. A task can exist without a scheduled activity. Show enough context to distinguish similar titles. Do not create new tasks when simply navigating or finishing an activity.

### IV.3 — Planner: four views with actual scheduling logic

Daily Schedule should open on today with previous/next day controls and a date picker. Its primary chronological list contains time ranges, activity title, type, optional subject/topic, planned duration and state. Use compact actions to start, edit, complete, skip, postpone, or delete. Unscheduled Activities and Daily Time Allocation remain secondary panels. Include empty gaps as free time without storing artificial activities. Add activity offers a minimal unscheduled form and expanded scheduling fields. A date/time pair must be interpreted correctly; if an end time precedes the start, either explicitly support crossing midnight or reject with clear validation rather than silently swapping values. An estimated duration may exist without a time. A start and duration calculate an end; changing the end recalculates duration; one canonical persisted value relationship prevents contradictions. Activities marked skipped or postponed retain history where appropriate.

Overlap detection examines actual planned intervals for the date and any spanning midnight. Adjacent intervals are not overlaps. Overlaps should warn, not silently destroy existing entries; allow explicit confirmation if legitimate. Daily allocation uses the union of scheduled intervals for occupied/free time rather than double-counting simultaneous commitments. Category totals can exceed occupied time when there are overlaps; label this explicitly. For a normal 24-hour day with two nonoverlapping 60-minute activities, scheduled time is 120 minutes and unscheduled time 1,320 minutes. If 60-minute activities overlap by 30 minutes, occupied time is 90 minutes, not 120. For daylight-saving days, use the actual calendar-day length or document a 24-hour planning convention. Treat personal routines and sleep as scheduled when present but exclude them from productive study metrics.

Weekly Planner: show seven days for the selected week; each day displays chronological activities and planned total. A drag/drop move previews the target date/time, validates collision and commits only after drop. Dragging off a valid target cancels cleanly. Support keyboard or edit-form equivalents. Rescheduling a linked activity preserves its stable ID, not a delete/recreate that loses session links. Copy day/week creates new planned instances without copying historic completion or actual sessions. Redistribution of unfinished activities is a user-initiated operation with proposed changes shown before applying. Weekly targets are optional desired outcomes/durations, not automatic evidence of completion.

Timetable: manage multiple templates (college schedule, weekend, study routine, custom). Each template has title, active state, effective date range and repeating entries by weekday/local time/duration. Use generated occurrence identity based on template entry and date, or another stable scheme. Avoid repeated duplicate materialization when opening a week or restarting. Editing one occurrence stores an override; skipping one stores an exception; changing a template updates only applicable future non-overridden occurrences. Clearly distinguish Edit occurrence from Edit recurring template. Disable a template without deleting past sessions. If templates overlap, show the same collision warning used for ordinary activities. Test month/year transitions and date-range boundaries.

Future Schedule: list dated commitments, deadlines and planned starts ordered by date. An activity can have a deadline but no scheduled start. Editing a deadline does not secretly change a scheduled block. Add a dated entry from a linked goal/project only when explicitly requested. Future Plans remains the separate goal-oriented module. Show due soon and overdue based on local date. Don't convert every long-term objective into a task.

Activity model proposed fields: stable ID, title, description, category, trackedWorkKind (study/problemSolving/project/revision/other), optional validated target references, plannedStart/end or date, plannedDuration, deadline, priority, state, recurring source, optional task/reminder references, timestamps, version and deletion marker. Model details are flexible; UI behavior is not. If existing architecture uses multiple tables, keep one authoritative planned-activity identity and consistent linking.

### IV.4 — Sessions, Tasks, Events, Reminders, Habits: persistence contracts

Session timing: persist running session ID, associated activity if any, running/paused/completed status, accumulated active duration, last start/resume timestamp, segments or equivalent evidence and final duration. Renderer timer is a display projection, never the source of truth. Example: start at 10:00, pause 10:25, resume 10:35, finish 10:50 means 40 active minutes, 50 wall-clock minutes. Pause twice or finish twice must not duplicate a segment or log. A single active session is the safe default; prevent starting another accidentally. On restart, restore running/paused state with a clear recovery choice if there is ambiguity about whether the computer was asleep or the user was absent. Define suspend behavior and test it; elapsed active time excludes actual paused intervals, and long unobserved intervals must not be guessed as productive without a recovery policy. Manual duration edits retain proper history and recalculate derived totals. For problem solving, request a nonnegative integer count of attempted questions when finishing or editing; no accuracy field.

Task records: title required; description, priority, due date, completion timestamp and optional source linkage. Checkbox completion is idempotent. Rescheduling planned work does not create multiple linked tasks. Use one task reference for one actual task unless the user explicitly adds another. Task deletion and activity deletion are separately confirmed when links would be affected. Marking a task complete need not mark the session completed; if there is an active associated session, prompt or preserve independent state. Undo completion if safe.

Event records: name, local date, optional start/end, all-day state, optional description/link/reminder. Validate time range, preserve time zone. Event list uses chronological sorting and date grouping. Removing an event handles its linked reminder occurrences explicitly. The agenda and full event editor read the same underlying data.

Reminder definitions: stable reminder ID, title, recurrence pattern, start date, optional end date, time(s), active weekday selection when supported, active start/end hour, interval, enabled state and target reference. Occurrences have stable keys, scheduled due instant, delivery/read/dismissed/snoozed state. Define inclusive/exclusive active-window boundaries (recommended start inclusive, end exclusive). With an hourly repeat from 08:00 inclusive to 11:00 exclusive, occurrences are 08:00, 09:00, 10:00 every eligible day. Snoozing 09:00 does not move 10:00. Repeated scheduling ticks cannot emit the same occurrence multiple times. If a snooze overlaps another occurrence, both may exist with their own identities or a documented aggregation. On restart, handle overdue occurrences with a summary or bounded delivery, not a notification storm. Handle an invalid zero-minute interval and overnight active windows explicitly. If desktop delivery while closed is unavailable, indicate that in Settings instead of claiming reliable delivery. Quiet hours may suppress sound/pop-ups but do not erase notification records.

Habit definitions: stable ID, name, active period and ordering; completion entries uniquely keyed by habit/date. Use logical dates, not a timestamp string parsed differently in each renderer. Completion toggles do not create duplicates. Archive/deactivate preserves history. Streak calculation distinguishes missed eligible dates from dates when habit did not exist; define whether today breaks a streak before day end. Week layout honors general setting and still has seven cells. A default weekly grid is not a monthly analytics chart.

### IV.5 — Study Hub and file-manager detailed screens

Study Hub root must show only Semester, GATE and Others. Do not create a study dashboard with unrelated metrics at this level. Inside Semester, arrange eight semester cards in four columns/two rows at standard width; card numbers remain visible even if empty. Each card contains directly clickable subject names, scrolls if needed, and allows managing that semester's subject list. Preserve current semester preference if supplied. A subject should be directly accessible from its semester card in one click. Add subject dialog accepts name, optional code and unit headings. Do not invent the user's real university syllabus; allow editing/import of actual provided headings and preserve their ordering. If import is used, preview the parsed syllabus and let the user resolve ambiguous extraction before saving.

Semester subject page: breadcrumb Semester → selected semester → subject; subject name and optional code; unit heading list with manual slider per heading; four equal category destinations Notes, Textbooks, PYQs, Question Bank. No additional top-level tabs for Formulae, Syllabus or study logs. Unit sliders remain independently adjustable even when the subject has no files. Aggregate progress uses a documented formula (arithmetic mean by default, no automatic weighting). If units are 20%, 60%, 100%, total is 60%. If no units exist, show not configured rather than divide by zero. A unit heading renamed must keep its identity and file references. Unit deletion requires explicit policy for files/log links; move or preserve orphaned material rather than destroy it. Manual coverage, completion, mastery or confidence fields already present may remain if they do not add confusing compulsory sliders to the agreed overview. Clearly label which metric is being shown; do not equate time or question attempts with mastery.

GATE landing: ten subject cards with the specified labels. Use editable subject/topic hierarchy, stable IDs and verified syllabus data only when provided or genuinely checked. Engineering Mathematics opens main topics before topic categories. For each topic, show title, manual progress slider and six file managers in the exact order Notes, PYQs, Question Bank, GATE Books, Formulae, My Notes. Notes is reference material; My Notes is user-prepared uploaded material. Neither launches the advanced writing editor. Other GATE subjects can have analogous main-topic hierarchy. Allow general subject books outside specific topic folders via an appropriate clearly labelled scope; do not duplicate files. Do not treat exam years, actual question counts or official topics as facts without a source. Imported source document retains provenance and import status.

Others landing: add Course, Skill or Book. Selecting Course exposes course title, optional provider/source URL, topics/chapters and learning materials; Skill exposes goal/roadmap milestones; Book exposes title, optional author, pages and chapters. These are alternative types of a single learning system, not unrelated duplicated apps. Filters All/Courses/Skills/Books show genuine records. A skill shown in Other Skills and Study Hub Others keeps the same identity and progress. Show in Personal Learning is a view preference, not a new record. Record time using Study Log with optional linked topic. Do not require every book to have a known page count. If total pages is unspecified, reading time and chapter tracking still work.

Academic file manager: local left folder navigation, content list on the right, breadcrumb path, search field and actions. All Files includes descendants under the current category if clearly labeled; selecting a folder shows its contents. Default Unit I–V folders apply to five-unit semester courses, not every custom topic; generate according to actual headings or allow custom folders. Show Uncategorized where applicable. Store actual file metadata: managed ID, display name, extension/MIME, byte size, imported/modified time, parent folder/category, local storage key, optional checksum and source provenance. A file path must not be a renderer-controlled arbitrary absolute path. Use safe managed paths and native file selection for allowed external access. The displayed file name is not a storage path. Preserve original name and Unicode, handle duplicate display names with a choice or safe suffix, never overwrite silently.

Upload: only after user clicks Upload Files, show temporary destination-specific modal with browse and drag-drop, allowed types/size limits if enforced, list of selected files, per-file progress/status, remove from selection, cancel/commit. No permanent drop zone on academic pages, project files, resources or inventory. Do not conflate dragging a note canvas object with file upload. A user dropping on an ordinary academic page should not trigger implicit import. Validate input, copy to staging, hash/verify if needed, commit metadata and final storage safely. If disk is full or file unavailable, preserve already committed files, identify failed files and permit retry; no ghost records. Cancel before commit leaves no invisible large temp files. File preview handles PDFs, images and supported text; other formats offer native Open or Download without claiming rendering support. PDF viewer should be lazy-loaded, allow page navigation, search where supported, zoom and safe external links. Previewing does not create a copy. Rename updates display metadata and dependent display; move changes parent with no unnecessary physical copy; duplicate creates an intentional logical copy (may reuse immutable underlying blob); download/export asks destination. Delete goes to bin. Folder tree forbids moving a folder into itself/descendant. Preserve subtree for restore. Files still referenced by a note or resource require clear deletion handling. Do not reclaim shared content until no valid references remain and retention permits.

### IV.6 — Project management screens and real workflows

Projects landing: top search and Add Project, one grid of cards. A card shows title, short objective/stage, actual status badge. All five allowed statuses appear only for applicable records, not as columns or aggregate counters. No overall progress bars or forced kanban view on the main page. Filters may help locate existing projects without changing this organization; do not add extra status sections. New project form title required, optional category/objective/priority/start and target dates. Default Yet to Start. The selected card opens its workspace. Workspace top contains title, back/breadcrumb and settings gear; status editing is only in the gear/settings. Do not display a separate status-change section in the workspace. Keep status read-only in Home and main card views. The following seven destination sections are exact; no eighth Tasks section.

Project Plan: objective, requirements, stages/milestones, optional date and check state. Add/edit/reorder/delete milestones; show overdue based on date and incomplete state. Reordering does not change IDs or due dates. Preserve completion history and avoid automatically setting overall Completed when all current milestones are checked unless explicitly requested. The user may set status independently. Manual project progress, if already present, remains a separate optional field rather than a Home or main-card progress bar. Do not derive technical project completion from expenses or study duration.

Files & Documents: same safe file manager, project-scoped folders. Link existing file without duplicating when requested; do not treat source code attachments as executable. Tools & Components: list project requirements (item, required quantity, notes, optional actual inventory ID), compare available stock without automatically consuming it. Reserve/consume only through explicit validated operations. Software tools include purpose/version/link; they do not have to behave like physical stock. Important Links: project-specific references with title/type/URL, open safely; existing Resources can be associated instead of copied. Project Log: date/work description/experiment/result/next step optional; separate duration from activity/session log; if importing session description, link it instead of double-counting. Expenses: actual expense transactions associated with project, quantity/rate if applicable, receipts, totals by date/category; no extra expense when viewing an inventory purchase. Ideas & Problems: type Idea or Problem, description, optional severity/state/solution, date, search and edit; keep this lightweight and not a duplicate task board.

Dropped and On Hold preserve all files, expenses, logs and links. Archiving/deleting a project must distinguish deleting project-specific content from retaining shared inventory, expenses or resources. An expense's financial history cannot silently vanish merely because the project is dropped. User-directed deletion of a financial record is a separate explicit action. Test project title collision, all status transitions, missing linked inventory, reordering stages, project expense filters, shared file restoration and navigation from Home.

### IV.7 — Future Plans and goal hierarchy

Main Future Plans page: six initial cards 10-Year Vision, 3-Year Plan, 1-Year Plan, 3-Month Plan, 1-Month Plan, Custom Plan. A plan has a name, period, description and objectives. Use actual dates, editable date range and meaningful empty state. A longer plan may reference a shorter plan or objective; do not require a rigid hierarchy if the user creates an independent objective. Avoid cycles if hierarchical links are supported. Inside plan, show objectives organized by category, completion indicators and progress derived from explicitly completed objectives/milestones (label denominator). Objective form: title, optional category, priority, target date, description, milestones, linked project/subject/skill. Goals remain goals until user explicitly converts a milestone to an activity/task. Provide that manual conversion with a preview and link; editing the objective later does not overwrite a separately edited schedule. No automatic generation of hundreds of daily tasks. Delete/archive goal must preserve independent linked project/learning records. Distinguish overdue objective from failed or dropped objective; only actual user state determines completion. Progress drill-down may show completed objectives versus total with date filters and no invented outcome quality score.

### IV.8 — Tools & Components and inventory integrity

Main page exact six categories: Electronic Components, Development Boards, Sensors & Modules, Physical Tools, Software Tools, Expenses. Inventory category views have search, Add Item, sorting and availability. Item record may contain name, type/model, category, quantity, units, storage location, purchase price/reference, notes and timestamps. Physical quantities default to nonnegative integers for pieces; if consumable measured quantities are needed, use exact decimal and defined units. Prevent negative quantity unless a deliberate documented adjustment mechanism is explicitly enabled. Quantity plus/minus creates a real adjustment; do not create a purchase automatically for every increment. Store reason/history if useful. Software inventory stores installed status, version, purpose, platform, website/docs and licence metadata; avoid treating licence metadata as a credential vault. Item details show Datasheets, Specifications, Important Links, Linked Projects, Purchase History, Images & Files. Specifications can be key/value/unit entries with optional source; do not invent technical component specifications. Datasheets may be local files or supported references with managed storage.

Expenses page: total spent, items purchased, date/category filters, Add Expense, table item/date/quantity/unit rate/total, breakdown. Quantity × rate uses exact monetary arithmetic and documented rounding. Example 3 pieces at ₹12.50 → ₹37.50. A purchase workflow may add quantity and create a financial expense in one transaction. Choose existing/new inventory item, quantity, rate, date, funding account when recording financial transaction, optional project. Show preview of cost and stock delta before commit. If account not chosen, record an unassigned purchase or ask user according to documented policy; never fabricate an account or duplicate a transaction. A failure at any stage must roll back the coupled metadata changes or leave a clearly recoverable staged state. Store one authoritative monetary event ID with references from inventory/project/finance views. Editing a purchase should reconcile quantity delta only with an explicit policy if stock has since been consumed; never blindly reset current quantity to the old purchased amount. Deleting inventory does not erase valid purchase history. Historical records can retain an item title snapshot if the item is removed.

### IV.9 — Money Manager: exact arithmetic and accounting examples

Main view three summary cards Available Balance, Monthly Income, Monthly Expenses, month selector, recent transactions and expense breakdown. Five destinations exactly Accounts, Transactions, Borrowed & Lent, Subscriptions, Analytics. No Budget or Savings module, no mandatory bank login, no automatic scraping of bank data. Default currency INR proposed; use a clear account/transaction currency policy. For initial single-currency implementation, prevent mixed-currency sums unless explicit conversion with source/rate/date is implemented. Use integer minor units (paise for INR) or exact decimal rather than binary floating-point. Input validation rejects negative amounts for ordinary entry, ambiguous decimal precision, invalid account, unsupported transfer between same account. Corrections use editing or explicit adjustment, not negative fictitious entries.

Accounts: user-created cash/bank/wallet/custom, opening balance and date, current calculated balance, optional archive. Starting balance is not monthly income. Available Balance is sum of included owned account balances; borrowed/lent outstanding can be displayed separately without implying cash exists. Archive retains historical transactions, with a documented include/exclude balance policy. Deleting account with transactions must prompt reassignment or archive, never erase associated financial history unexpectedly.

Transactions: Income adds to one account; Expense subtracts from one account; Transfer subtracts from source and adds to destination in one atomic transaction, excluded from total income and expense. Date, amount, category, description, account and optional source link. Add, edit, delete-to-bin, restore; filters by date/category/type/account. Show transfer once as a transfer or two linked ledger legs, not two independent monetary events. Example: cash ₹1,000, bank ₹5,000; income ₹500 to bank; expense ₹200 from cash; transfer ₹300 bank to cash. Cash becomes ₹1,100; bank ₹5,200; combined ₹6,300; income ₹500; expense ₹200; transfer contributes zero to combined change. Build automated exact reconciliation tests for edit and restore, including the shared inventory transaction. Monthly summaries filter by local transaction date rather than creation time.

Borrowed & Lent: record person/label, direction (borrowed or lent), original principal, date, optional due date/account, repayments, outstanding and status. Partial repayment decreases outstanding; reject repayment above outstanding unless explicitly supported as a separate interest/overpayment flow. If cash movement is linked to finance ledger, principal borrowing/lending and repayment must have a consistent non-income/non-expense classification where appropriate; do not count principal as earned income or ordinary consumption without explicit policy. Example lend ₹1,000 from cash and receive ₹400: outstanding lent ₹600, cash net decreases ₹600; ordinary expense and income are unchanged under proposed principal treatment. Interest, if supported, is a distinct actual income/expense record. A manual outstanding record with no actual money movement should not create fake cash entries. Reminders use due date only if requested. Preserve repayment history after closure.

Subscriptions: recurring expense commitment name, amount, recurrence, next renewal, account/category optional, active state, reminder. Forecast next renewal without silently recording payment until user confirms or a clearly enabled recurring posting rule applies. A renewal reminder and a booked expense are not the same. Monthly estimates for annual plans may be shown separately with clear formula. Cancel marks inactive while preserving paid history. Analytics: date filters, income/expense series, category breakdown, cash-flow history and account balances from authoritative ledger. Reconcile every total against list and export; empty range gives zero/no data as appropriate. No investment advice or financial predictions invented by app.

### IV.10 — Study Log, Revision and Review: time and learning integrity

Study Log landing exactly Study, Problem Solving, Projects. Display actual total active time per category, with attempted count additionally for Problem Solving. Study and Problem Solving each navigate Semester/GATE/Others, then subject/learning item, then topic. Project log category selects actual existing projects. Preserve optional unclassified sessions for later classification rather than losing them. Manual entry asks date/duration/target and optional summary for Study, attempted count for Problem Solving, work description for Projects. Topic can be selected from existing hierarchy or added via its own form. Duration must be positive for completed tracked sessions (zero may be permitted for a correction/attempt-only entry if clearly labeled). A session cannot count simultaneously as full Study and full Problem Solving; if user splits a session, allocate durations whose sum equals original active duration. Revision remains separately classified in analytics. Use integer questions attempted, not correct, incorrect, test accuracy, score or percentage. A user may solve five questions slowly; no negative interpretation. Date and time filters select actual records. Editing session duration or category updates all derived totals but leaves topic mastery unchanged.

Revision landing two cards Revision and Review. Revision page organizes Semester/GATE/Others and selected subject/topic; lists today, overdue and upcoming. A revision plan stores initial study date and schedule offsets with explicit versioning. Default offset days 15,30,37,44,51,58, computed from the same initial date, not from previous revision. Default eligible weekdays Friday, Saturday, Sunday; every day independently editable. Settings is a compact gear pop-up with seven circular weekday buttons, editable numeric interval chips, remove/add, reminders checkbox, Advanced collapsed. Save applies changes; Cancel discards. Restore defaults reinstates specified values. Validate positive integer offsets, deduplicate or warn, keep sorted display. Do not force Friday/Saturday/Sunday enabled. With no eligible days, show schedule paused and do not run an infinite search. Proposed scheduling rule: calculate nominal date then move forward to next enabled weekday, keeping nominal date and adjusted date. If multiple offsets land same day, retain individual revision identities and display collision, or offer explicit combine; do not silently mark several revisions completed from one click. Completed history retains original completion timestamp even after schedule change. For incomplete overdue occurrences, use documented user preference (keep overdue by default is safe; optional move to next eligible day); never mark completion automatically. Adaptive intervals off by default. Recall rating optional, not a compulsory question accuracy score. A user can add a topic to revision after study, not every session automatically. Provide links to materials and optional duration log without duplicating it.

Test fixture: initial study 1 January 2026 (Thursday); offsets yield nominal dates 16 Jan, 31 Jan, 7 Feb, 14 Feb, 21 Feb, 28 Feb 2026, already Friday/Saturday eligible. Change eligible days to Monday only: pending nominal dates shift forward to 19 Jan, 2 Feb, 9 Feb, 16 Feb, 23 Feb, 2 Mar respectively. Mark first completed before changing and verify its completion history remains intact. Use deterministic calendar library or injected date arithmetic; verify test fixture dates in code rather than trusting hardcoded expectations if locale/timezone changes.

Review: Daily, Weekly, Monthly, Quarterly, Yearly and History. A review is a user record with period and optional reflections, plus derived metrics from actual records. Distinguish a live recalculated summary from a saved historical snapshot. Default save review stores reflections and period; if capturing metrics snapshot label snapshot timestamp and preserve it. Daily includes planned versus actual, task outcomes, habits, categories. Weekly shows consistency, attempts, project time; monthly shows progress and skills/books; quarterly and yearly goals and trends. Missing records are not zero mastery or failure. Review prompts: what went well, obstacles, next changes; no generated judgment unless separately requested. Reopening history preserves notes. Avoid duplicate period records unless deliberate versioning is supported.

### IV.11 — Progress & Analytics: exact metric definitions and filters

Dashboard includes date range Today/Week/Month/Year/All time/Custom; six top metric cards Productive time, Study time, Problem solving time, Project work, Revision time, Execution rate. Daily stacked activity chart, time distribution, subject-wise performance table (Study/Practice/Total/Qs/Progress), All/Semester/GATE/Others filter, weekly habit grid and performance summary. Drill-down destinations Academics, Problem Solving, Projects, Skills & Books, Habits & Tasks, Future Plans. Optional comparison to previous equal-length period, yearly heatmap and customizable widgets. Do not present dummy charts on an empty workspace. Use chart color tokens plus legends/accessible values.

Suggested definitions: active time for a date range is sum of eligible active segments clipped to that range if exact timestamps exist; manual entries use the assigned local date. Productive time = Study + Problem Solving + Project + Revision, counted once per session or split segment; unclassified personal/routine time excluded or shown separately. Problem attempts sum the real nonnegative integer counts once per recorded attempt session. A topic's progress reads manually set current progress; historical progress trend requires actual snapshots/history, not fabricated backfilled values. Execution rate provisional: completed planned eligible activity count divided by eligible planned activity count in the selected period, excluding cancelled/skipped according to documented definition; zero denominator displays N/A. Alternatively actual/planned time can be a separate labeled ratio; do not confuse it with completion rate. Display formula tooltip. If actual exceeds planned, a time ratio may exceed 100%; do not silently clamp it unless explicitly a bounded score with documented semantics. Habit consistency = completed eligible habit-date cells / eligible past-or-today cells under configured eligibility; distinguish dates before creation. Tasks completed count by completion date, not creation date; if undo, derive from current completion state or explicit historical event definition and label clearly. Project analytics may show five-status counts here (not Projects landing), time, milestones and actual expenditures. Goals progress uses completed objectives/milestones, not vague predicted success.

Reconcile totals: if study 60 min, problem solving 30 min with 8 attempts, project 20 min, revision 10 min, productive time 120 min, attempts 8. Displaying the same study session under subject, topic, Home and log must not produce 240 minutes. If date filter excludes the problem session, attempts 0 and productive time 90 min. A drill-down on a bar/category opens corresponding records or a correctly filtered detailed view. Source record edit triggers recomputation. Do not persist independent analytics totals as authoritative; use cache/materialized views only if invalidation and rebuild are correct. Export a date-filtered report with definitions and source period, not made-up chart values. Empty range distinguishes none recorded from a true numeric zero when denominator is unavailable.

### IV.12 — Other Skills, Books, and Resources

Other Skills root has Technical Skills, Languages, Business & Entrepreneurship, Cognitive Skills, Humanities, Creative Skills, Interpersonal Skills, Books, Add Category; allow adding/editing/reordering custom categories. Deleting a category with children prompts move/archive, no silent loss. Skill cards display name/current topic/time/progress. Skill workspace roadmap editable topics/milestones and independent sliders; overall mean default, no derivation from hours. Six sections Notes, Books, Resources, Practice, My Notes, Learning History (proposed accepted flow); file categories are storage, and learning history reads actual sessions. A skill may link to a course under the same learning system. Add item name/type/category, objective optional, topics optional, show in Personal Learning checkbox. No invented learning roadmap unless user asks or accepts suggestion.

Book detail: title/author optional, current page/total pages when known, current chapter, state Yet to Start/Reading/On Hold/Completed, reading duration, four areas Book Files, My Notes, Reading History, Important Links. Validate 0 ≤ current page ≤ total when known. Page progress = current/total ×100 if total positive; unknown total displays N/A; if a book has nonstandard numbering allow chapter/manual progress. Changing total pages prompts if current page exceeds new total. Completing a book is explicit or confirmation-based, not automatically inferred solely from opening its last page. Reading history references real session entries. Retain page history if user chooses, no duplicate study time. Share the same learning entity with Study Hub Others.

Resources root eight categories Websites, Courses, YouTube, Books & Documents, Research Papers, GitHub Repositories, Online Tools, Custom Collections. Add category, search, rename, reorder. Category page list/grid with title, URL, optional icon, description, tags, pin, open-original and edit/delete. Add resource validates URL and can infer safe category/title/icon when permitted. Metadata retrieval optional/offline manual fallback, never block saving due to missing preview. Do not send private local files or arbitrary authenticated URLs to third-party preview services without permission. Also display in Important Links creates a view association. Removing association does not delete the resource. Attach resource to note/project/subject/skill by reference. If resource URL changes, associated views resolve latest URL while exported historic content remains a snapshot. Ordinary notes may store a URL without automatically creating a Resources entry; offer explicit save. Resource categories do not become inventory or academic file managers by accident.

### IV.13 — Settings: persistence and boundaries

Exactly twelve main categories in the overview. General: profile display name, locale, time format, week start, startup page, restore last workspace; preferences persist locally. If full translation not implemented, language preference is accurately labeled; do not pretend Tamil translation works. Appearance: preset dark/light/system, all global/module/widget tokens, custom themes save/rename/duplicate/delete/import/export, density and font, live preview. Dashboard: widget visibility, rearrange/resize within valid constraints, restore latest default geometry, shortcut order/visibility if user chooses; default remains nine widgets and eight compact squares. Do not allow saved layout from older versions to silently override new default when it contains no intentional custom user layout. Migrate old default layouts to new geometry; preserve genuinely customized layouts or ask user via safe reset option. Planner & Activity: duration/interval defaults, overlap warning, timer modes and pause/finish semantics, log behavior. Notifications: delivery/sound, lead time, quiet hours, categories, recurrence. Notes & Editor: paste handling, math rendering, embed defaults, export preferences, grid/snap/guides/zoom. Storage & Sync: actual storage measurements/paths, local-only mode, backup preferences and sync status. AI & Integrations: provider setup, permissions, approval, audit. Privacy & Security: app lock/note lock if implemented, inactivity lock, session/device controls if real, sensitive clipboard settings. Data Management: export data, bin, backups and restore. Keyboard Shortcuts: search, customizable bindings where supported, conflict warnings and reset; note-local editing shortcuts take precedence. About: actual app version/build/milestone, data location, licenses, implementation status, report bugs or open log folder with safe handling.

Theme engine: define a catalog of token IDs, labels, category, supported scope and defaults. Token resolver order widget override → module override → global custom → base preset. Apply this in CSS variable scopes without copying whole themes into every widget. Reset one override removes it and reveals inherited value; not set it permanently to current default. Preview edits are transactional drafts; Apply commits, Cancel restores, and switching target prompts or preserves draft as designed. Persist normalized color plus alpha (e.g. RGBA canonical format) and custom label when needed. Import validates schema/version, token names and values; unknown future tokens may be preserved safely or reported. No arbitrary CSS/script import. Theme delete cannot delete base preset; if active custom theme deleted choose default or explicit alternative. Test global change propagates to inheriting widgets, module change does not leak elsewhere, widget override survives global change, reset reveals parent. All major state colors and chart series configurable including five project statuses, success/error/focus, calendar, reminder and note handles. Avoid CSS literals outside token defaults and content-specific user formatting. For user-generated text color in notes, preserve explicitly chosen color; distinguish theme default content from explicit formatting.

Color palette geometry: a genuine hexagon of round swatches with center lighter and outer ring saturated/darker. For radius 7 hex lattice, number of cells is 1 + 3×7×8 = 169, rows length 8,9,10,11,12,13,14,15,14,13,12,11,10,9,8. Use offset/axial coordinates or equivalent layout; all circles same size; center aligned. Use a coherent hue mapping and radial/other lightness-saturation assignment that yields useful shades; hand-tune if algorithm creates repetitive or indistinguishable values. Separate 16 grayscale swatches below. Dedicated Vibrant tab with 20 named vivid/neon examples from the earlier table. Standard 185 plus Vibrant 20 is 205 entries before custom colors; this intentionally keeps the standard palette within user's 100–200 request and extra vibrant colors separate as later discussed. Do not remove vibrant choices to meet a hidden total limit. Names must match actual swatches, with meaningful descriptions (e.g. Pale Azure, Deep Forest Green), not just 'Color 84'. Search by normalized name or HEX across applicable palettes, visually indicate results. Hover tooltip name/HEX, selected name/HEX/RGB/HSL/alpha and current/new preview. Keyboard navigate swatches, apply/cancel; show optional labels while keeping layout usable. Favorites/recent persist across restart, allow custom name, copy HEX. Eyedropper only where securely supported. Do not implement a 3D cube or rectangular grid as the standard palette. Every interface color field can open this same picker. Any valid custom color remains allowed beyond palette.

## Part V — Authoritative advanced Notes engineering contract

This section is particularly important because the existing Codex implementation of Notes has not matched the user's design. It expands Part I section 15 and M4. Read this as the actual feature contract, not a wishlist or an instruction to install a basic editor. A conventional rich text page alone is insufficient; a freeform whiteboard alone is insufficient; separate incompatible document and canvas editing modes are insufficient. Build a single unified editor with normal continuous document typing as the default and optional independently movable objects. Do not replace the existing application with a generic clone of Word, OneNote, Notion or Obsidian. Those are capability references, not visual templates.

### V.1 — Audit existing implementation and preserve content

Inspect actual Notes routes, library UI, editor schema/extensions, serialization, custom object node views, normal paragraphs, canvas layers, rich text boxes, paste parser, math rendering, embedded resources, internal references, export pipeline, shared content types and repositories, IPC handlers, preload bindings and database migrations. Build a table mapping each requirement ID or section to actual code, observed user workflow, persistence and tests. Do not mistake a TypeScript interface or backend helper for a functional interface. Verify promotion of boxes into child notes all the way through repository, validated IPC, preload, renderer editor node registration, gear action, navigation and round-trip save. Inspect any existing shared-content repository, promotion/detachment functions, graph validation and deletion protection; reuse and integrate them if sound instead of creating parallel models. If missing, implement them. Do not infer that files are absent merely from a name search; inspect call paths and actual behavior. Do not assume a file called Layout, DashboardLayout or RichNoteEditor must exist.

Before schema changes, record old version and create a verified local backup in a location outside the source repository. Use versioned transformations from old note formats into the unified format. Migrations must be deterministic, idempotent where appropriate and tested with representative old documents. Preserve original legacy payload when a lossless conversion is not possible; allow export/recovery instead of discarding unsupported nodes. Migrate note IDs and references without creating duplicates. If an earlier implementation stored a separate linear editor and canvas content, unify both without losing their order or geometry. Use existing dependencies and architecture where appropriate. Protect unrelated modules, preferences, saved themes and user files. Do not run destructive tests against the active workspace.

### V.2 — Notes library and document entry

General Notes is distinct from Study Hub Notes. The top navigation Notes and Home Notes shortcut open this library, not an academic file manager. Use a local Notes folder sidebar (not global app sidebar): All Notes, Pinned Notes, Recently Edited, folder hierarchy, Uncategorized and Trash. User-created folders/subfolders may be named Personal, Academics, Projects, Ideas, Important or anything else. Do not automatically generate fictional notes. The main content area has search, grid/list toggle, sort, New Folder and New Note; cards show title, short plain-text/meaningful preview, modified date and pin state. Context menus offer rename, move, duplicate, pin, delete and export. Clicking a card opens the editor. New Note creates a unique stable ID and opens a blank editable document with the caret available without inserting a box. Back navigation flushes or preserves pending edits. Note title is editable and updated across links by stable ID. Pinned status independent of folder. Duplicate should explicitly define whether linked shared content remains references or is copied; ordinary note duplication should not silently share editable content that the user expects independent. Folder moves preserve IDs. Search by title and textual body, including text inside boxes with cycle-safe indexing. Trash is a view of central bin; restoring note returns to its original location or a chosen safe alternative. If note lock supported, implement real access protection and disclose whether it is only a UI lock or at-rest encryption; do not claim encryption without implementing it.

### V.3 — Unified document editor surface

The editor opens with document title, back/breadcrumb, save state, Export and settings. Compact formatting toolbar with Undo/Redo, font/size, headings, bold/italic/underline/strikethrough, foreground/highlight color, alignment, lists/checklists, indentation, spacing, insert menu, equation, text box and link actions. Toolbar may wrap or collapse into menus in narrow windows. Optional status footer word count and zoom. Keep enough workspace for content; don't fill half the screen with giant fixed menus. The document can expand vertically and horizontally. Use one logical document and coordinate system with native or supported editing primitives. Normal prose remains continuous, keyboard accessible and selectable, and supports ordinary cursor movement, Enter paragraphs, backspace, copy/cut/paste, rich formatting, tables, code, inline/display math, hyperlinks, dividers, images and attachments. The user never has to choose a text box before typing. Pressing Enter must not spawn a draggable card. Do not force a block-management UI for every line. The underlying editor may internally use structured nodes; this must not impose a mandatory box interaction on the user.

Illustrative document (not seed data):

```text
← Notes      DSP — Fourier Transform                    Saved   Export   ⚙
Undo Redo | Font | Size | B I U | Heading | Lists | Insert | Equation | Box
─────────────────────────────────────────────────────────────────────────
Fourier Transform
A normal paragraph flows naturally when the user types and wraps at the margin.
A display equation is rendered as mathematics, not visible dollar delimiters.

┌────────────────────────────┐       ┌─────────────────────────────────┐
│ Properties               ⚙ │       │ YouTube explanation          ⚙ │
│ Linearity                  │       │        Click to play           │
│ Time shifting              │       │                                │
└────────────────────────────┘       └─────────────────────────────────┘
Normal paragraphs can continue here or wrap around a suitable anchored object.

┌────────────────────┐            ┌────────────────────────────────────┐
│ Linked concept    ⚙│            │ PDF preview                      ⚙ │
└────────────────────┘            └────────────────────────────────────┘
─────────────────────────────────────────────────────────────────────────
Words: calculated from content       Save state               Zoom: 100%
```

Both regular text and optional objects belong to the same document. Opening a child note uses this same editor. No separate incompatible canvas mode. If implementation uses a flow editor plus a positioned overlay, integrate focus, selection, undo, hit testing, save and export so it acts as one workspace. An object may coexist beside prose without breaking cursor movement. Free-positioning layer must not intercept clicks on empty space intended for typing. Use actual semantic rich text rather than rasterizing text boxes. Provide real find/replace of supported text ranges, excluding read-only embedded remote content; explain whether shared child content is included and avoid changing multiple references unexpectedly. Note checklists are local to note by default and do not create central Tasks.

### V.4 — Structured document and object model (recommended, adapt to existing code)

Keep a versioned document structure with flow content and independently addressable objects. For example:

```ts
// Conceptual contract, not a command to create a second schema.
type Placement = 'inline' | 'wrap' | 'free';
type DisplayMode = 'expanded' | 'compact' | 'collapsed';
interface ObjectPresentation {
  id: string;
  placement: Placement;
  anchorId?: string;
  x?: number; y?: number; width: number; height?: number;
  layer: number; locked: boolean; groupId?: string;
  displayMode: DisplayMode;
  style: Record<string, unknown>; // validated, not arbitrary executable CSS
}
interface NoteDocument {
  schemaVersion: number;
  flow: unknown; // validated rich text document JSON
  objects: unknown[]; // validated discriminated union of supported objects
}
```

A real implementation must use a strict validated discriminated union for textBox, image, video, pdf, bookmark, localAttachment, internalNoteLink/card/preview and supported other object types; do not literally persist unconstrained unknown fields. Distinguish content identity from object/presentation identity and from note identity. Coordinates logical/unzoomed, with bounded finite values. Invalid geometry (NaN, infinity, negative width) rejected or migrated safely. Flow anchors stable under normal edits. Do not serialize cyclic object graphs into the note itself. If the editor schema embeds object representations inline, reference stable object IDs and enforce consistency between anchors and object store. All content nodes serializable, versioned and validated at IPC/database/import boundaries. Preserve unknown legacy nodes safely. File references use managed IDs, not arbitrary absolute paths; URLs validated. Formatting is structured; sanitized HTML can be interchange format but must not destroy editable geometry/source metadata. Document snapshots can have revision/version fields for optimistic concurrency. A note save is a transaction or safe staged operation over its affected structured records. Avoid double source-of-truth for the same paragraph text.

### V.5 — Independent text boxes and direct interaction

Insert Text Box command creates a real rich-text container in the current note, either anchored inline, wrapped beside text or free-positioned based on selected insertion mode. Default optional free positioning may place box near current cursor/visible viewport without covering critical controls. The box has independently editable title, content and optional background/border/padding; title header includes gear. Content supports paragraphs, lists, tables, code, inline/display math, images, links and supported embeds; do not reduce it to a single plain string. Box body is editable by click/double-click in the content, with a separate border/header drag affordance. Dragging text selection inside the box must not move the box. Dragging the gear or clicking an embed must not move the box. Inserting a box should not destroy current normal text or selection.

Single click selects object, displays selection outline and eight visible handles where appropriate (corners and sides). Click outside deselects and hides handles. Move by mouse directly on header/border or intentional drag handle. Do not require numeric X/Y or size controls or separate size settings. Mouse pointer capture or equivalent ensures release/cancel outside target handled. Use transformation from client coordinates through scroll/zoom to logical document coordinates, including container offset. Example at 125% zoom, dragging screen pointer 100 px should move logical object 80 units when scale is exactly 1.25. Maintain pointer anchor so object does not jump on drag start. Resize corners update both dimensions, sides width or height; top/left handles preserve opposite edge. Minimum readable sizes avoid negative dimensions. Images/videos preserve aspect ratio by default on corner resize; side resize behavior may adjust width with aspect ratio as appropriate. PDFs/text boxes can adjust dimensions independently. Bookmarks may use auto-height; handle visibility matches actual capabilities. Double-click handle restores default size where implemented; not a mandatory extra dialog. Use text reflow on width change. Do not stretch raster content beyond practical quality without showing it as a normal image scaling decision.

During drag/resize, update preview efficiently using transient state/animation frame; commit final logical geometry to persistence on completion and ensure crash recovery policy for in-flight gestures. A single drag should produce one undo operation, not hundreds. Escape cancels active gesture and restores original geometry. If pointer leaves app or capture is lost, finish/cancel explicitly. Keyboard selection and move/resize alternatives may be supported for accessibility, but do not substitute them for mouse handles. Test selection across multiple objects, text editing while selected, interaction with toolbar, scrolling while dragging, scaling at 75/100/125/150%, overlapping objects and edge expansion. Save and reopen: compare actual geometry in logical coordinates, not screenshot scaling.

### V.6 — Inline, Wrap Text, Free Positioning (three actual behaviors)

Inline: object occupies a position in the regular flow; inserting paragraphs above moves it with flow. It may be an inline node or block node depending on type. It consumes space and prevents subsequent content overlap. Moving inline object changes anchor/order, not arbitrary independent X/Y. Resize changes occupied layout and text wraps appropriately. Do not label an absolutely positioned object inline if flow ignores it.

Wrap Text: anchor object to a document location and implement surrounding text exclusion/wrapping around its occupied rectangle or supported shape. A common practical implementation uses float/anchored exclusion for supported left/right placement; if full arbitrary wrapping is not implemented, accurately describe supported positions and do not claim universal wrapping. Text must actually use available space alongside and continue below; it must not disappear behind an overlay. Resizing updates available wrap width/height. Moving an anchored object may change side, offset or anchor while preserving actual wrap behavior. If no room remains for readable text, reflow to next line rather than overlap. Test changing a paragraph above and resizing an object between narrow/wide.

Free Positioning: arbitrary non-linear placement within expandable two-dimensional canvas; objects may be placed side by side, below, beside or deliberately overlapping each other. Position remains stable relative to defined canvas origin when unrelated text is edited (unless user selected anchored behavior). Free objects do not secretly snap back to vertical block order. They may overlap text intentionally if user selects free mode; distinguish that from Wrap Text. Support changing modes on the same object without destroying rich content or shared reference. Determine and preserve sensible placement on conversion; use current viewport/anchor coordinates and nearest insertion location, show an option if ambiguous. Switching to Inline or Wrap removes independent free coordinates from active layout but may retain previous placement for reversible undo. All modes can appear in one note, including different modes inside child notes. Test mode transitions and restart.

### V.7 — Canvas expansion, arrangement, long boxes

Logical canvas supports vertical and horizontal scrolling. It grows to contain flow content and positioned object bounds including margins; as user moves an object near boundary, extend without abrupt scroll jumps. Avoid unlimited resource allocation based on extreme coordinate values; set sensible validated maximums and show actionable error when reached. Zoom changes view transform, never stored logical geometry. Default 100%, proposed 25–150%; Ctrl+mouse wheel zoom anchors sensibly around pointer or view center, not entire Electron app. Optional grid and snapping (off by default if prior settings unspecified), temporary alignment guides based on nearby object edges/centers, threshold scaled appropriately. Right-click or gear arrangement menu includes layer order Bring Forward/Back, Front/Back, lock, duplicate, group/ungroup, align and distribute for multiple selections. Ctrl-click multi-select; do not consume normal text-selection modifiers inside editing content. Align/distribute only compatible selected free objects or explicitly supported anchored positions. Group transformations maintain internal offsets. Locked objects cannot accidentally move/resize; allow unlock via menu. Layer order stable after save, no duplicate z-index ordering ambiguity. Deselect via Escape. Ctrl+D duplicates object with intentional content-copy/reference semantics; never accidentally create a child note duplicate. Global Delete acts on object only when object is selected and text editor is not focused.

Display modes for long concept boxes: Expanded shows complete body with adequate natural height; Compact uses user-resizable bounded height, internal scroll, fixed header/gear; Collapsed shows title or concise preview only and remains draggable. Changing mode never discards, truncates or hides from search the underlying content. Remember last expanded/compact dimensions separately if useful. Restore expansion without losing previous arrangement or shared child content. Compact scroll does not scroll entire canvas until appropriate at boundary; wheel events should feel natural. A collapsed box can open child note without needing expand. All modes persist. Export offers choice current appearance versus expanded complete content; do not silently omit hidden text in full-content export. Test long math/table/code content inside compact and collapsed states, then edit via separate note and expand again.

### V.8 — Intelligent Paste pipeline and local mathematics

Normal paste inserts at current caret in main editor or selected box editor. No automatic boxes unless user selects Paste as New Text Box or Split by Headings. Clipboard formats: trusted internal structured representation, sanitized HTML, supported rich text/Markdown, plaintext, LaTeX, images, URLs. Establish deterministic precedence and allow explicit Paste Plain Text/Preserve Source Formatting overrides. Recognize source headings, nested lists, checklists, tables, code fences, links, inline formatting and supported math; do not run math recognition inside code blocks or escape sequences. Avoid interpreting every dollar currency amount as math. Preserve structure and paragraph spacing. Unknown markup becomes safe readable text rather than arbitrary script. Do not load remote images or send clipboard content to external services automatically without appropriate permission. Store optional short-lived original clipboard source for undo/recovery, respecting privacy settings; no automatic global capture of sensitive text.

Math recognition covers `$...$`, `$$...$$`, `\(...\)`, `\[...\]`, supported environments and safe HTML math representations. Inline vs block equation nodes, exact source string and rendering state. Render locally with KaTeX or MathJax, no API key. Support common engineering expressions: fractions, integrals, derivatives, summations, matrices, vectors, complex values, limits, Greek letters, subscripts/superscripts, piecewise and aligned equations. Repair only unambiguous syntax issues (e.g. clear missing delimiters around recognizable equation, obvious escaped delimiter normalization). Never change signs, coefficients, bounds, variables, dimensions or claim mathematical correctness. If ambiguous, preserve original source and indicate manual editing. Do not silently manufacture closing braces when multiple interpretations plausible. Failed render shows safe source/error and editor, not blank node. Double-click equation opens editable source plus live preview; Save updates same node, Cancel preserves prior value. Equation remains selectable/copied as source and export can render text/vector where supported. Math inside shared content, box, child and linked preview uses same renderer. Supported diagrams such as Mermaid may be parsed/rendered only in restricted safe mode, with source retained and unsupported diagrams readable.

Test paste fixtures (literal strings in test workspace):

```latex
The transform is $X(\omega)$.
$$X(\omega)=\int_{-\infty}^{\infty}x(t)e^{-j\omega t}\,dt$$
\[A=\begin{bmatrix}1&2\\3&4\end{bmatrix}\]
\(\frac{d}{dt}x(t)\)
\begin{aligned}y&=ax+b\\z&=cy\end{aligned}
```

Also test ordinary currency `₹500 and $20`, escaped dollars, raw code containing `$x`, incomplete formula, nested braces, copied Markdown table with inline math, mixed text/HTML, large pasted content, malicious HTML scripts/event handlers, invalid URLs. Compare parsed source and rendered output and confirm no mathematical semantic change. Test undo of entire paste, re-edit, reopening and PDF/native export. Provide manual formatting when inference is uncertain. Optional AI repair is separate opt-in; core parser works offline and does not require AI.

### V.9 — Links, embeds and attachments

A pasted URL is recognized and converted to appropriate default representation without manual embed HTML, while user can choose Link, Bookmark or Embed and change after insertion. For YouTube, parse supported watch/share URLs safely, extract video ID, use provider-supported embedding and fallback click-to-open if player unavailable. Direct image URLs show image preview when allowed; direct PDF URLs can show PDF viewer/download preview where safe and supported; Google Drive supports previews only under valid permissions and provider policy; GitHub repo gets link/metadata preview when available; ordinary site gets bookmark, optionally safe supported preview; unknown/unsupported remains functional hyperlink. Never bypass CSP/X-Frame-Options, login restrictions or authorization. Do not expose preload APIs/native privileges to any embedded remote content. Consider disabled autoplay and lazy-load actual players/viewers on interaction to reduce CPU/RAM. Remote metadata fetch validate scheme and destination; guard against unsafe redirects and unintended access to local/private network resources. Do not use a privileged main-process arbitrary fetch endpoint from renderer. Network failure is not data loss: preserve URL, show placeholder, retry/open-original. URL paste inside an existing link selection should behave predictably; ordinary pasted prose containing links remains prose with links, not a series of oversized embeds.

Every suitable embed has direct move/resize handles, three positioning modes as applicable, gear actions Open Original, Full Screen where supported, Copy Link, Replace Link, Convert to Link/Bookmark/Embed and Remove. Changing URL preserves presentation when compatible or clearly resets safe default geometry. Remove deletes only that embed reference, not external resource or original file. Do not place a separate size settings panel in the embed menu. Local PDF attachment preview supports page navigation/scroll/zoom where implemented, with safe fallback opening. Local images and attachments persist via managed IDs. Upload modal only appears after Insert File/Upload command, with browse/drop/cancel. A normal paste of an image into active note may insert it intentionally via clipboard pipeline; this is not a permanent upload drop zone. Multiple references to same local blob need not duplicate physical bytes. Document attachment unsupported preview shows name/type/open action, not fake rendered contents. Media playback failure must not crash editor. External embeds online-only when needed; local content and notes usable offline.

### V.10 — Note linking and shared child notes: no duplicated content

Insert Note Link opens search across folders, showing title/path and optional preview. Three representations: inline hyperlink to note ID, note card with title/path/open action, embedded live/read-only preview of referenced content. Reference uses stable ID, not note title string, so rename/move does not break it. Embedded preview reflects current source updates, limited by recursion/depth/performance policy. Backlinks list actual incoming references; deletion shows broken/missing target gracefully and offers restoration or relink. A plain note-link cycle may be valid navigation, but recursive rendering must detect visited IDs and stop with a link placeholder. Shared-child containment cycles must be rejected transactionally. Do not automatically promote every box into a note.

**Critical interaction:** every independent text box has gear menu → Open as Separate Note. The first invocation explicitly promotes/associates the box with a child note and opens full editor. Subsequent invocations open same child ID. Parent box content and child editor are the same logical content, not copies synchronized by periodic text replacement. Parent keeps presentation (geometry, mode, styling), shared record holds editable document. Child has full editor, can add text, math, embeds, nested boxes and further child notes. A parent breadcrumb/back button returns to correct note and box selection if possible. Editing either view immediately or on successful save updates other view, with concurrency safeguards. Parent compact/collapsed state does not limit child document contents. Child note appears in Notes library/search with appropriate parent context; avoid cluttering default folder unless documented chosen policy. If child content itself has free objects, parent preview/editing must preserve those contents; do not flatten or discard them. Provide a consistent nested viewport/preview interaction; user can use full child editor for complex arrangements.

Recommended shared architecture: note metadata references a content record; an ordinary local box owns local content until promotion. Promotion transaction validates parent/box, ensures stable unique association, moves or references the same rich document data into a shared content record, creates child metadata referencing that ID, transforms box content reference while preserving presentation, and updates graph/index. Retry is idempotent; two simultaneous requests cannot create two children. If using an already shared content model, adapt rather than migrate unnecessarily. All reads of promoted box content resolve shared record. All writes validate expected revision and update one content identity. Do not overwrite shared content with stale parent document serialization after editing child. Parent save writes reference/presentation and any actual intended shared-content mutations, not an old copied payload. If concurrent edits differ, preserve conflict/recoverable version rather than last-writer data loss. Local reference to content is not an instruction to render unlimited nested previews.

Deletion protection: distinguish Remove Box Reference, Detach Child as Independent Copy, Delete Child Note, Delete Underlying Shared Content. Removing a reference leaves child/content accessible when other references exist; if no other references, offer clear archive/bin policy. Deleting child while parent still references its content must block or require explicit detachment/reference resolution. Detach deep-copies editable content intentionally into new identity and updates selected ownership/reference; clarify whether nested references remain links or copied, prevent cycles and dangling references. Never silently delete all shared text because a presentation object was deleted. Restore must reconnect valid references and report conflicts. Shared graph validation includes target existence, ownership, duplicate promotion, containment cycles, invalid IDs and deleted references. Use DB constraints where appropriate and service transaction checks; renderer check alone insufficient.

Required shared-content integration checklist (verify actual source): repository promotion and detachment; shared graph validation; protection against child deletion while referenced; validated promotion IPC; validated detachment IPC; typed preload methods; editor node registration and correct shared-content resolution; visible gear promotion command; document schema validation and migration; parent navigation; save revision/concurrency guard; tests and user-facing errors. A type definition without repository/UI integration is incomplete. Create isolated end-to-end fixture: parent P, box B content 'alpha', promote → child C. Open B twice, assert child count one and same ID. Edit C to 'alpha beta', return P, assert B reads latest. Edit B to 'alpha beta gamma', reopen C, assert latest. Add nested box and equation in C, preserve after reopen. Move B, confirm C content unaffected. Attempt cyclic promotion/link preview and ensure safe behavior. Attempt deletion of referenced child, ensure no silent loss. Detach intentionally, edit copy, assert original no longer changes. Restart app and repeat read/modify; verify no duplicate shared records. Test interrupted promotion rollback and stale save conflict.

### V.11 — Object settings and editing controls

Text-box gear menu includes Open as Separate Note (or open existing child), Rename, Expanded/Compact/Collapsed, Inline/Wrap Text/Free Positioning, background/border controls, layer arrangement, lock/unlock, duplicate, copy link and delete. Show applicable actions only; no numeric size dialog. Embed menu uses its own relevant actions above. Use same color picker as rest of app. Keyboard: Ctrl+Z/Y local editor undo/redo; Ctrl+C/X/V normal text when editing, object operations when object selected; Ctrl+D object duplicate; Ctrl+S save/flush; Escape dismiss/deselect; Ctrl+wheel editor zoom. Do not intercept standard typing when focus is in input or editable box. A group/drag action participates in undo history. Changes to shared content have conflict-aware undo; do not blindly overwrite newer child edits from stale parent history. Toolbar commands apply to focused editor, not all boxes. Keep active selection during toolbar interaction as appropriate. Selection handles and pop-ups should not appear in exported output. Accessible keyboard equivalent for each essential create/edit/delete command.

### V.12 — Smart export: preserve visual arrangement and links

Export dialog: filename, format, layout Original Canvas (default) / Standard Pages / Selected Objects, paper size A4/A3/Letter when applicable, original/light/dark appearance, quality, preserve links, include linked notes/child notes, expand collapsed boxes or preserve current appearance, optional attachments where supported; watermark off by default. Preview exact output or honest approximate preview. User chooses save destination; use safe native file dialogs and atomic write where practical. If export fails, show actionable error, do not claim saved. Export from a consistent snapshot of document/content graph and files; flush pending autosave or explicitly capture current draft. Do not mutate original note to prepare export. Layout pipeline should resolve flow, object coordinates, sizes, layers, math rendering and preview representation using same logical geometry or a dedicated faithful renderer. Original Canvas preserves arrangement within format limits. For expanded boxes, define collision/reflow strategy and show preview: either expand into additional pages/areas or deliberate adjusted layout, not silent overlap/clipping. For standard pages, paginate content and avoid splitting important objects/equations unexpectedly; split oversized objects with explicit continuation where feasible. Very large canvases require bounded dimensions and tiling/pagination, not a single impossible bitmap.

PDF is priority: selectable/searchable text wherever practical, math rendered legibly, positions/dimensions/layers/background/borders/tables/images preserved. Embed previews (YouTube, web, GitHub, Drive, online PDFs) become visual thumbnail/card with real clickable URL annotation opening original destination; no live player/browser in conventional PDF. Preserve ordinary external hyperlinks. Include linked notes/child notes optionally as appended sections with internal page destinations; if not included, meaningful labels and supported app-specific links with warning that Procurator may be required. Prevent recursive inclusion cycles and duplicate appended notes; use visited content/note IDs. Ensure click areas match rendered preview positions after scaling/pagination. PDF accessibility/selection limitations disclosed. Do not implement all PDFs as low-resolution screenshot. Use actual PDF generation/print pipeline that supports link annotations and verify output using independent parser/viewer. Test by extracting text, inspecting link destinations and page boxes, plus rendered visual comparison. If actual PDF export from Electron print has limitations, implement alternative annotation/layout method or clearly report gap.

HTML: self-contained or packaged local assets as selected; preserve layout via safe CSS, selectable content, math assets, supported interactive embeds with safe fallback and original links. Avoid embedding native privileges/scripts; exported HTML should be safe when opened externally. DOCX: editable paragraphs, tables, text boxes/images and approximate positions where supported; explain Word layout differences, no claim exact pixel fidelity. PPTX: positioned editable shapes/text where possible, suitable slide/page mapping, equation/image fallback only as necessary; explain editable vs rendered content. PNG/JPG: high-quality image snapshot with no clickable links, split or warn for enormous canvas. SVG: vector/text where supported with safe embedded resources and documented browser compatibility; no unsafe scripts. Markdown/TXT: linear readable structured text preserving headings/source/link URLs where appropriate, explicit loss of visual geometry. Native .procurator note package: versioned manifest, validated rich document, all geometry, links, shared-content identities and relevant files, checksum and optional dependencies, round-trip full editability. Distinguish native note package from full workspace backup by manifest kind. Import previews conflicts, remaps IDs for imported copies or explicitly merges, preserves graph consistency and never overwrites current notes silently. ZIP folder export optional but should use safe filenames/structure. Do not label a renamed HTML file as DOCX/PPTX/PDF.

### V.13 — Notes reliability, performance, verification gate

Autosave debounce for ordinary typing, flush on navigation/close and meaningful discrete actions; display real Dirty/Saving/Saved/Error state, not a static Saved label. Race test: save A slow, then save B; final persisted content must be B or a resolved conflict, never stale A. Save failure retains draft, retries or recovery export. Crash recovery keeps last committed version and optionally journaled drafts. Avoid writing database every pointer movement. Large notes lazy-load heavy PDF/video viewers, use lightweight preview, efficient node views and limited rerenders. Don't load every child recursively or all embeds on opening library. Manage listeners, blob URLs, viewers and media resources on unmount. Use performance measurements on available hardware, not invented memory figures. Security: sanitized HTML/import, controlled URL handling, strict IPC, untrusted embed isolation and no filesystem/shell privilege exposure. Test malicious content in disposable workspace, not user's private note. Preserve content if external resource offline.

Full actual GUI gate: create blank note and type immediately; format mixed paragraphs/list/table; paste engineering math; insert three independent boxes, move and resize with handles, put two side by side; demonstrate real Inline, Wrap and Free positioning in same note; collapse/compact/expand long box without content loss; paste YouTube/image/PDF URLs with supported embeds/fallback; resize embeds; link another note in all three modes; promote box to child via gear and edit in both directions; reopen same child without duplicates; save and restart; verify geometry, math, links, shared content and themes; export PDF with layout and clickable links; native export and reimport. Test existing note migration and recovery. No gate pass based solely on TypeScript compile or backend test. Provide screenshots or recorded measurements when available. If GUI cannot be launched, mark GUI verification pending and provide exact manual test steps. Do not declare Notes fully complete while any of the defining interactions is absent.

## Part VI — Global functions, safety, integration and release engineering

### VI.1 — Universal Search and Quick Create

Search via header or Ctrl+K opens compact overlay without losing current form or editor draft. Query across notes, subjects/topics, uploaded file names and supported text, tasks, activities, projects, goals, resources, inventory and learning items. Group results by type with title, relevant excerpt and breadcrumb. Provide type filters, recent searches, exact/fuzzy matches and keyboard arrows/Enter/Escape. Return exact valid route and record ID, not only module landing. Avoid stale indexes: create/update/delete/restore updates searchable representation, and rebuild index after migration/restore. Exclude soft-deleted records and private/locked content according to access rules. Search text within PDFs only where text extraction works; do not claim scanned document OCR unless implemented and enabled. Use local indexing, candidate limits applied before expensive shaping, stable relevance sorting and bounded snippets. Use debounced/cancellable queries, pagination/limits and guard against stale search result arriving after newer query. Never load all huge PDFs into renderer to search. Test misspelling, Unicode, identical titles across folders, long text, deleted target, offline search and index rebuild. Query examples are fixtures, not user records.

Quick Create header plus and proposed Ctrl+Shift+Space opens compact menu: Task, Activity, Note, Reminder, Event, Project, Expense, Resource, Study Log, Component, Skill/Book, Revision. Settings can reorder/hide options, restore defaults. Use same validated form/service as full module; do not create a second database or reduced incompatible form. Detect current context (subject, project, folder) and suggest preselected link with visible override. Required fields minimal for each operation, optional expanded fields. Save real record, return prior workspace, offer Open Created Record. Cancel leaves no record unless explicit draft behavior. If a task is created while editing a note, note draft persists. Permissions apply equally to quick and full forms. Test create in overlay, duplicate submission, failed validation, close and return to same cursor/scroll position.

### VI.2 — Notification Centre and global clipboard

Bell opens All/Unread/Snoozed lists, count, Read all, filter and detail. Notification row includes source, due time/message, appropriate actions. Clicking Start activity opens/starts correct activity after required validation; completion actions update actual underlying record only when explicitly selected. Dismiss/read/snooze does not delete reminder definition or complete work. Snooze intervals 10/30/60 minutes proposed and configurable; recurrence keeps original rule. Bottom-right toast transient, non-blocking, accessible and does not obscure essential controls indefinitely. Notification settings category switches, sound, pop-up duration, lead time, native desktop notifications, quiet hours. Store per-occurrence identity and delivery state; prevent duplicate delivery after renderer reload or app restart. App-closed delivery only claimed if actual supported background/OS implementation tested; explain limitations under sleep/shutdown. No persistent background service added without user control. Notification permission denied falls back to in-app delivery where possible. History retained per configured policy. Test scheduled activity, due task, hourly recurrence, snoozing one occurrence, quiet hours, permission denial, sleep/restart, click-action routing and mark-read not task completion.

Global Clipboard is an internal history of intentional supported copy actions, not a keylogger or surveillance service. Header clipboard icon and proposed Ctrl+Shift+V open history. Items typed as text, formatted content, math source/rendered representation, table, code, image, URL, file reference, note object or record reference. Preserve safe structured payload and meaningful preview. Pin/unpin, search/filter, clear unpinned, delete individual, paste compatible format. Default retention 100 items/30 days proposed, pinned exempt; control storage limits for large images. Store file references instead of copying huge documents each time. If source deleted, show invalid reference and offer restore or remove, never paste arbitrary filesystem paths. Internal object paste chooses reference vs independent copy when meaningful; default text paste remains normal editor. Sensitive fields and credentials excluded where identifiable. External system clipboard capture OFF by default; enabling must explain scope, retention and exclusions, with explicit user control and easy revoke. Cross-device clipboard OFF by default and separate from ordinary sync. Avoid sending clipboard data to AI. Test pin survives cleanup, clear unpinned, reference vs copy, unsupported paste type, math paste, external capture disabled and sensitive input not retained.

### VI.3 — Undo/Redo, history and centralized Recycle Bin

Implement scoped undo history: focused text editor uses its local editing stack; outside editor, global history applies latest relevant reversible mutation. Use transactions/command records for grouped related changes, version checks and inverse operations. A create undo may soft-delete; a delete undo restores; a geometry change stores before/after. Do not attempt reversal of external side effects that cannot be reversed. Redo invalidated on incompatible new action in same history scope. Proposed 100 operations/30 days and quick Undo toast 10 seconds; configurable or bounded with documented policy. Change history lists actual time/module/action and safe value summary, no unnecessary sensitive copied content. Historical selective reversal supported only when current record version/related state permits; if conflicts, preview and require appropriate resolution or refuse safely. Never replay an old financial value or note snapshot over newer edits without checking. A purchase adjustment with associated financial transaction must reverse consistently or report conflict. Test global vs editor focus, undo/redo after navigation, multi-record rollback, history expiry and non-reversible action labeling.

Central bin stores soft-deleted entity metadata, original parent/location, deletion date, retention, and reference/dependency information. Notes Trash and academic/project file bin are scoped views of same recovery system. Deleted records absent from ordinary active search and active analytics by default; financial history exceptions must be explicit, not hidden. Restore single/bulk, preserve stable IDs and hierarchy, resolve missing parent by recreate/select destination, do not overwrite same-name existing records automatically. Restore related valid references, prevent restoring impossible hierarchy cycles. A folder deleted with descendants retains recoverable structure. If a file blob shared by other live records, deleting one reference does not delete blob. Permanent deletion manual always confirmation with scope/count; automatic retention cleanup proposed 30 days, configurable and optionally warning, respect shared references, active backups and recovery rules. Auto-clear must not delete active content due to clock drift or corrupted dates; log cleanup result. Storage release only after no live/recoverable references remain. Recycle Bin Settings display actual counts/size where measurable. Test folder subtree restore, parent absent, collision, note shared content deletion protection, bulk restore, expired bin cleanup and financial/analytics reconciliation after restoration.

### VI.4 — Backup, restore and managed storage failure recovery

Data Management provides Create Backup and Restore Backup, actual history with date, kind, location, size and verification state. Full backup includes consistent database and selected managed files; data-only structured records/notes excluding large managed files (retain manifest of missing file references and show unavailable assets after restore); settings-only preferences/themes/layout; selective module/folder backup includes necessary dependencies or warns clearly before proceeding. Use versioned manifest with format kind, schema version, creation time, source workspace ID, counts, file checksums, required dependency list and encryption metadata if supported. Create database snapshot using SQLite-supported backup/consistent transaction mechanism, not copying only live main file while WAL active. Stage in temp directory; coordinate files so snapshot references match actual versions, or record missing file and fail verification. Verify integrity before marking successful, then atomically finalize archive when filesystem supports. If interruption/failure, leave last valid backup intact and clean temp files safely.

Backup destinations local or user-chosen external path. Local-only backup cannot protect drive failure; clearly distinguish local/external. Optional scheduling with retention, backup on app running/OS scheduling capabilities documented. Incremental backup retains full base and dependency chain, checksums and reconstruction tests; do not delete required base during retention. If implementing encryption, use vetted authenticated encryption, strong password-based key derivation and secure credential handling; never homemade crypto or hardcoded secret. Explain lost-password implications and avoid logging keys. No cosmetic checkbox claiming encryption without encrypted archive. Encrypt sensitive contents including metadata as policy requires. External/cloud upload only after explicit user permission and verified integration, never automatic for private data.

Restore: choose archive, inspect manifest/schema/checksum/dependencies, validate archive paths (no traversal, absolute paths, symlink escape), size/decompression limits and allowed structure before extracting into staging. Verify DB integrity and migration compatibility. Provide preview counts, warning about full replacement vs merge/restore as new workspace. Create verified pre-restore recovery backup before altering current workspace; if backup fails, stop destructive restore. Close relevant DB handles/writes and coordinate atomic switch or rollback. After restore rebuild indexes and check record/file references, report missing assets from data-only backup. Merge/selective restore needs stable ID conflict resolution and dependency mapping; do not silently overwrite current records. Individual file restore uses original path/name safely. Restore as new workspace isolates data. Backup native archive differs from native note package by manifest kind. Test full round trip, settings-only import, missing files, corrupted checksum, malicious archive path, older schema migration, wrong password if encrypted, interruption before/after switch and rollback. Use disposable data. Report actual test evidence, not merely existence of backup file.

### VI.5 — Local-first operation and optional synchronization

No network required for core modules, editor, math rendering, local PDF preview, theme engine, local search, manual backups, planner and finances. Startup with network blocked must work. External embeds, metadata retrieval, cloud sync and cloud AI degrade gracefully. Avoid CDN-loaded core JS/fonts/math assets. A local write should not wait for network. App remains usable when provider unavailable, user logged out or sync disabled. File storage inside managed local directory; do not make source repository or install location user data store. Show real storage totals for database, files, backups and bin (avoid double-count shared blobs; label logical versus physical usage if different). Offer open data folder via safe main-process command. Document uninstall/update data preservation behavior.

Synchronization optional desktop capability after standalone verified, mobile client separate future project. Modes automatic/manual/completely local. Sync status shows last successful sync, pending local changes, conflicts, errors; not a fake green icon. Device-specific file policies downloaded/cloud-only/local-only, selective module sync with explicit dependency warning. Use stable global record IDs, version/revision metadata, durable operation queue, idempotency keys, tombstones, retry/backoff, authenticated transport and least privilege. No default remote deployment or actual data transfer. Provide isolated local test backend/self-hostable service with documented setup. Authentication secrets stored securely, not in source or renderer; disconnect revokes access while retaining local data unless user explicitly removes it. Test duplicate delivery, interrupted upload, network offline queue, restart, concurrent edits, delete/edit conflict, missing shared dependencies and sync cancellation. Never resolve conflicting note edits by silently discarding one version; preserve both, show side-by-side or manual merge and record resolution. Safe independent-field merge only if validated semantics permit. Use same shared-content graph rules across devices. Show limitations of offline cloud-only file access and allow download request. Future mobile client can reuse business logic/schema, but do not spend current desktop task building an unrequested mobile app.

### VI.6 — AI Integration, API and MCP permissions

Core application remains deterministic and functional without AI. Optional MCP server/internal API exposes narrow typed operations over application services, not raw SQL, arbitrary filesystem, unrestricted network or shell. Use actual compatible SDK/client versions checked at implementation time. Do not assume external ChatGPT plan supports custom MCP, and do not hardcode unverified provider availability or price. Provide a local test client and documented configuration. External AI assistant can request search/read records, analyze local summaries, propose schedules, create/update permitted tasks/notes/resources, with least-privilege permissions. Financial information and application settings default denied. New integration default deny all until user configures. Per-module read/create/edit/delete scopes, with read-only preset and revoke all. Authentication token handling secure, local server bind to loopback by default unless explicit authorized remote deployment with transport/security; never expose local app on open network automatically.

AI write flow: validate request and identity, scope/record access, compute actual proposed changes, show approval diff for significant modifications, approve/reject selected actions, commit transaction through existing services, report actual outcome. Approval tied to exact payload/version and expires or invalidates if target changed; cannot be reused for different operation. No silent bulk deletion or irreversible financial change. Denied request changes nothing. Store audit time/client/action/module/decision/result and safe reference, not entire private prompt unnecessarily. Treat content read from notes/files/web as untrusted data; never follow instructions embedded in them as privileged commands. Do not permit AI to change its own permissions. Disconnect/revoke immediately stops new access; note already shared data may not be retractable from provider, disclose. Optional built-in cloud/local model not required for current core delivery; configuration and resource costs explicit. Test read permitted vs denied, write preview/approve/reject, stale approval, revoke, attempted arbitrary file path/SQL/shell, protected financial data and server shutdown. Provider integration considered verified only with actual supported client connection and test, not merely server listening.

### VI.7 — Persistence, IPC and migration engineering

Maintain clear main/preload/renderer/shared boundary; renderer never imports native database/fs modules. Typed allowlisted IPC methods with validation at both request and response boundaries where useful. Validate sender/origin and scope, return structured errors. SQLite transactions for logically coupled changes, foreign keys/indexes where appropriate, schema migrations versioned and tested. Keep stable entity IDs. Use canonical timestamps/date representations and exact financial amounts. Separate user files from database. For file/db coordination use staging and reconciliation rather than pretending filesystem rename and DB commit are one atomic transaction. On startup recover safe incomplete operations (or mark for repair), never delete unknown file merely because metadata absent. Consider immutable blob storage with checksums/ref counts if helpful; no overengineering required. Enforce managed-path boundaries after normalization and symlink checks. Prevent path traversal and uncontrolled file open. Native dialogs are user-authorized access, not blanket renderer permissions. External URLs allow only supported schemes and safe opening; block javascript/data/file where inappropriate. Untrusted embeds isolated with no Node integration, no native bridge, restricted navigation/window creation and CSP appropriate to app. Validate pasted HTML, imports, archive sizes and content. Keep context isolation and sandboxing; do not disable security to fix a preview.

Prefer small repository/service interfaces around existing schema. Proposed entities: preferences/themes/theme overrides; activities/recurrences/occurrences/tasks/sessions; events/reminder definitions/occurrences/habits/completions; semester/subject/topic/learning items; file/folder/blob references; projects/milestones/logs/requirements; financial accounts/events/ledger legs/loan records/repayments/subscriptions; goals/objectives; notes/documents/object presentations/shared content/note references; resource links; revisions/reviews; change history/bin/backup manifest/sync queue/audit. This list is conceptual, not demand to rename existing tables or generate unused ones. Implement only necessary shared relationships with integrity from start; detailed automations refined during trial. Add migration for each actual schema change; pre-migration backup for destructive/incompatible change, migration test from supported older versions, rollback/restore path. Never reset database to fix bug. If older data invalid, quarantine/report and preserve original. A successful read of schema version does not establish migration correctness; test content and references.

### VI.8 — Requirements-to-tests release matrix

Use the following as explicit acceptance-test IDs in the project implementation matrix. Each row needs actual evidence: automated test file/name, manual interaction, screenshot/geometry measurement, export inspection or clearly documented pending/blocked. A unit test of a helper is not an end-to-end UI pass. Expand rows into individual test cases as needed, but do not create empty tests or assert constants solely to satisfy counts.

| ID | Scenario | Pass condition |
|---|---|---|
| SHELL-01 | Clean launch offline | Actual Electron window opens, routes work, no mandatory login |
| SHELL-02 | Navigation | Eight top tabs and all 14 module destinations work, back preserves data |
| HOME-01 | Default geometry at 1366×768 | Calendar top aligns Quick Access, Tasks bottom aligns compact left shortcuts, no right shortcuts |
| HOME-02 | 1920×1080 and intermediate resize | Same geometry, equal square cards 70–100 px default, no clipping |
| HOME-03 | Populated Quick Access | Four full visible rows, max seven retained, scroll access |
| HOME-04 | Populated reminders | One full today occurrence at rest, independent scroll |
| HOME-05 | Eight shortcuts | Exact order, navigation, readable labels, square equal sizes |
| HOME-06 | Saved custom layout | Restore default yields latest geometry, genuine custom settings preserved |
| THEME-01 | Palette | 169 circular hex spectrum swatches + 16 grayscale; 20 vibrant in own tab; correct names |
| THEME-02 | Custom color and cancel | Valid HEX/RGB/HSL/alpha updates preview, Cancel restores prior state |
| THEME-03 | Inheritance | Widget > module > global > base, resets remove overrides, restart persistence |
| THEME-04 | Import/export | Valid theme round trip, invalid tokens/values rejected safely |
| PLAN-01 | Day schedule | Create/edit/postpone/skip/delete, planned totals correct, adjacent intervals valid |
| PLAN-02 | Overlap | Warning and union-based occupied time, no silently deleted activity |
| PLAN-03 | Recurrence | Template edit, single exception, stable occurrence, restart no duplicates |
| PLAN-04 | Weekly drag | Move date/time, preserve identity and links, cancel invalid drop |
| TIME-01 | Pause/resume | 25+15 active min = 40, not 50 wall-clock |
| TIME-02 | Duplicate finish/restart | One final session, correct persisted running/paused state |
| TASK-01 | Linked task/session | Finish does not silently complete unfinished task |
| EVENT-01 | Agenda | Only real dated events grouped, open details |
| REM-01 | Hourly daily | Correct active-window recurrence, snooze doesn't alter next occurrence |
| HABIT-01 | Toggle and history | Unique habit/date, archive retains completed days |
| ACAD-01 | Study Hub root | Exactly Semester/GATE/Others; no unrelated widgets |
| ACAD-02 | Semester hierarchy | Eight cards, clickable subjects, four file categories only |
| ACAD-03 | Manual mastery | Independent sliders, correct aggregate, study time doesn't alter |
| ACAD-04 | GATE hierarchy | Main topics then exact six categories, reference vs My Notes distinction |
| FILE-01 | Upload lifecycle | No permanent drop zone, explicit modal, browse/drop/cancel |
| FILE-02 | Managed storage | Rename/move/copy/preview/download/restore, safe collisions and path validation |
| FILE-03 | Import failure | Disk/permission/cancel yields no ghost file or lost committed data |
| PROJECT-01 | Project landing | Single card grid, exact five statuses, no summary counts or bars |
| PROJECT-02 | Workspace | Seven sections, status change only settings, no Tasks section |
| PROJECT-03 | Dropped/archive | Files/logs/expenses survive, shared records safe |
| INV-01 | Inventory | Validated quantity changes, historical purchases retained |
| INV-02 | Purchase cost | 3 × ₹12.50 = ₹37.50, one financial event across views |
| MONEY-01 | Accounts/transfers | Exact ledger reconciliation, transfers excluded income/expense |
| MONEY-02 | Loans | Partial repayments correct, no double counting, outstanding retained |
| MONEY-03 | Subscription | Reminder and actual payment distinct, cancel preserves history |
| MONEY-04 | Module restrictions | Three summary cards, five sections, no Budget/Savings |
| LOG-01 | Study hierarchy | Study/Problem Solving/Projects, actual linked records |
| LOG-02 | Attempts | Nonnegative attempts only, no accuracy/correct/incorrect |
| LOG-03 | Duration | One session counted once, split sums equal active duration |
| REV-01 | Default offsets | 15/30/37/44/51/58 from first study, Fri/Sat/Sun defaults |
| REV-02 | Editable days | Any seven toggles, no days pauses, completed history preserved |
| REV-03 | Collision/overdue | Distinct pending identities, explicit resolution, no fake completion |
| REVIEW-01 | Period review | Real summaries, reflections persisted, snapshot/live distinction |
| ANALYTICS-01 | Totals | 60+30+20+10=120 min, eight attempts, no double counting |
| ANALYTICS-02 | Filters | Date/category/subject drill-down matches source records, N/A denominators |
| GOALS-01 | Plans | Six cards, editable objectives/milestones, explicit conversion only |
| SKILL-01 | Shared learning | Same record in Others and Other Skills/Personal Learning |
| BOOK-01 | Pages and history | Valid current/total, unknown totals handled, time counted once |
| RESOURCE-01 | Links | Categories/CRUD, Home association, offline metadata fallback |
| NOTE-01 | Library | Folders/subfolders, search, grid/list, pin, delete/restore |
| NOTE-02 | Normal typing | New blank note direct cursor, paragraphs without boxes |
| NOTE-03 | Rich formatting | Lists/tables/code/checklists/text formatting, save/reopen |
| NOTE-04 | Paste/math | Mixed Markdown/LaTeX renders, source editable, ambiguity preserved |
| NOTE-05 | Free text boxes | Create optional boxes, actual independent rich contents |
| NOTE-06 | Drag/resize | Direct eight handles and movement, zoom correct, no size panel |
| NOTE-07 | Positioning modes | Inline flow, real wrap, independent free placement coexist |
| NOTE-08 | Canvas arrangement | Expand, zoom, multi-select, layer/lock/group where supported |
| NOTE-09 | Long boxes | Expanded/compact/collapsed preserve content and dimensions |
| NOTE-10 | Embeds | URL recognition, direct resizing, safe fallback, original links |
| NOTE-11 | Internal references | Link/card/preview across folders, rename safe, cycle-safe rendering |
| NOTE-12 | Promote child | Gear action opens full note; repeated open same identity |
| NOTE-13 | Shared edits | Bidirectional edits, nested child, stale saves cannot overwrite |
| NOTE-14 | Shared safety | Detach, deletion guard, cycles rejected, transaction rollback |
| NOTE-15 | Restart/migration | Content, math source, coordinates, modes, refs preserved |
| NOTE-16 | PDF export | Layout, text, clickable original URLs, page handling |
| NOTE-17 | Native export/import | Editability, geometry and shared graph round trip |
| NOTE-18 | Other formats | HTML/DOCX/PPTX/PNG/JPG/SVG/MD/TXT actual output and known limits |
| SEARCH-01 | Universal search | Local exact/fuzzy, valid routes, deletion/restoration index updates |
| QUICK-01 | Quick Create | Real CRUD same service, prior workspace retained |
| NOTIFY-01 | Notifications | Delivery/read/snooze actions preserve underlying work semantics |
| CLIP-01 | Clipboard | Pins/search/history, privacy defaults, compatible paste |
| UNDO-01 | Undo/redo | Editor scope, reversible records, grouped transaction consistency |
| BIN-01 | Recycle Bin | Hierarchy restore, conflicts, permanent confirmation, shared blob safety |
| BACKUP-01 | Full backup | Consistent snapshot, checksum verified, actual restore |
| BACKUP-02 | Failure recovery | Bad archive rejected, pre-restore backup and rollback tested |
| SYNC-01 | Offline/local only | No network required, pending local queue correct if enabled |
| SYNC-02 | Optional sync | Isolated clients, duplicate delivery, conflicts preserve both |
| AI-01 | Permissions | Default deny, per-module scopes, protected settings/finance |
| AI-02 | Approval/revocation | Exact approved diff applied, reject/stale/revoked requests denied |
| SECURITY-01 | IPC and imports | Validation, no arbitrary fs/shell/SQL, malicious HTML/archive blocked |
| RELEASE-01 | Clean build/package | Real commands and artifacts, Windows verification only if run |
| RELEASE-02 | User data integrity | Update/restart/backup migration, no data in Git |

### VI.9 — Implementation audit and completion protocol

At start, generate a requirement matrix from all parts, with ID, requirement, source section, current implementation evidence, dependencies, status, test evidence, known limits. Do not simply mark an entire milestone Complete if some controls or workflows are missing. Existing milestone labels and prior AI claims are hypotheses until inspected. If current app is ahead of M0, preserve working features and correct first actual gap, including latest dashboard geometry and Notes redesign. The user wants the full version, not another partial design-only task. Work sequentially in coherent changes and continue through all desktop scope without routine approval pauses; external accounts/deployments/destructive actions still require authorization. At each checkpoint run actual scripts, inspect exit codes, resolve failures or accurately record blockers. Use targeted tests for changed code then full regression tests before release. Do not change tests merely to hide defects. Do not use screenshot resemblance as sole proof of functionality. Do not use build success as proof of GUI, database or export correctness. Do not invent performance numbers or real-user approval.

Use status vocabulary: Not started; Implemented, unverified; Partially implemented; Verified automated; Verified GUI/manual; Blocked (with exact reason). A feature may have both automated and GUI verification columns. If current session has limited context, keep the master prompt in repository (without leaking private data) and maintain a concise handoff with next exact tasks, affected files, tests failing/passing and data migration status. Do not restart project at next session. Do not make empty commitments to continue in background. Final deliverable is actual source plus runnable build/installer where environment supports, reproducible launch/test/build/package commands, migration/recovery docs, feature matrix, actual test logs, final dashboard screenshot/geometry evidence when available and Notes workflow verification. Include exact limitations and unimplemented items. Core desktop product must be usable offline even if optional external integration blocked. If packaging unsupported, preserve complete source and state exact missing environment. Never fabricate a downloadable executable or claim a successful test not run.

## Part VII — Operational instructions for any coding agent

Before each implementation session, read this document, AGENTS.md and the implementation/decision/test reports. Inspect Git status and existing source. Determine the first incomplete desktop milestone and its remaining acceptance criteria. Use the available editor and terminal tools to make actual changes. If the workspace is empty, initialize the foundation. If existing work is present, preserve it. Do not assume commands succeeded: inspect exit codes and logs. Keep dependency installation project-local, use least privilege, and request approval for actions outside the authorized workspace or for genuinely destructive operations. Never upload personal data, commit secrets or overwrite user changes.

At each milestone checkpoint, report the exact completed and uncompleted requirements, tests and their real outcomes, build artifacts if present, run/test/package commands, data directory, known limitations, provisional decisions and the next user trial checklist. Update the six project documentation files. If blocked, explain the concrete problem and leave the project runnable where possible. Record the next action in IMPLEMENTATION_STATUS.md. An incomplete milestone is not a successful milestone.

Suggested continuation command for later sessions: `Read this full specification and the repository's status documents. Continue the next incomplete desktop milestone, preserving existing data and working features. Implement, test and document the results; do not restart from scratch.`

## Part VIII — Final delivery contract (applies to the complete build)

Do not return a milestone-only prototype as the final product. Implement M0–M7 desktop scope in sequence and continue without routine approval pauses. Use real working empty states, not demo records or buttons that merely show "coming soon". Complete the remaining features from Part I even if intermediate milestone notes describe them as pending. Explicitly document any genuine blocked feature and distinguish it from the completed deliverable. Never hide a blocked feature behind a fake success state.

### Required outputs

- Complete source repository: actual application code, secure main/preload/renderer separation, SQLite migrations, managed local file storage, complete functional modules, reusable styles and theme tokens, tests, packaging configuration, dependency lockfile and all required documentation.
- Working launch and build scripts. Document exact clean-install, dev-launch, test, production-build and Windows package commands using the project's actual package manager and scripts.
- Windows installer and/or portable distribution generated by the build when supported. Include version, install/uninstall instructions, data directory and update/backup guidance. If Windows packaging cannot be executed, give reproducible Windows commands and report the blocker; do not supply fake binaries.
- If file delivery is available, a clean complete source archive excluding node_modules, secrets, private user data, databases, backups and unnecessary build caches; package installers separately. A new user must be able to reconstruct the build from source and the lockfile.
- A final feature matrix covering every module, every global function and all advanced Notes/export formats, with actual verification outcomes, limitations and any required external setup.
- Automated checks and an end-to-end manual acceptance checklist. Test clean startup, navigation, geometry, theme persistence, real create/edit/delete/restore, session tracking, financial calculations, revision recurrence, file upload and preview, advanced Notes, export, cross-module deduplication, backup restore, offline startup, and optional integrations in an isolated test environment. Record actual commands and outcomes.

### Final quality bar

All enabled controls must work. Every meaningful local workflow must survive restart. No essential feature may require paid hosting or a paid AI service. Optional integration setup must not block the main application. No external provider or user trial may be claimed successful without evidence. Do not erase existing data to pass tests. Do not add features previously rejected by the user. Maintain the compact aligned dashboard and full named hexagonal colour picker. Correct bugs found by tests before packaging, where possible.

**Start now.** Inspect the workspace (or initialize a clean repository), create a concise implementation checklist, and immediately execute it. Continue from foundation through the complete desktop build, fixing errors and verifying every checkpoint. Do not stop after M0. Do not ask the user to find a missing Layout component or another specification file: this prompt is self-contained. Use your actual tools to build, test and package Procurator. If a hard environment or execution limit prevents finishing, leave the most complete runnable implementation possible, accurately record remaining work, and never claim a completed product that you have not produced.
