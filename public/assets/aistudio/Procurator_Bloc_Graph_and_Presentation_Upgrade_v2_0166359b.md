# Procurator Bloc — Graph, Multiple Arrows, Hand Tool and Presentation Upgrade

Implement this upgrade in the current working Procurator repository. The existing Bloc feature is already present. Use the attached screenshot of the current 3D Space and inspect the actual implementation of the 2D editor, 3D renderer, shared chart model, presentation mode and import/export adapters before editing.

Retain every existing chart, block ID, position, arrow, label, workspace link, theme, import/export format, shortcut and database record. Preserve the existing Bloc library, Copy AI Prompt, valid editable HTML imports and standalone offline HTML exports. Implement the requested improvements within the current architecture. Do not rebuild the app or replace the existing database. Finish with working features and verification.

## 1. Redesign 3D Space with a clean knowledge-graph appearance

Use Obsidian's general knowledge-graph approach as inspiration, while keeping a visually distinct design consistent with Procurator. The current screenshot has glossy shaded spheres, a visible floor grid, rectangular label backgrounds and very dim unrelated nodes. I want a clean network floating in open space, with clearly readable connections and simple round nodes.

### Default appearance

- Keep the interactive three-dimensional camera, depth and independent 3D coordinates. Use smooth circular or spherical nodes with matte colors and subtle depth cues. Reduce reflections, metallic shine, strong highlights and heavy shadows. Default to a nearly flat, readable node material with mild shading.
- Use the current theme's canvas background. In dark mode, use a nearly black or deep charcoal canvas with clear contrast. In light mode, use white or a softly tinted light canvas with dark graph labels. Respect custom themes and accent colors.
- Hide the floor grid by default. Provide a Grid toggle for anyone who wants a spatial reference. Keep axes and other 3D guides hidden unless enabled.
- Use clean, small text labels near nodes, with subtle contrast outlines only when necessary. Remove the default rectangular label background. Preserve optional full detail cards for hover, focus and keyboard selection. Support font size, label density, always show labels, show nearby labels and show on hover.
- Keep everyday nodes and edges visible at a useful contrast. When highlighting a selected node and its neighborhood, dim other items moderately. Do not make unrelated nodes nearly invisible as in the screenshot. Make the dimming strength adjustable.
- Render thin, clean lines with unobtrusive but visible directional arrowheads. Use consistent arrow colors and importance thickness in 2D and 3D. Support a toggle to show arrow labels. Highlight direction without using excessive glow.
- On hover, temporarily ring the node and highlight its connected arrows. On selection, highlight direct neighbors and display incoming/outgoing counts and the unique neighbor count. Keep other branches recognizable. Provide an option to extend the highlight by one, two or three hops.
- Use the current block colors consistently. Add optional coloring by group, tag or connection count, with a legend. Do not overwrite the saved block colors when changing a view-only coloring scheme.

### Node sizing and layout

Keep the existing unique-neighbor rule. Every distinct other block connected by an incoming or outgoing edge counts once, even if multiple arrows connect that pair. Bidirectional edges and self-loops must not inflate degree. Preserve isolated nodes.

Use the existing radius rule or its equivalent, 6 + 4 × sqrt(uniqueNeighborCount), with a user-adjustable global Node Size multiplier. A node with ten different neighbors should be larger than one with two. Allow optional uniform size, incoming-neighbor size and outgoing-neighbor size modes. Preserve all counts and sizes when filtering unless the user enables recalculation for visible nodes.

Add graph layout controls for repulsion, attraction, link distance, center gravity, collision padding and simulation strength. Keep node radius and connection importance independent. Link importance may optionally influence attraction, but is off by default. Reuse the current force-layout engine or add a compatible local one. Keep manually pinned nodes fixed. Allow Pause Layout, Resume Layout, Relax Layout and Reset Layout with preview. Never automatically reset an established manual 3D layout on opening a chart.

