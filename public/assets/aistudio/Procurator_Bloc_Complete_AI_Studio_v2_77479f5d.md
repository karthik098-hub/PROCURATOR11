# Implement Bloc in the existing Procurator app

Act as the engineer responsible for this feature. Inspect the actual project, implement the changes, run tests and builds, and report results. A plan or static mockup alone is insufficient. Work inside the current app. Preserve existing data, routes, themes, timer state, file handling, sync and packaging. Use the supplied Home screenshot for visual context. Follow the current code wherever it differs from the screenshot. This is the consolidated specification, including editable HTML import, the AI-generation prompt and the updated Home shortcut. Implement it as a first-class feature across the entire application.

## 1. Naming and entry points

Add a connected-nodes icon and Bloc tab between Notes and Academics. Use the existing active accent, typography, compact spacing, borders and theme variables. Keep all tabs reachable through the existing overflow pattern. On Home, replace the fixed Notes shortcut tile in the bottom shortcut row (the leftmost tile in the screenshot) with **Bloc**, using the connected-nodes icon and the same dimensions, spacing, accent and hover behavior as the other tiles. Clicking it opens the Charts library. Keep the other bottom shortcuts and the Home dashboard arrangement unchanged. Preserve the existing Notes navigation tab, Notes records, global Create → New Note and configurable Notes Quick Access. Support Quick Access to a specific chart or Bloc itself and global Create → New Chart / Import Chart.

Bloc opens a page headed Charts. Follow the actual Notes library pattern for folders, search, sorting, list/grid, context menus and selection. Where Notes offers New Note, offer + New Chart. Place **Import Chart** and **Copy AI Prompt** beside it as specified in Section 7A. A Chart is one saved diagram. A Block is one item inside it. Use + Add Block inside the editor. Keep this distinct from statistical charts in Progress.

Show thumbnail, title, block and arrow counts, tags, modified time and favorite status. Support rename, move, duplicate, archive, trash and restore. Empty state should offer Create your first chart, Choose template, Import Chart and Copy AI Prompt. New Chart opens an editable blank canvas immediately with a selected title field and an obvious Add Block action. Do not seed demo charts in user data.

## 2. The interaction that must feel effortless

I want to draw A → B by selecting A first and B second, regardless of screen position, names or creation order.

- In Select mode, Shift-click two blocks in order. Show small numbered badges 1 and 2. Press C or use Connect A → B in the contextual toolbar. Preserve insertion order explicitly. If selection came from a rectangle, ask which is the origin. Never infer it from coordinates.
- In Connect mode, click or tap A. Highlight it and show “From A · Choose destination” with a preview arrow following the pointer. Click B to commit immediately. Clear the pending origin and remain ready for another pair. Escape or background click cancels a pending arrow. Escape again returns to Select. A drag that moves a block must never count as a click.
- Offer optional Chain mode for A → B → C and Branch mode for A → B, A → C. Show the current mode and a visible Done button. Clear pending state on chart change, deletion of the origin or mode change.
- Default to one directed arrow per ordered pair. Selecting an existing pair focuses its arrow. Allow intentional parallel signals via Add parallel arrow. Permit B → A independently and curve reciprocal arrows apart. Require an explicit self-loop action. Preserve feedback cycles.
- Support reverse, relabel, reconnect either end, delete, change color, weight, dash, arrowhead and straight, curved or right-angle routing. Offer ports on each side, draggable bend points and reset route. Terminate arrowheads at block boundaries. Keep labels legible and arrows attached during drag, resize, zoom, undo and reload.

## 3. Everyday editing

Use a compact header with breadcrumb, editable title, save status, Undo, Redo, 2D Diagram / 3D Space, Present and Export. Give the canvas most of the window. Use a collapsible left palette, a contextual right inspector, bottom zoom and Fit controls, and an optional minimap. On narrow screens use drawers, pinch zoom and tap controls. Preserve the global activity timer.

Double-click empty space to create at that world position. Add Block creates at viewport center. Start typing immediately. Support rectangles, rounded blocks, decisions, circles, summing junctions with plus/minus input signs, branch points, text, pictures and equations using the existing math renderer. Allow title, description, color, icon, tags, dimensions, border and linked items. Wrap text without clipping. Offer a compact title-only view.