Add smooth orbit, mouse-wheel zoom, camera pan, fit all, focus selection, reset camera and optional orthographic projection. Provide a Center Selected and Follow Selected action. Allow drag-to-move nodes and easy pinning with a clear distinction between moving a node and moving the camera. Provide a full-screen graph and a Flat Network mode that places the graph in a plane while retaining network styling and filtering. The Flat Network layout must not overwrite the saved block diagram or 3D coordinates.

Create a collapsible Graph Settings panel with the most useful controls visible and optional details below. Include node size, connection width, label density, dimming, colors, grid and force controls. Save preferences per chart or as a global default. Keep the current 2D block diagram separate from Flat Network and 3D Space.

Maintain good performance on the user's Windows laptop with integrated graphics. Reuse geometry and materials, batch edges where appropriate, limit label work, cap pixel ratio, stop the simulation after settling, stop background rendering when hidden and dispose resources after navigation. Preserve a usable 2D fallback when WebGL is unavailable.

## 2. Multiple arrow options

I need multiple distinct relationships between the same blocks, different arrowhead and line types, and a fast way to create several connections.

### Arrow creation modes

Expand the existing Connect action into a compact toolbar or dropdown. Preserve first-selected origin and second-selected destination.

- Single: select A, then B, creating A → B.
- Parallel: select A and B and explicitly add another independent A → B arrow even when the pair already has an arrow.
- Reverse: add B → A while preserving the existing A → B.
- Bidirectional: show one arrow with arrowheads at both ends when the relationship is genuinely mutual. Internally model its traversability in both directions without duplicating the visible edge. Preserve the distinction between this and two individually editable directed arrows.
- Chain: select A, B, C and D in order to create A → B → C → D.
- Branch: select A first and several destinations B, C and D, creating A → B, A → C and A → D.
- Merge: select several sources A, B and C, confirm them, then select D, creating A → D, B → D and C → D.
- Feedback: create a directed return connection with curved or orthogonal routing that avoids overlapping the forward path.
- Self-loop: deliberate contextual action on a single block, with visible loop geometry.

Use clear origin/destination highlighting, preview arrows and a Done / Cancel action in batch modes. Commit each confirmed batch as one undoable operation. Escape cancels an unfinished connection. Keep the existing default single-arrow duplicate behavior, and make adding duplicates an explicit intentional action. Do not accidentally create arrows when dragging or panning.

### Arrow inspector and toolbar

Each arrow must have an independent stable identifier, direction, editable label, optional longer explanation and optional type/relationship name. Provide these direction and stroke choices.

| Direction | Appearance |
| --- | --- |
| One-way | Standard source to target arrow |
| Bidirectional | Arrowheads at both ends |
| Unheaded line | Non-directional association, visibly no arrowhead |
| Reversed | Reverse the current arrow |

| Line style | Example intended use |
| --- | --- |
| Solid | Normal signal or data path |
| Dashed | Control or conditional relationship |
| Dotted | Reference or association |
| Double line (optional) | Bus or grouped channel |

Let the user choose the meaning rather than assuming a line style has a universal engineering meaning. Add editable relationship presets such as Signal/Data, Control, Feedback, Dependency, Reference, Power and Custom. Presets may suggest line style and color, but preserve user overrides and arrow importance.

Provide routing choices of straight, curved, smoothstep or orthogonal, with editable ports and bend points where the renderer supports them. Give each arrow its own label, color and importance. Add multi-select arrows with batch changes of importance, type, color and style. Enable copy style, reverse, reconnect, duplicate and delete.

If there are two or more edges between the same pair, give each a deterministic route or curve offset so all arrowheads and labels remain distinguishable. Keep offsets stable when nodes move, the chart reloads, the view switches or an edge is removed. Opposite directions should appear on different sides of the same connection. In 3D, use separated curves or an inspectable edge bundle when densely overlapping. Clicking a bundle must expose its individual arrows and allow selection. Keep hit targets large enough for thin edges.

For example, A → B could have three independent arrows labeled Data, Control and Clock, and B → A could have a fourth arrow labeled Acknowledgment. They should remain four separately editable records, with proper directions and labels in both views. Each endpoint still has just one unique connected neighbor.