Allow unrestricted dragging in all directions, multi-select, group movement, resizing, copy/paste, duplicate, lock, align, distribute, optional snap and guides, pan, zoom to pointer, fit selection and full screen. Keep manual positions until explicitly changed. Provide undoable auto-layout with preview for horizontal flow, vertical hierarchy and radial mind map. Respect locked nodes. Preserve internal arrows when duplicating a selection and remap IDs. One drag equals one undo step. Deleting a block removes incident arrows atomically. Undo restores their labels, geometry and links.

Use keyboard focus indicators and a searchable list of blocks and connections for keyboard navigation. Support Enter to edit, Delete, Ctrl+Z, Ctrl+Shift+Z and Escape. Keep shortcuts local and inactive when editing text or equations.

## 4. A real interactive 3D space

Both views use one chart, one set of block IDs and one set of arrows. Every block becomes a sphere, including isolated blocks. Render directional connections and visible arrowheads outside the destination sphere. Keep independent 2D and 3D positions and cameras. Switching views should retain selection and never rearrange my 2D work.

For each block collect unique other block IDs touching it in either direction. Exclude self, workspace links and parallel duplicates. A → B plus B → A counts as one neighbor each. Use radius = 6 + 4 × sqrt(uniqueNeighborCount) in scene units. Provide a legend and show exact unique neighbors, incoming arrows and outgoing arrows on hover or tap. Update affected sizes immediately on edits and undo. Optional size modes include incoming only, outgoing only and uniform. Default to unique neighbors. Filtering should preserve full-chart sizes unless I explicitly request recalculation.

Seed initial positions from the 2D layout with depth separation. Use collision avoidance based on actual radii. Stop simulation when settled. Support orbit, pan, zoom, drag on a camera-facing plane, depth adjustment, pin/unpin, focus, fit and reset camera. Save manually moved positions. Clicking a sphere highlights direct neighbors and dims unrelated items. Offer one to three hops, upstream/downstream filters and Open in 2D. Avoid label overlap by prioritizing selected and nearby labels.

Lazy-load 3D only when opened. Use the installed compatible stack or consider Three.js with orbit controls and a local force layout. Reuse geometry, cap pixel ratio, limit labels, pause when hidden and dispose GPU resources and listeners on exit. Provide low-detail mode for integrated graphics. If WebGL fails, preserve edits and offer a working 2D view.

## 5. Connect Bloc to the rest of Procurator

Implement reusable Link existing and Create linked chart actions on Notes, Academics subjects/units and Projects/milestones. Extend the same picker to tasks, resources, other charts and other supported records. Allow links to a whole chart or a specific block. Search by title and show parent paths to distinguish duplicates. Use stable typed IDs and the existing route system.

- Notes should support an inline preview card with Open Chart and Focus Block. Updates should reflect the current saved chart. Avoid running a 3D renderer inside every note.
- Academics should show related charts for each subject and unit. Projects should show charts under linked materials. Creating there automatically adds a backlink.
- In Bloc, show linked records on the selected block or chart. Open the exact target and support Back to the previous selection and zoom. Resolve names on display. Renaming or moving must preserve links.
- Unlink removes only the relationship. Trashed targets show an unavailable state with restore or relink when permitted. Never delete a linked note, project or academic record with its chart. Respect existing workspace permissions. Exclude locked and Safe Notes content from indexing, previews and exports.
- Include chart titles and accessible block titles in global search. Selecting a block result opens the chart and centers it.

### Integrate throughout the existing application

Audit every place that registers workspace modules, resource types, entity links, routes, navigation commands, shortcuts, create menus, settings, recent items and search. Register Bloc with shared abstractions and extend the affected modules using current conventions. Include chart and block deep links, breadcrumbs, navigation history and Quick Access usage tracking. Make charts appear in relevant recent-item lists and resource pickers with a connected-nodes icon and an Open in Bloc action. Where a chart is created or imported from another module or linked-item picker, retain that parent context and optionally establish the link after the import preview is approved.

If an HTML file is uploaded to Notes, Academics, Projects or Resources, retain normal file viewing and storage. Detect compatible Bloc metadata safely and offer Import as editable Bloc chart in the existing file actions and viewer. Never silently convert, delete, overwrite or move the original uploaded file. Link the new chart to the originating record with the user's approval. For unrelated HTML, retain normal file handling. Ensure notes with HTML, PDFs, embedded media, links, Safe Notes restrictions and file-opening behavior continue to work.