### Required dotted and spaced-line arrow styles

Expose a Line Style picker in the Connect toolbar (default for new arrows) and the selected-arrow inspector (existing arrows), with a visible arrow preview for each style.

- Solid: continuous stroke.
- Dotted: a sequence of round dots with clear gaps, ending in a visible arrowhead.
- Dashed / Spaced line: distinct short straight segments separated by gaps, ending in a visible arrowhead.
- Long dashed: longer separated line segments with an editable gap.
- Dash-dot: alternating line segment and dot, separated by gaps.

For dotted and dashed styles provide optional Dot Size, Dash Length and Gap Spacing controls where applicable. Offer compact default, wide-spaced and custom patterns; use sane defaults proportional to stroke width and bound the custom values. For example, dotted uses short round-capped marks and gaps; dashed uses a default dash length around four stroke widths and a gap around two stroke widths. Long dashed uses longer segments. Show a live preview. Preserve a solid arrowhead matching its direction and color regardless of the shaft pattern. Support one-way, bidirectional, feedback, parallel and unheaded associations with every line style.

Make line pattern, arrow direction, relationship type, color and importance independent. Every pattern must be selectable at Level 1, Level 2 and Level 3, with thickness remaining clearly distinguishable. Support curves and right-angle routes, and maintain consistent gaps through bends and zoom. Keep enough contrast for thin dotted arrows. The selected line should have an easy-to-use hit target across the entire route, including the gaps.

Implement actual dotted and spaced-line rendering in both 2D and 3D using the capabilities of the installed renderer. In 3D use distance-aware dashed lines or segment geometry with visible dot and dash patterns and proper arrowheads. Avoid relying on unsupported platform line-width features. Include all patterns in presentation, filters, legends, screenshots, SVG/PDF and offline interactive HTML; verify that exported diagrams retain them.

Extend the existing portable schema with supported style enums (for example solid, dotted, dashed, long-dashed and dash-dot) and optional validated dashLength, gapLength and dotSize values. Use the real field names consistently across importers, exports, the Format Guide and Copy AI Prompt. Preserve backward compatibility with prior line values and missing fields. Ensure copy/paste, duplication, undo/redo, multi-select editing, reopening and compatible HTML round trips keep the selected line pattern, spacing and importance.

## 3. Three levels of arrow importance

Introduce an explicit selectable Importance attribute on every arrow. Use exactly three integer levels. Keep the semantic importance distinct from arrow direction and relationship type.

| Level | Name | Default thickness at normal 2D zoom | Purpose |
| --- | --- | --- | --- |
| 1 | Supporting | 1.5 px | Minor links, references and supporting relationships |
| 2 | Important | 3 px | Relevant secondary or important relationships |
| 3 | Primary | 5 px | Main flow, critical dependencies and key relationships |

Use these values as defaults and apply the view's global connection width multiplier uniformly. Maintain the visible order thin → medium → thick across all themes and zoom levels. Prevent the smallest arrow from disappearing at a reasonable zoom. Match arrowhead size proportionately with sensible limits. In 3D use a line-rendering technique that supports actual adjustable visible widths on the supported platforms. Verify that all three levels render distinctly and avoid relying on an unsupported WebGL lineWidth setting.

Provide Level 1, 2 and 3 buttons with tiny line previews directly in the selected-arrow toolbar and inspector. Offer a default importance selector for newly created arrows and shortcuts 1, 2, 3 when arrow selection is active and text editing is inactive. Add filters to view all arrows, important and primary arrows, or only primary arrows. Make filters non-destructive and indicate when some connections are hidden.

Existing arrows and older imported files with no importance field default to Level 2, without silently discarding custom legacy stroke styling. Define and document how old custom stroke widths are retained as legacy overrides. Show the effective style and remove the legacy override when the user explicitly selects an importance level. Newly created and imported arrows with importance use the three standard widths unless the app supports a deliberate explicit custom width override. The importance value must still remain 1, 2 or 3, and presentation priority must still follow it.

Do not use thickness to infer importance when a valid explicit value is present. Use existing colors for relationship types if desired. Use thickness primarily to communicate importance. Show a compact legend in graph view and presentation. Include the chosen thickness and direction in PNG, SVG, PDF, HTML and any other export formats that support it. Document limitations for text-only formats.

## 4. Dedicated Hand tool in the 2D editor

Add a clearly visible Hand / Pan button with a hand icon beside Select and Connect, and show the keyboard shortcuts in tooltips.

| Tool | Main behavior |
| --- | --- |
| Select (V) | Select and edit blocks/arrows, drag blocks and resize |
| Hand (H) | Pan the entire canvas viewport |
| Connect (C) | Create directional arrows |

When Hand is active, left-click and drag anywhere on the canvas, including directly over a block, an arrow, a label or a group. Move only the camera/viewport. The hand cursor should change from grab to grabbing. Never move, resize, edit, select, connect, delete or change a block or arrow in this mode. Preserve previously selected blocks without making a new selection from a hand drag. No chart revision or graph undo-history entry should be created by pan gestures. It is reasonable to save the viewport separately from chart content.

Support temporary panning with Space + drag and optional middle-mouse drag in all editor modes. On Space release or pointer release, restore the previous tool without leaving a pending connection. Ignore shortcuts while a text editor, input or dialog has focus. Handle pointer capture, cancellation, window blur and Escape properly so no tool gets stuck. If switching to Hand from an unfinished Connect action, cancel its uncommitted selection clearly.

Support touch panning and pinch zoom, wheel zoom to cursor, zoom in/out buttons, Fit All and reset viewport. Keep scrolling behavior consistent with existing app conventions. Provide a preference for mouse-wheel pan versus zoom if useful. Maintain correct coordinate transforms and keep connectors attached after panning and zooming. Avoid scroll conflicts with the containing app. Hand mode must also be available while previewing or presenting a chart.

## 5. Advanced Presentation mode

Improve presentation into a structured teaching and explanation system for big interconnected diagrams. I use Bloc to explain subjects like an instructor using a block diagram, so follow the chart's actual connections and allow a coherent story to emerge.

### Presentation setup

Add a Present menu with Quick Present and Edit Presentation. The editor should provide an overview thumbnail, a start-block picker, a list of presentation steps, reorder controls, branch decisions, step preview and optional speaker notes. Save multiple named presentation sequences per chart. Use stable references to block and arrow IDs. Detect deleted or unavailable references and allow repair or skip.

Offer these modes.

- Full Overview — all blocks and arrows visible, title and legend, then manually choose what to explain.
- Guided Flow — start at a selected block and progress through its connections in a coherent order. Use explicit user step order when available. Otherwise offer automatic route suggestions that prioritize Level 3 outgoing arrows, then Level 2, then Level 1, with deterministic ordering for ties. Never guess that importance alone determines a signal direction.
- Step-by-Step Build — reveal the overview first or progressively reveal selected blocks and connections using a user-controlled sequence.
- Focus and Explore — choose any block and inspect its incoming and outgoing relationships. Select any connected block as the next step.
- Compare Branches — pin two or more related blocks, paths or subcharts for side-by-side explanation.
- Optional 3D Presentation — use the same step sequence in the network visualization, with smooth camera movement and highlighted paths.

Allow the presenter to set Start, End, section boundaries, step order, custom branch choice, whether a specific arrow is explained in its own step, and per-step display of descriptions, equations, images, notes and labels. Provide an optional automatic play mode with adjustable seconds per step and pause. Manual presentation is the default.

### Teaching behavior and importance

Start with a brief title and overview of the entire diagram. Keep the overview accessible at any time. Then focus clearly on the current block and explain it using its available description, equations, images and permitted linked resources. Highlight relevant incoming and outgoing arrows and visually identify their importance.

When another block is connected, briefly preview its label or description in context. If explaining the current block depends on a particular connected concept, allow a temporary jump to that block for detailed explanation, with a Return to previous step action. Then resume the planned sequence. The teacher should be able to follow connected blocks directly.