Review Home, global navigation, responsive desktop and web layouts, settings and themes, global search, backup/restore, existing sync, trash and recovery, notifications and Activity Log integration where applicable. Allow timing work on a chart using the current activity system and the existing activity categories or supported custom categories. Preserve the running timer through editor navigation and import. Do not duplicate progress, create competing databases, add unrelated notification jobs or hard-code changes to existing user categories. Follow existing module permissions and honor the offline-first design. Test the entire app for regressions.

Example workflow to test end to end — Open Academics → Control Systems → New Chart. Create a feedback loop. Link its controller to a derivation in Notes and the whole chart to a hardware project. From Notes open the exact controller, switch to 3D and return to the identical 2D layout.

## 6. Export and import

Build a real Export dialog showing format, preview, scope, background, scale, margin, title, legend and privacy settings as applicable. Default to entire chart, including offscreen items. Compute bounds including arrowheads, bends, labels, equations and pictures. Also offer selection and visible viewport. Hide editing handles and toolbars. Use native Save As through the approved desktop bridge and browser downloads in web preview. Handle cancellation and errors honestly.

- PNG, JPEG and WebP with 1×, 2× and 4× resolution. Offer transparency for supported formats. Guard against excessive bitmap sizes and offer tiling.
- SVG with vector shapes, paths and readable labels. PDF with portrait/landscape, A4/A3, fit-to-page and tiled printing. Preserve vectors where possible.
- Versioned .bloc.json for editable round trips including layout, ports, styles, groups, 3D state and embedded approved assets. Validate schema, limits and references before import. Import into a new chart with remapped IDs. Never overwrite existing data silently.
- CSV tables for blocks and arrows, Mermaid flowchart text, Graphviz DOT and editable draw.io XML. Escape labels for each target, protect spreadsheet cells against formula interpretation and explain any loss of styling or layout before export. Use separate format adapters for future extensions.
- 3D PNG snapshot, offline editable 2D HTML and standalone interactive 3D HTML as specified below. Both compatible HTML variants must be importable as fully editable charts. Only display options with working implementations. Report any missing formats explicitly.

## 7. Mandatory offline 3D HTML

Export a single portable .html file. I must be able to copy just that file to another laptop, disconnect the internet, double-click it and explore the chart without Procurator or a local server.

Build a dedicated read-only browser viewer as a self-contained bundle with inline CSS, JavaScript, graph data, local assets and required license notices. Embed authoritative portable editable chart data using Section 7A so that later import into Procurator reconstructs native editable blocks and connections. Avoid CDN calls, separate chunks, external fonts, fetch, runtime module imports and Electron APIs. Preserve sphere sizing, colors, arrows, coordinates and starting camera. Include orbit, zoom, pan, search, focus, neighbor highlighting, details, legend, fit, reset and a usable embedded 2D fallback. Provide a light/dark switch.

Export visible titles and arrow labels by default. Descriptions and approved images require explicit inclusion. Show a summary before saving. Strip local paths, workspace IDs, private references, credentials and hidden metadata. Remap viewer IDs. Never embed linked documents automatically. Encode untrusted data safely, including closing script tags, render text as text, sanitize supported markup and disable executable URLs. Never execute imported HTML in the privileged app. Verify the exported file under file:// with networking disabled, including Unicode, Tamil, equations and labels containing HTML-like text.

## 7A. Editable HTML import and AI interoperability

I want to ask any AI assistant to prepare a Bloc chart about a subject, download the HTML it creates and import that file into Procurator. After import every block, arrow, label, color and supported position must be editable exactly like a chart created manually.

### Import controls and workflow

Place three actions together on the Charts library header, with responsive wrapping on narrow windows.

- **+ New Chart** — create a blank chart or start from a template.
- **Import Chart** — choose HTML (.html, .htm) or the native .bloc.json format. Accept drag-and-drop of these files onto the Charts library and offer Paste Chart HTML for AI responses containing HTML source. Optionally support additional structured formats through the same adapter interface.
- **Copy AI Prompt** — placed immediately beside New Chart, with a copy icon and a tooltip explaining that it helps other AI assistants generate compatible editable HTML. Include the button in the empty state and New Chart dialog too. Keep it available when the library is populated.