During automatic suggestions, default to the main Level 3 path, then explain Level 2 branches and supporting Level 1 connections. Show arrow thickness during all steps and include the importance legend on demand. Offer a primary-path-only mode, a primary-plus-important mode, and all-connections mode. The presenter can always override the suggested path. An explicitly authored sequence takes precedence over automatic importance ranking.

Respect directed connections. When a block has multiple outgoing branches, allow the presenter to choose the next branch and return to unfinished branches. Show a compact visited and pending path indicator. Preserve feedback loops as meaningful relationships. Detect cycles and mark a return to an already explained block. Do not run an endless automatic loop. Allow intentional revisiting and repeated steps. Offer previous/next, return to branch point, jump to block, overview and end.

### Presentation screen and controls

Use most of the screen for the actual diagram. Collapse normal editing panels and hide graph editing handles. Render a clearly visible focused block, relevant arrows and connected neighbors. Keep the rest of the chart dimly visible by default, with options to hide, reveal or adjust dimming. Ensure arrowheads and labels stay legible when focusing or zooming.

Provide a compact presentation control bar with step number/total, previous, next, overview, choose branch, jump, hand tool, laser-pointer highlight, full-screen, autoplay/pause and exit. Keyboard controls include arrow keys for navigation, Home for overview, Escape to exit, plus/minus for zoom and H for hand pan, with actual shortcuts avoiding app conflicts. Support touch and keyboard focus. The drawing surface can be panned and zoomed freely without modifying chart content.

Provide smooth, short transitions, pan/zoom to the focused block and optional path reveal animation showing the direction of the arrow. Include a reduced-motion preference and instant transitions when enabled. Avoid forced motion, flashing, constant camera spinning and overly elaborate animations. Add Reset Focus to recover if the presenter pans during a step. Include an optional presenter notes panel that can be hidden from the audience. Speaker notes and private linked content must be excluded from public exports unless explicitly approved.

Presentations must be view-only sessions with respect to the source chart. Exiting should restore the exact editing tool, selection and camera from before presentation mode. Saving a presentation plan is an intentional edit with normal undo/revision behavior. Support presentation plans and primary-path highlighting in standalone interactive HTML exports where feasible, while keeping the viewer fully offline. Do not add any text-to-speech or external AI dependency unless already present as an optional separate feature.

## 6. Shared data model, compatibility and integration

Implement all editing behavior through the existing chart command/store/service architecture. Support every feature in 2D, 3D, native desktop and browser preview as applicable. Keep graph renderer preferences separate from saved block geometry. Ensure settings do not corrupt or unexpectedly modify records.

Inspect the real current schema and define backward-compatible additions needed for arrow importance, direction/arrowhead settings, dotted style, relationship type, route offsets, graph-view preferences and presentation plans. Preserve existing field names and defaults where possible. Migrate databases transactionally with current versioning conventions. Do not globally reset the database or create unrelated records.

Update the portable Bloc interchange format, the actual editable HTML importer, native JSON importer/exporter, standalone 3D HTML, format guide, sample fixture and Copy AI Prompt together. The previous version of the contract already uses format "procurator-bloc", schemaVersion, chart.blocks and chart.edges including id/source/target, labels, styles and positions. Extend this contract compatibly with optional fields, or use a versioned migration if the existing schema requires one. Keep every previous valid file importable. Publish the exact implemented field names and enum values in the in-app documentation.

Illustrative optional edge attributes to support (adapt to the real existing names, and use the same names consistently across every adapter):

```json
{"id":"edge-data","source":"a","target":"b","label":"Data","importance":3,"direction":"forward","line":"solid","relationship":"Signal/Data"}
```

Support reverse-direction connections by preserving source and target semantics. A bidirectional edge is traversable in both directions; an unheaded association has no directed traversal by default. Explain any different legacy behavior and migrate it explicitly. Retain unique IDs for parallel edges and ensure clipboard, duplicate, undo/redo, chart copy, undo deletion, import and export preserve their individual relationships.

The copied AI generation prompt must teach AI assistants the new importance values, supported arrow directions/styles, multiple edges, and correct source/target semantics. A valid AI-generated HTML file should be able to contain multiple arrows of different importance between the same pair and restore them as independent editable arrows. Keep the inert application/json embedded-data security model. Never execute external HTML or scripts while importing.

Update the offline HTML viewer to use the clean network style, visible arrow thickness, selection and appropriate filters. Ensure all settings degrade gracefully when unavailable. For vector and raster exports, preserve line styles, importance width, arrowheads, labels, routes and independent multiple edges. For JSON/HTML include the correct data and metadata, excluding private links and hidden content according to existing export settings. Retain notes, academics, projects, resource navigation and search integrations.

## 7. Acceptance tests and completion

Implement in logical increments. Verify basic graph behavior before polishing animations and advanced presentation. Run actual tests and inspect the real interface with representative charts.

1. Open the chart shown in the user's screenshot. Verify a clean non-glossy network appearance, floor grid disabled by default, legible labels and moderately visible unselected nodes. Test dark, light and custom themes. Test graph preferences, orbit, zoom, pinning and simulation pause; manual positions survive reopening.
2. Create two nodes A and B. Add three distinct A → B arrows with labels Data, Clock and Control at levels 3, 2 and 1. Add B → A labeled Feedback at Level 2. Verify all four arrows can be selected and edited separately in 2D and 3D, with distinctly visible directions and thickness, and both nodes have exactly one unique neighbor.
3. Test solid, dotted (round dots), dashed (spaced line segments), long dashed and dash-dot arrows at all three importance levels. Change gap spacing, verify arrowheads, curved and orthogonal routes, selection across gaps and readability at different zoom levels in 2D and 3D. Reopen and export/re-import the chart to confirm all patterns persist. Add a bidirectional arrow, unheaded association and self-loop in a separate chart. Verify visible arrowhead semantics, graph traversal, unique neighbor counts, round-trip import, edge selection and deletion. Check chain, branch and merge, cancellation and single-operation undo.
4. Toggle Hand, drag directly over a node, edge, label and empty canvas. Verify only viewport position changes, chart contents and undo stack are unchanged and previous selection is preserved. Check Space, middle mouse, touch, cancellation, focus loss, keyboard editing and switching back to Select/Connect.
5. Create a branching graph with a Level 3 main route, Level 2 secondary route, Level 1 references and a feedback loop. Start with Overview. Verify route suggestions prioritize primary flow, branch chooser works, all connections remain available, cycles do not loop forever, manual sequence overrides suggestions, previous/next/jump work and exit restores editing view. Test temporary explanatory jumps and return.
6. Open pre-upgrade chart data and earlier AI-generated compatible HTML. Verify no records disappear. Check default Level 2 and legacy style preservation. Import a new AI-generated HTML fixture using multiple arrow types and importance values. Edit, save, restart, export and re-import. Confirm editable data and visual styling survive, with correct remapping of all IDs.
7. Open exported 2D and 3D HTML in an ordinary browser with no internet or app process. Verify visible edges, correct arrowheads, thickness and readable nodes. Verify no unexpected external requests or private content. Test PDF/SVG/PNG output where enabled.
8. Exercise a large graph of at least 500 blocks and 1,000 connections, including parallel edges and labels. Measure responsiveness while panning, filtering, orbiting and presenting, and memory behavior after repeated graph-view switches. Test GPU fallback and keyboard/touch controls.
9. Run the existing automated tests, type checks, production build and available desktop packaging checks. Verify app startup and database upgrade with disposable copies of older data. Confirm Notes, Academics, Projects and other modules are unaffected. Clearly distinguish verified behavior from tests requiring a real Windows machine.

End with a concise implementation report covering changed source files, schema migration, supported arrow modes, importance defaults, graph design settings, presentation controls, updated import/export compatibility, actual test results and any remaining issues. Do not mark incomplete controls as implemented merely because a button appears in the UI.