On Import Chart, read the selected file as text through the existing authorized file picker or web upload. Display a safe native preview with the chart title, number of blocks, number of directional arrows, groups, validation warnings and any information that will be lost. Let me change the title, destination chart folder and permitted links before Import as editable chart. Allow cancel with no database changes. A valid import creates a new chart with fresh local identifiers and opens it in the native 2D editor. Provide a direct switch to 3D and actions to link the new chart to other workspace items.

Reconstruct actual editable blocks, edges, positions, labels, shapes, styles and supported metadata from structured chart data. Use the same domain model, commands, save pipeline, inspector, links, undo/redo and 3D renderer used by manually created charts. The imported file should be treated as a source document. Subsequent edits are saved to the native chart, and Export → Editable HTML generates a new portable file. Do not depend on the original file path.

### Official portable Bloc HTML format, version 1

Implement a documented public interchange specification that is independent of internal SQLite table names, Electron IPC and any particular rendering library. All accepted native editable JSON files and editable HTML files use the same versioned portable chart schema. Maintain one authoritative schema in source code, for example with the existing Zod or JSON Schema tooling. Generate the Copy AI Prompt text, the public format reference, sample files and importer validation from the same contract so they cannot drift from one another.

A compatible HTML document contains exactly one inert JSON data element:

```html
<script id="procurator-bloc-data" type="application/json">
{
  "format": "procurator-bloc",
  "schemaVersion": 1,
  "chart": {
    "title": "Basic Signal Processing",
    "description": "A simple directed signal chain.",
    "blocks": [
      {
        "id": "input",
        "title": "Input",
        "description": "Original signal x(t)",
        "shape": "rounded",
        "x": 60, "y": 100, "width": 160, "height": 76,
        "color": "#2563EB"
      },
      {
        "id": "filter",
        "title": "Filter",
        "shape": "rectangle",
        "x": 300, "y": 100, "width": 160, "height": 76,
        "color": "#0D9488"
      },
      {
        "id": "output",
        "title": "Output",
        "shape": "rounded",
        "x": 540, "y": 100, "width": 160, "height": 76,
        "color": "#7C3AED"
      }
    ],
    "edges": [
      {"id": "e1", "source": "input", "target": "filter", "label": "x(t)"},
      {"id": "e2", "source": "filter", "target": "output", "label": "y(t)"}
    ]
  }
}
</script>
```

The JSON alone, without the surrounding script tags, is also a valid native .bloc.json import. This example is the required minimum interoperable format. Implement these field names and meanings exactly.

- The top level requires format = "procurator-bloc", schemaVersion = 1, and chart. The chart requires a nonempty title, blocks array and edges array. Description and tags are optional. Empty arrays are valid for a blank chart.
- Each block requires a unique nonempty string id within the file, a title and finite x and y values in 2D CSS-pixel world coordinates measured at its top-left corner. Negative coordinates are valid. Width and height are finite positive numbers. If omitted, use 160 and 76. Shape defaults to "rounded". Support "rectangle", "rounded", "circle", "decision", "sum", "branch", "text", "equation" and "image". The optional color is a hex RGB string. Optional description, latex, tags and locked flag are typed and validated.
- Each edge requires its own unique string id, source and target, both of which must refer to existing block IDs in this file. The direction is always source → target. Optional label defaults to an empty string. Support reciprocal edges, deliberate self-loops and parallel edges. Each separate edge retains its own identity. Optional color, positive width, line ("solid" or "dashed"), route ("straight", "curved" or "orthogonal"), sourcePort and targetPort (document valid names and defaults), and bendPoints (ordered pairs of finite x/y coordinates) preserve supported visual styling. Use directed arrowheads by default.
- Support optional block position3D with finite x, y, z numbers and a pinned flag. If missing, initialize from 2D positions. Derive sphere radii from the actual imported connections, using Section 4 and ignoring arbitrary sphere-size values supplied by external AI.
- Document optional chart-level groups, presentation order, camera and view settings, and embedded approved assets. Define and validate their precise portable types and references in the schema. For an image block, accept only a supported embedded image with an explicit assetId reference. Invalid or absent optional image data gets a clearly marked placeholder. Keep the base example usable without any optional features.
- Define portable metadata for all additional supported native features, including arrow routing, internal subchart references and the properties required for an accurate editable export/import round trip. Explicitly exclude local filesystem paths, credentials, workspace record IDs, hidden content and privileged settings from external HTML. Re-establish workspace links in the local app. Native backup/export behavior must still respect its own permission and privacy rules.
- Publish a complete in-app Format Guide with required fields, optional fields, valid enums, defaults, size limits, reference rules and a downloadable known-good minimal HTML sample. Version all compatible extensions. Reject unsupported newer major schema versions with a useful explanation. Use explicit migrations for supported older versions.
- Preserve supported fields and report unsupported optional fields. Never silently discard missing blocks or invalid edge endpoints. Present an actionable error with the field path and offending value, and let me retry corrected content. Require explicit confirmation before importing a repaired version with intentionally removed invalid connections.

The HTML body may contain an offline SVG/HTML rendering of the diagram, a native Bloc 3D viewer, or both. The data element is the authoritative editable chart. The importer must not derive core graph structure from CSS coordinates or SVG path directions when valid data is available. Use the native renderer for the imported preview and editing. AI-generated diagrams should still be readable when opened directly in a normal browser.

### Exact content for the Copy AI Prompt feature

The actual clipboard text must be self-contained and usable in a fresh conversation with an AI that has never heard of Procurator. It must include the complete current public schema, supported values and a minimal known-good example, taken from the same source as the importer. Make the copied text easy to customize using a Topic / Requirements placeholder. Also offer an optional prompt builder where I can type topic, detail level (overview, standard or detailed), preferred diagram type and language, and then copy the filled prompt. Copying requires no account, AI API or network request.

Implement the following wording as the base of the clipboard template. Inject the actual complete format reference and a valid example at the indicated location before copying; never leave those technical placeholders unresolved.

```text
Create an original, editable block diagram for Procurator's Bloc Charts feature.

TOPIC AND REQUIREMENTS:
[Replace this line with my topic, notes, textbook excerpt, project requirements, or other content.]

Create a clear, accurate and connected diagram. Use distinct blocks with meaningful short titles, optional detailed descriptions, correctly directed arrows and labels where needed. Distinguish primary flow, branching, dependencies and feedback. Avoid inventing facts. Use enough space between blocks for readable titles and arrows. Preserve meaningful cycles and signal directions. Use the requested language and keep Unicode intact.

Return one complete downloadable HTML file, named descriptively with the .html extension. The file must open offline in an ordinary browser. Include a readable 2D visualization (SVG is fine) and the complete editable graph as valid JSON inside exactly one element with this opening tag:
<script id="procurator-bloc-data" type="application/json">

Close the data element normally. Do not execute the JSON as JavaScript. Escape literal less-than characters in JSON strings as Unicode escape sequences so text cannot prematurely close the script element. Use strict JSON without trailing commas or comments.

Follow the portable Procurator Bloc format and example below exactly. The graph data is the source of truth. Each block must have a unique ID, a title and finite 2D coordinates. Every directional connection must have its own ID and refer to existing block IDs using source and target. Keep block titles, descriptions, labels, arrow directions, colors and positions consistent between the visible diagram and the embedded JSON. Use supported shapes, defaults and styles only. Optional 3D coordinates may be provided. Procurator calculates sphere radii from unique connected neighbors after import, so do not hard-code sphere sizes.

Use no external scripts, remote images, CDN libraries, network calls, embedded executable URLs, hidden tracking, or local system paths. Do not include workspace IDs, credentials or private references. The diagram must remain usable when offline. A static offline SVG preview is sufficient because Procurator will produce its own editable 2D and interactive 3D views using the graph data.

[Automatically insert the complete supported schema reference and a working HTML example here.]

Before delivering the HTML, verify that the JSON parses, every block and edge ID is unique, every edge endpoint exists, positions and sizes are valid, no required field is missing and the visible diagram matches the graph. If file creation is available, attach the complete HTML file. Otherwise return a single complete HTML code block that I can save as an .html file. Do not return an explanation or a screenshot as the only deliverable.
```

Show Copy successful only after the clipboard action actually succeeds. Offer Select and Copy text if clipboard permissions fail. Add a small Format Guide action and a way to view the exact prompt. Exclude private workspace data from the prompt unless I explicitly choose content to include. Use this feature wherever a chart can be created, including linked-chart creation in Notes, Academics and Projects. Optionally add a global Create → Import Chart entry point.

### Existing HTML files from other AI tools

If no valid Bloc data element exists, detect explicitly supported structured content without running the HTML. Offer a best-effort editable conversion for recognized embedded Mermaid flowchart text, or SVG/HTML elements with a documented block ID and explicit source/target attributes. Convert through deterministic, allowlisted parsers and show a preview of the extracted blocks and directions. Ask the user to resolve ambiguous directions or missing relationships before committing. Clearly identify unsupported styles or content.

HTML is a general-purpose document format. An arbitrary webpage, a screenshot of a chart, a canvas drawing, or JavaScript-generated content may lack recoverable graph data. In those cases, explain why reliable editable reconstruction is unavailable. Allow the original file to be attached as a reference using the existing safe file viewer if appropriate, or offer a Copy AI Prompt action with re-export instructions. Do not claim such files were converted into editable charts.

### Security, persistence and round-trip fidelity

Treat every HTML and JSON import as untrusted data. Use a non-executing parser with resource loading disabled to locate and extract only the inert application/json element. Never inject imported HTML into the main renderer, execute its scripts, evaluate inline handlers, navigate to embedded URLs, create a privileged iframe, or attempt to load remote assets.

Apply size, depth, array-length, string-length, coordinate and decoded asset limits before creating database records. Establish explicit documented defaults that support at least 500 blocks and 1,000 edges. Reject malformed JSON, duplicate data elements, duplicated IDs, prototype-pollution keys, unsupported versions, invalid endpoints and executable asset formats. Validate allowed colors, shapes and style values. Render titles and descriptions as text and sanitize permitted rich content and equations with the existing safe renderers. Strip executable URLs and do not import local absolute paths or access arbitrary files. Do not trust external IDs as local record IDs.

Perform the import in a single transaction with consistent ID remapping for blocks, arrows and any supported internal references. Save new assets using the existing managed asset store. A failed import leaves the existing database and files unchanged. Include imported charts in the normal trash, backup, restore, indexing, sync and revision workflows.

Offer both Export → **Editable HTML (2D)** and Export → **Interactive 3D HTML**. Both contain the same valid portable graph data, consistent with the standalone viewer privacy settings in Section 7. Both can be re-imported as native editable charts. A native editable HTML export should preserve visual fields and settings to the extent chosen by the user; a public presentation export may omit private descriptions, images and links. Make those differences visible in the export dialog. Read-only viewing in a browser remains compatible with full chart editing after importing into Procurator.

Test AI-generated external HTML as well as exported HTML. Import the example into an empty library and into one with conflicting IDs. Modify positions, titles, arrows and colors, open the 3D view, close and reopen the app, export and re-import the new HTML. The newly imported chart must preserve the updated supported content, remain independent of the original chart and use fresh local IDs. Test malformed and malicious HTML, duplicate data elements, missing blocks, unsupported versions, invalid assets, Unicode and content with closing script tags. Verify zero code execution, zero network requests and no unintended record or file changes during failed or canceled imports.

## 8. Advanced study and engineering features

- Add reusable templates for feedback control, communication systems, signal processing, project dependencies and mind maps. Allow Save as template with private links stripped.
- For the control template use Reference → Summing junction → Controller → Plant → Output, with Output → Sensor → negative summing input. Label the positive reference input and negative feedback input. Include editable G(s) and H(s) labels. Treat the diagram as a visual model without claiming simulation.
- Add Trace Path to highlight a shortest directed path between two ordered blocks. Handle cycles with a visited set and show when no directed path exists. Find isolated blocks and feedback loops. Treat loops as information, since feedback is intentional.
- Add subcharts with breadcrumbs. A block can open a more detailed chart. Prevent endless recursive previews.
- Add Presentation mode. Begin with the complete chart, then focus on one block, reveal its incoming and outgoing connections and advance along a chosen branch. Offer manual ordering, Previous, Next and Overview. Avoid infinite traversal around feedback loops.
- Add Recall mode to hide selected labels, reveal answers one at a time and reset without modifying the saved diagram.

## 9. Implementation and reliability

Inspect package manifests, Notes, routing, theme tokens, persistence, preload, IPC, migrations, search, backups and existing sync before choosing dependencies. Prefer existing libraries. If compatible, consider React Flow for 2D and Three.js for 3D. Keep the domain model independent of either renderer. Do not rebuild the app shell or replace the current database.

Maintain chart metadata, blocks, edges, groups, typed links, assets and view state. Scope edges to their own chart. Store stable IDs, timestamps and revision numbers. Derive neighbor counts from adjacency sets. Validate inputs at persistence boundaries. Use transactional, versioned migrations following the existing database conventions. Test both fresh and upgraded databases on disposable copies. Do not reset user data or change unrelated startup logic.

Use one shared command layer for edits from either view. Autosave after a short debounce, flush pending edits on navigation and desktop close, serialize writes and prevent stale saves from overwriting newer edits. Show Saving, Saved or Save failed with Retry. Keep unsaved edits recoverable. Add manual snapshots and restore as a copy. Include Bloc in existing backup and restore flows. Where sync exists, preserve concurrent edits as recoverable copies on conflict. Never silently enable cloud storage.

Keep desktop privileges isolated behind narrow validated APIs. Use the existing browser persistence adapter for AI Studio preview where available. Clearly distinguish browser-only verification from packaged Windows testing. No always-running background service. No paid API or internet dependency for editing, viewing or exporting.

## 10. Completion checks

Implement in working increments, continuing through all sections. Start with persistence, navigation, the Home shortcut and ordered arrows, then workspace links, the portable schema, editable HTML import, Copy AI Prompt, 3D, offline HTML exports, other exports and advanced features. Run the actual project checks after each stage.

1. Create B before A and place A to the right of B. Select A then B and verify A → B. Reverse selection and verify B → A. Test cancellation, touch, drag, chain and branch.
2. Create A → B, A → C, D → A, B → A and isolated E. Unique neighbor counts must be A=3, B=1, C=1, D=1, E=0. A has two incoming and two outgoing arrows. Remove A → B. A still has three neighbors because B → A remains. Remove B → A and A drops to two. Undo and verify both views.
3. Move blocks in 2D and spheres in 3D. Restart and verify independent coordinates, labels, routes, camera and links. Duplicate a chart and ensure editing the copy leaves the original intact.
4. Test bidirectional navigation, rename, trash, restore, access restrictions, save failure and recovery. Keep an existing activity timer running through navigation.
5. Open every exported format in a suitable reader where available. Round-trip editable JSON. Verify offline HTML with the app closed and network blocked. Confirm no private content, broken assets or external requests.
6. Exercise 500 blocks and 1,000 arrows. Record measured responsiveness and memory behavior across repeated view switches. Test narrow screens, custom themes, keyboard control and unavailable WebGL.
7. Run type checks, tests, production build and available desktop packaging checks. Verify app startup against old and new data. If Windows is unavailable, give exact project-specific Windows verification commands and mark those tests unverified.

8. Check Home at the screenshot layout and smaller widths. The bottom Notes tile is now Bloc. The existing Notes tab and notes data remain intact. Confirm navigation, quick creation, chart-specific Quick Access, linked-record pickers, recent items, activity timing, search, file viewer and the other shortcut tiles work.
9. Copy the AI prompt and check that it contains the current complete import contract, a valid standalone HTML example and the topic placeholder. Confirm it contains no unresolved technical placeholders or private workspace data. Use a fixture representing the output of a separate AI and import it through the file picker, paste action and drag-and-drop. Edit the native chart, switch to 3D, link to a note and project, reopen the app, export editable 2D and interactive 3D HTML and re-import both. Verify supported graph data, positions, directions, colors and labels survive. Verify that an arbitrary unsupported HTML file receives an honest explanation and an opportunity to re-export using the copied prompt.
10. Test HTML import security and rollback with hostile scripts and event handlers, duplicate JSON elements, malformed data, missing destinations, very large inputs and canceled imports. Ensure no scripts run, no network resources load, no privileged APIs are exposed and no partial records or assets remain. Test Unicode, Tamil, equations and labels containing markup-like text. Run the shared importer contract tests on every supported runtime.

Finish with a concise report listing changed files, migrations, dependencies, supported formats, the portable schema version, Copy AI Prompt location, tests actually run, failures, unverified items and a short walkthrough. Never claim a feature passed because its UI exists.
