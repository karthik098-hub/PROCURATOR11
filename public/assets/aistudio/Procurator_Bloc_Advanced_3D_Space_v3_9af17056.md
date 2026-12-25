# Procurator Bloc — Advanced 3D Space Visual and Interaction Upgrade

## Goal

This consolidated V3 retains genuine full-display reading and presentation and makes compact, nearly flat matte spheres the default appearance in 3D Space. Apply the same full-display capability to the existing 2D diagram as described in Section 7A.

Upgrade the existing working Bloc 3D Space into an attractive, professional, interactive three-dimensional knowledge graph for visual learning, engineering systems and project diagrams. I want to be able to explore a complicated diagram naturally, understand the importance and relationship of its blocks at a glance, and use the same visualization as a presentation tool.

Inspect the current Procurator repository, the actual 3D graph implementation, shared chart model, themes, graph preferences, 2D editor, presentation engine and editable/standalone HTML adapters. Preserve the earlier Bloc requirements, especially the movable blocks, unique-neighbor sphere sizing, multiple independently editable arrows, dotted and spaced-line arrow styles, all three importance levels, hand tool, chart links, and backward-compatible import/export. Implement this as an upgrade to the current 3D Space. Do not create a separate application or duplicate the chart data.

## 1. Visual direction — elegant graph with real depth

Use the general simplicity of a knowledge graph as inspiration, and give Procurator its own polished visual identity. The graph should feel like a clean spatial network of connected spheres, suitable for a professional educational video or technical presentation.

### Default composition

- Use an uncluttered, nearly black charcoal canvas in dark themes, with a very subtle radial background gradient if supported by the current theme. Use warm-white or light-neutral backgrounds in light themes. Respect my custom theme colors and accent. The graph must be equally readable in either theme.
- Remove visible floor grids and axes by default. Offer optional subtle floor grid, axis gizmo and spatial reference guides for technical use. Avoid black-on-black edges, excessive visual clutter and decorative motion that competes with the diagram.
- Make the default spheres small, clean, matte node dots with nearly uniform solid color. Use a non-specular material and no visible shine. Keep the actual spatial positions, camera and 3D interactions. Apply the compact radius scale in Section 2. Prefer a flat/unlit or softly diffuse material for Clean Network. Do not use glossy highlights, metallic surfaces, reflections, white hot spots, bloom or a shiny gradient. Even Dimensional and Presentation should remain matte, with only subtle diffuse depth shading.
- Use a controlled palette derived from the current theme/accent, saved block colors, or assigned group colors. Neighboring clusters may use distinct hues. Maintain clear contrast and support an accessible alternative for distinguishing groups without relying solely on color.
- Make the most connected sphere visually larger than nearby spheres according to the established sizing rule. Keep isolated nodes recognizable. Add an optional thin halo around the selected sphere and a secondary subtle ring for search results or pinned nodes. Hover should use a small outline or highlight with no disruptive scale jump.
- Arrange labels just outside spheres, with compact text, readable font and subtle contrast outline as needed. Use consistent alignment. Remove rectangular label backgrounds from the default graph. Only show a readable full detail card when the user requests one or hovers deliberately.
- Keep primary edges clearly visible, with restrained colors and arrowheads. Supporting links can be visually lighter, while remaining readable. Use distance-aware contrast and optional mild depth fading. A distant block or unrelated branch must not disappear from the default graph.
- Use elegant short transitions (roughly 150–400 ms for ordinary interactions with an option for instant transitions). Avoid constant motion, spinning, starfields, decorative particles or exaggerated glow. Offer a reduced-motion preference.

### Mandatory Small Matte Nodes default

Use the visual simplicity of a minimal knowledge graph as inspiration. I want a constellation of small, understated colored dots in 3D space, rather than large shiny spherical objects. Keep sets of connections, visible arrowheads and readable labels as the primary information. Make this a visible design change from the existing sphere appearance.

- If the installed renderer is Three.js, use a lightweight unlit material such as MeshBasicMaterial for the default Clean Network sphere, or an equivalent flat-color implementation in the actual renderer. For a shaded optional preset use a diffuse material with very soft lighting; if using a physically based material, set metalness to zero, roughness near one and remove or disable clearcoat, environment-map reflection and specular highlight contribution using supported properties. Do not change the installed library solely for this material effect.
- No white or pale highlight patches on node faces, glossy radial gradients, reflected environment, cast shadows, metallic finish or persistent glow. A thin selection ring may appear only on hover/selection and must not enlarge the sphere itself. Use simple flat fills in low graphics quality and consistent solid colors in dark and light themes.
- Make the actual rendered radius 40% of the previous standard world-space radius at the default node-size setting. Keep neighboring sphere sizes proportional to unique connectivity. The graph should look noticeably more spacious at the same camera distance, with visible fine links and smaller nodes. Do not achieve the effect merely by zooming out.
- Aim for small projected node diameters (approximately 6–14 CSS px for typical nodes in a representative fitted overview, with well-connected hubs somewhat larger). This is a visual tuning target, not a fixed pixel-size constraint in 3D. Nearby nodes can appear larger due to perspective, and zooming remains useful. Validate at realistic laptop resolution and in full-screen reading/presentation.
- Provide a Node Size slider with a default 0.40× compact scale, practical range 0.20× to 1.00× of the previous standard radius and optional custom adjustment within renderer limits. Label it clearly. Add a Small Matte Nodes reset/preset action that applies these material and size defaults immediately to the existing chart without altering its saved geometry or connectivity.
- Update the default for older charts that used the original automatic size/material settings; preserve deliberate existing user overrides and offer the explicit Apply Small Matte Nodes action. Existing chart data, positions, pins, arrow routes and degree values must remain intact.
- Recalculate actual collision padding, link endpoints and arrowhead placement from the new rendered radii. Maintain independent comfortable hit targets for tiny nodes (roughly 16–24 px where practical) without painting a large visible sphere; use raycast/picking logic or screen-space hit regions with clear disambiguation for overlaps. Keep labels at a readable font size independent of sphere size, suppress overlapping labels intelligently, and ensure node details remain accessible. Do not auto-run a full layout reset or modify the 2D blocks just to make the spheres smaller.

### Appearance presets

Provide a compact Appearance dropdown. All presets use the same sphere geometry and graph data. The selected preset affects visual preferences only.

| Preset | Visual direction |
| --- | --- |
| Clean Network (default) | Small flat-color node dots, no shine, compact radii, plain background, clear fine links, readable labels |
| Dimensional | Small matte spheres with minimal diffuse shading and tasteful depth, no glossy highlights |
| Technical | High-contrast graph, direction indicators, optional axis/grid, precise labels and visible arrow types |
| Presentation | Refined colors, larger labels, stronger focused path, softly dimmed context and unobstructed canvas |

Adapt each preset to the active dark, light or custom theme. Include optional per-chart customization and Save as my default. The user may reset appearance independently of layout. Do not automatically overwrite existing block colors or node positions when switching a preset.

## 2. Advanced sphere semantics and node inspector

Every block in the chart, including isolated blocks, must correspond to exactly one selectable sphere. Both 2D and 3D must use the same IDs and block/edge records. Keep their positions and cameras independent.

Preserve the previous relative sphere-size rule as the base radius r_base = 6 + 4 × sqrt(k), where k is the number of distinct other blocks connected by incoming or outgoing arrows, counting each neighboring block once. The new compact default rendered radius is r = 0.40 × r_base, multiplied by any deliberate user size adjustment represented consistently by the Node Size control. Parallel arrows, two reciprocal arrows, self-loops and workspace/document links do not inflate the unique-neighbor count. Preserve the full-chart count when filtering, unless the user chooses visible-only calculation explicitly.

Offer a size legend, global node size slider, and selectable size metric (unique neighbors, incoming unique neighbors, outgoing unique neighbors, uniform). An optional priority or manual display size override should be visibly labeled and should never silently alter the connection count. Add reasonable display caps or an optional logarithmic/normalized scaling for very dense charts, preserving the fact that more connected nodes generally appear larger. Record display preference separately from chart topology. Default remains unique-neighbor proportional sizing at the new compact 0.40× scale.

### Node appearance options

- Use Original Colors, Color by Group, Color by Tag, Color by Degree and custom palette. Display the legend for each active color metric.
- Offer lightweight ring indicators for selected, pinned, search match and current presentation block. Use distinctive ring patterns or icons where useful for accessibility. Optional tiny badges may indicate a linked note/chart or subchart when selected; avoid permanent badges on every node.
- Let selected nodes expand a clean detail card or contextual panel containing title, description, group, tags, exact degree, incoming/outgoing arrow counts, and a list of connected blocks with the relevant arrow labels and importance levels.
- Expose Open in 2D, Focus, Pin/Unpin, Edit Block, Expand Neighbors, Show Links and Open linked content (where permitted). Detailed editing must use the existing shared commands and stable IDs. A view-only action must not change chart data.
- Support selecting nodes and edges by mouse, touch and keyboard/list navigation. Make small nodes and thin connections reasonably easy to select. Provide a way to cycle through overlapping projected items instead of picking the wrong sphere.

## 3. Beautiful and technically accurate 3D arrows

Use the existing arrow model, including independent parallel arrows, feedback loops, one-way, bidirectional and unheaded associations. Visually preserve source and target, supported routing and stable edge identity when switching views.

- Retain importance 1 (Supporting), 2 (Important) and 3 (Primary). Use distinct visible screen-space widths based on the earlier 1.5 px, 3 px and 5 px defaults with a global multiplier and reasonable clamps. The ordering must remain obvious after zooming and theme changes.
- Render solid, dotted, spaced dashed, long dashed and dash-dot strokes, with the existing customizable dot size, dash length and gap spacing controls. Preserve the selected pattern at every importance level. Use geometry or compatible wide-line/dashed rendering that actually works on the installed graphics stack. Do not depend on WebGL lineWidth behavior unsupported by a user's GPU.
- Use clear arrowheads outside the destination sphere. A bidirectional connection shows both arrowheads; an unheaded association shows neither. For curved or multiple arrows, calculate the actual tangent at the endpoint and position the arrowhead so it does not intersect the sphere. Keep arrowheads visible and proportionate.
- If several arrows share endpoints, separate them into stable curved lanes and reveal individual arrows when selected. Preserve distinct labels and all routes. Allow an optional edge-bundled overview of crowded regions with a count, and expand it on interaction. Never merge independent data records to simulate a bundle.
- Offer arrows colored by saved edge color, relationship type, source group or importance. Color is a visual preference and must not change underlying arrow meaning. Make the direction, line pattern and thickness easy to read simultaneously.
- On hover or selection, emphasize the relevant arrow and display its label, type, importance, exact origin and destination. Show nonselected arrows at reduced but usable contrast. Offer Incoming, Outgoing, Both, Primary Only and Importance ≥ 2 filters. Indicate hidden connection counts; filters are view-only.

### Optional animated flow

Add an optional Show Direction Flow control to animate small, subtle moving markers along selected directed arrows or the currently presented path. The direction must agree with source/target, including bidirectional and feedback relationships. Treat these markers as illustrative directional cues, not a real physical simulation, signal speed, data traffic or measured activity.

Only animate selected/local paths by default and stop the animation when deselected, paused, hidden, or reduced-motion mode is active. Keep all ordinary arrow styles, labels and arrowheads visible. Do not introduce perpetual animations across hundreds of arrows.

## 4. Multiple genuinely useful spatial layouts

Provide a Layout dropdown with previews and undoable Apply. Maintain the existing 3D manual layout as a saved view. The 2D editor must never be rearranged when a 3D layout changes. Offer Save Layout as a named per-chart configuration and switch between saved configurations without losing work.

| Layout | Purpose |
| --- | --- |
| Free / Manual | Keep the user's manually arranged positions |
| Force-directed | Spread connected components in open space according to graph relations |
| Radial / Hub | Put a selected or high-degree hub near the center and place neighboring layers around it |
| Hierarchical | Arrange directed dependencies or stages into spatial layers |
| Group Clusters | Separate groups/categories/tags, with bridges between related clusters |
| Flat Network | Use a planar network arrangement while retaining the 3D camera and graph styling |

The radial layout should support selected-node anchoring and hop-based rings. The hierarchical layout must handle feedback and cycles safely; group strongly connected stages into an appropriate arrangement and show a cycle/feedback indication rather than inventing a false ordering. Force-directed layout must use actual sphere collision radii and reasonable repulsion to prevent overlaps, with tunable center attraction, link distance and repulsion. Manual pinned nodes remain fixed during layout changes unless the user explicitly unpins them. Provide a clear reset layout action with preview or normal recoverability.

For Group Clusters, use existing chart groups or user-selected tags. Optional translucent cluster hulls, subtle group contours or labels can clarify regions, but avoid creating large enclosing surfaces that obscure arrows. Provide collapse/expand as a reversible visualization feature. A collapsed group may be represented by a virtual summary node showing member count and connections; it must never replace or delete the original block IDs. Show a legend and unclustered group. Never infer category semantics from color alone.

Save layout positions, pin state and camera independently of the underlying chart contents. Keep named layout switching and graph filtering non-destructive. Simulate only while the graph is being arranged; pause when settled and offer Relax, Pause, Resume and Reset.

## 5. Camera, exploration and precision editing

Create a clean, compact toolbar at the top of 3D Space with Explore, Select, Move Node, Layout, Appearance, Filter, Search, Present, Full Screen and Export (group controls or use dropdowns where useful). Use a collapsible settings panel and place more advanced controls behind it.

- Explore: drag to orbit around a target, mouse wheel to zoom, right/middle drag or the dedicated hand action to pan. Support touch orbit, pinch zoom and two-finger pan, with clear gesture hints. Preserve the user's current camera target instead of unexpectedly snapping back.
- Move Node: distinguish moving a sphere from rotating the scene. Drag on a camera-facing plane and provide optional axis-constrained X/Y/Z movement using unobtrusive gizmos or keyboard controls. Allow moving the selected sphere to a precise depth without moving the entire camera. Provide pin/unpin for selected nodes.
- Focus: double-click or choose Focus to bring a sphere near the center while maintaining orientation. Smoothly frame it and its selected neighborhood. Provide Fit All, Fit Selected, Fit Neighborhood, and Reset Camera.
- Orientation: optional small orientation compass/axis cube or equivalent view controls for Front, Back, Top, Side, and free orbit. Provide perspective and orthographic projection. Camera presets are view-only; applying one must never modify block positions.
- Bookmarks: save named camera bookmarks per chart, such as Overview, Main Path or a section. Make them usable in presentation mode. Offer optional screenshot capture or export current view. Save the camera state with the graph preferences and restore it on reopening.
- Optional selection history allows Back to last focused node, Return to Overview and forward exploration. Provide a keyboard shortcut guide and intuitive Escape behavior for canceling selections or exiting full screen. Keep the existing activity timer and app navigation intact.

Ensure the 3D controls never conflict with normal 2D editing. Preserve the previous camera and selection on switching between views or entering/exiting presentation. Hand/pan actions and viewing-only gestures must not add graph edit undo steps. Commit deliberate node/edge edits via the existing undo/redo and persistence commands.

## 6. Smart graph exploration

Turn the 3D model into a useful learning tool beyond simply arranging nodes.

### Search and focus

Add a searchable node/edge list that supports titles, labels, tags and allowed descriptions. Selecting a match centers and highlights the corresponding sphere or connection. Show a count and next/previous match. Keep other matches visible with subtle indicators. Provide Fit Results and Clear search without deleting or changing the chart.

### Neighborhood lens

Click any sphere to highlight direct connections. Allow one, two or three hops, incoming-only, outgoing-only, both-direction and reset. Show the related nodes and relevant directional arrows, with stronger emphasis for immediate neighbors than distant ones. Display concise counts of visible nodes and edges. For disconnected nodes show an appropriate isolated-node state.

### Trace and compare

Offer a Trace Path action using the existing edge semantics and stable IDs. Select ordered origin and destination. Highlight a valid shortest directed path, report when no path exists, and optionally offer ranked alternate paths within documented limits. Show the selected path in a small ordered list. A simple shortest-path operation should not incorrectly treat importance as physical distance; optional prefer-important path ranking must have a documented cost rule. Handle cycles with visited sets or a suitable graph algorithm. Allow a human to select between paths. Keep actual graph data unchanged.

Allow a selected subgraph to be isolated visually, fit to view, or compared with another selected subgraph. Offer Collapse unrelated items, Restore entire graph, and a clear indicator of active filters. Provide an optional local overview/minimap for larger graphs only if it helps navigate clutter. Avoid showing an unnecessary second heavy live 3D renderer.

## 7. Bring the model into advanced presentation

Reuse the existing Bloc presentation sequences and speaker notes. Give the 3D version a professional educational presentation experience.

- Start with a stable overview of the graph, title and optional legend. Reveal the main Level 3 path first when using automatically suggested flow, then follow Level 2 branches and Level 1 context, unless the user chooses a manual sequence.
- Focus on a single sphere or selected group while retaining the surrounding graph as softly dimmed context. Reveal its incoming and outgoing arrows, arrow labels and important connected spheres. Provide a compact readable detail panel for the current block's explanation, supported equations, images and permitted linked resources.
- Allow a temporary explanatory jump to a connected block and return to the previous step. Reuse branch chooser, overview, previous/next, manual jump, visited paths and cycle-safe progression from the earlier presentation requirements. The main path and secondary branches remain visually distinguishable by thickness.
- Support authored camera bookmarks or per-step camera framing, optional short camera transitions, highlight rings and optional directional marker animation on the focused path. Preserve arrowhead semantics and dotted/dashed styles even during transitions. Pause on user input. No forced orbit, flashing or constant camera rotation.
- Add a presenter-only Notes panel, full-screen audience mode, adjustable progress and optional autoplay when enabled. Manual progression is default. Ensure keyboard and touch navigation and accessible reduced-motion transitions. Exiting restores the exact pre-presentation graph view, tool and selection.
- Offer high-quality static export of the current 3D overview or focused slide, with title and optional legend. Preserve transparency where supported. Do not export private speaker notes or linked content unless explicitly chosen and allowed.

## 7A. Mandatory true full-display mode for Readable Mode and Presentation Mode

Add a clearly visible **Full Screen** action (expand icon) to both Readable Mode and Presentation Mode, for both the 2D block diagram and the 3D Space. I want the chart to occupy the entire physical display, not merely a larger panel inside Procurator. Integrate this action with the existing Bloc reader, presentation controller, renderer and desktop window manager.

### Two distinct full-screen experiences

| Mode | Behavior in full display |
| --- | --- |
| Readable Mode | Full-screen, read-only exploration of the complete chart. Pan, zoom, orbit in 3D, fit, select/highlight, search, inspect permitted descriptions and return to the overview. Block, sphere and arrow edits are disabled. |
| Presentation Mode | Full-screen audience experience using the current presentation plan and focused step. Keep the diagram, selected path, step content and optional title/legend visible. Previous, Next, choose branch, Overview, pause and jump remain available. Hide presenter-only notes unless deliberately opened in the appropriate presenter view. |

Use the existing Readable Mode if already implemented. If absent, provide a dedicated Readable / Read Only action on the chart that uses the existing renderer in a protected view-only mode. Preserve each mode's functionality in both ordinary windowed and full-screen states. The user may begin in windowed Readable Mode, enter Full Screen, switch to Presentation Mode without leaving the physical display, and later return to reading or editing without losing progress or chart data.

### Occupy the entire physical screen

When Full Screen is selected, use actual OS-level fullscreen for the Procurator Electron desktop window through the app's existing narrow validated main-process/preload IPC window controls; create the appropriate narrow action and state notification if one is missing. Use the existing desktop framework's genuine fullscreen mechanism, not just maximize, a fixed-sized rectangle, CSS zoom or an enlarged card. In the browser/AI Studio preview and standalone interactive HTML viewer, request fullscreen on the graph/reader container using the supported browser Fullscreen API directly from a user action. Handle permissions or unavailable API with a clear error or optional labeled theater fallback; never claim an in-app maximized fallback occupies the physical display. Do not bypass operating-system or browser fullscreen restrictions.

- Hide the Procurator title bar, global navigation tabs, top activity timer UI, Quick Access, home chrome, sidebar, breadcrumb, editing palette, inspector and all unnecessary panels while full-screen is active. Continue any running activity timer and ongoing authorized saves normally. Do not stop or reset timers solely because their UI is hidden.
- Use the entire available width and height of the active display, including the area normally occupied by window chrome. Avoid blank margins, unused sidebar width, black borders and fixed aspect-ratio containers. The chart canvas should resize dynamically with the screen and should not leave obsolete padding from the windowed layout.
- Fit to the full display while preserving diagram proportions, world coordinates and graph positions. Never stretch circles or sphere shapes. Do not crop off controls, arrowheads or labels. Update the 2D viewport transform and, in 3D, renderer size and camera projection after resize. Respect the existing performance settings and screen device-pixel ratio cap to avoid oversized render buffers.
- Default to an appropriately fitted overview on first entry if no focused target is active; otherwise keep the selected block, current camera target or presentation step framed. Offer Fit All, Fit Selection, Reset View, zoom controls and a return-to-overview action. Make label size, contrast and text readable on a laptop display, external monitor or projector. In presentation, use the previously chosen per-step framing.
- On machines with more than one monitor, enter full screen on the display containing the current Procurator window, using OS-native behavior. If existing app APIs allow, offer an optional display picker for presentation. Handle disconnected or resized monitors gracefully and keep an accessible exit path.

### Unobtrusive controls with reliable exit

Show a compact Full Screen toggle or expand icon in each regular mode. In full screen, provide a lightweight floating control strip and a small Exit Full Screen icon. The strip may fade or auto-hide after inactivity and reappear on pointer movement, keyboard focus or a touch tap. Offer Pin Controls for users who want constant controls. Make sure a hidden toolbar does not create a dead zone or capture diagram gestures. Never hide critical controls permanently. Retain keyboard-accessible actions.

In Readable Mode, keep controls focused on pan/hand, zoom, fit, graph search, label display, focus and (in 3D) orbit, camera views and allowed view filters. In Presentation Mode, keep Previous, Next, current step/progress, branch selection, Overview, pause/play (if enabled), hand/zoom controls and Exit Full Screen. Optional diagram detail overlays or notes panels must be collapsible so they do not permanently occupy screen real estate.

Support a documented Full Screen shortcut, preferably F11 on desktop and a context-appropriate alternative if F11 conflicts with browser or OS behavior, plus Escape and the visible Exit Full Screen button. Register shortcuts safely without interfering with text input, dialogs or app-level handlers. Differentiate exiting Full Screen from ending the presentation: Escape or Exit Full Screen returns to the same mode and current step in its previous normal window state; an explicit End Presentation action exits the presentation itself. Respect any platform fullscreen-exit event and synchronize the button label, controls and app state when fullscreen is ended from outside the app.

Preserve the prior window size, position and maximized state. Restore the chart's normal navigation panels and controls when leaving full screen. Preserve the active chart, current presentation sequence/step, selection, filter and prior editor tool. Track windowed and full-screen camera/viewport state separately where necessary so returning does not unexpectedly shift the original editing layout. Entering or leaving full screen must not modify any block position, arrow, graph layout, saved chart data or edit undo history.

Handle focus loss, app route changes, display changes, device orientation, external fullscreen exit, application close and renderer errors safely. Clean up fullscreen event listeners and restore hidden interface state. Ensure no user becomes stuck in a borderless or blank window. In standalone offline HTML viewers, provide the same Full Screen/Exit action and applicable view/presentation controls without depending on Electron or a server.

### Fullscreen verification

Test both Readable and Presentation in 2D and 3D, from a normal-sized and a maximized window. Verify the chart uses the complete physical display under the supported OS fullscreen operation and leaves no permanently visible app navigation or unnecessary panels. Verify accurate resizing, label legibility, zoom, orbit, hand panning, search, fit and presentation step navigation. Test switching modes while fullscreen remains active, exiting with Escape and the visible control, system fullscreen exit, restoring original window state and maintaining the current step and existing timer. Test on the browser preview and exported HTML with supported fullscreen behavior. Test monitor/window resize and browser fullscreen refusal. Report which physical-display/Windows tests were actually run and which could only be simulated.

## 8. Settings, export, compatibility and real performance

Provide a collapsible settings panel grouped into Appearance (theme, colors, node size, label density, contrast, line widths, halo, depth cue), Layout (repulsion, attraction, link distance, collision, gravity, pin options, simulation), Camera (projection, smoothness, reset), and Performance (Auto, Low, Standard, High). Include sensible defaults, reset group and apply-to-all-charts only as deliberate actions. Keep major controls immediately accessible instead of overwhelming the canvas.

My laptop uses an Intel i5-13420H with 16 GB RAM and integrated graphics. Optimize for this class of machine. The graph must remain useful, including on a low-power profile.

- Reuse the current compatible rendering libraries. Use shared or instanced node geometry/materials where practical. Batch lines and arrowhead geometry by compatible styles, use spatial lookup/picking when needed, cap pixel ratio and detail level, and avoid rendering a DOM label for every distant node.
- Prioritize labels for selected/hovered nodes, nearby nodes, high-degree nodes or filter matches; suppress or fade overlapping low-priority labels. Keep label content available in lists and details. Use screen-space overlap management and appropriate font size for projection, rather than dozens of labels covering the graph.
- Use level-of-detail geometry, adaptive label density and lower resolution in Auto/Low mode. Disable costly bloom, ambient occlusion, shadows and expensive post-processing in Low mode. Optional visual enhancements must have measurable performance value or a user-facing reason. High mode may use higher geometry quality or subtle anti-aliasing where GPU capacity permits.
- Pause rendering or use on-demand frames when the graph is static/hidden. Stop simulation when settled. Cancel worker tasks and release GPU resources, event listeners, timers, textures and label caches on navigation or unmount. Ensure no always-running background service. Handle WebGL context loss gracefully and retain the working 2D editor fallback.
- Integrate graph appearance preferences, layout snapshots, camera bookmarks and presentation options into the existing persistence/versioned migration approach. Preserve all chart IDs, arrow IDs, locations, relationships and old values on upgrade.
- Extend the existing portable Bloc JSON and HTML export/import contract compatibly for new view-only options, layouts and camera bookmarks as appropriate. Keep all previously valid chart files importable. Update the existing Format Guide, Copy AI Prompt and examples if the portable contract changes. Preserve the exact line types and importance values of old and new arrows. Use schema validation and the existing safe inert-data import pipeline. Never execute arbitrary AI-generated HTML while importing.
- The standalone interactive 3D HTML must remain a single self-contained offline file with the available clean appearance, camera controls, search, selection, filters, layout and presentation features supported by that export. Embed assets and libraries locally with required licenses. Do not use CDNs, remote fonts or network calls. Include an editable graph payload so importing back into Bloc reconstructs the core graph and supported view state. Apply existing privacy settings when exporting descriptions, images or links and omit protected content/privileged local metadata.

## 9. Acceptance checks

Implement the improvements on actual charts, not a stand-alone static showcase. Use both small and large disposable test graphs and the existing chart renderer and data model.

1. Test the four appearance presets for the same chart with light, dark and custom themes. Confirm clean sphere shading, clear foreground/background distinction, readable labels, appropriate contrast and no floor grid unless explicitly enabled. Verify changing appearance preserves colors and data underneath. Compare the same chart at the same camera position before and after the upgrade: default spheres must be visibly smaller (0.40× base radius) and flat/matte, without specular highlights. Verify tiny nodes can still be selected, labels remain legible and arrowheads terminate correctly, including in full screen and offline HTML.
2. Test unique-neighbor sphere size with parallel, reciprocal, bidirectional and isolated nodes. Add/remove edges and check dynamic sizes, filters and counts. Demonstrate all three importance widths and five line styles, individually selectable parallel lanes, curved routes, arrowheads and directional animation matching actual direction.
3. Create a graph with several clusters, an isolated node and a feedback loop. Test manual, force-directed, radial, hierarchical, group-cluster and planar layouts. Pin nodes, preview/apply/reset, save two named layouts, reopen the chart and prove 2D coordinates remain unchanged.
4. Test search, direct-neighbor highlighting, multiple hops, trace path, unreachable destination, cycle behavior, camera bookmarks, orientation controls, fit and move-node depth adjustment. Verify view-only interactions never modify chart topology, hidden items or undo history.
5. Present a diagram through overview, primary route, secondary branches and detailed temporary related-block explanation. Confirm correct direction, manual order precedence, presentation progress, optional flow markers, speaker notes privacy and exact editor-state restoration. Verify reduced motion.
6. Export current view and standalone 3D HTML. Open offline in an ordinary browser without Procurator. Check camera interaction, label clarity, colors, direction, line patterns, importance, supported view state and no external requests. Re-import a compatible exported chart as editable data. Verify old valid files remain importable.
7. Exercise 500 blocks and 1,000 edges, including a busy hub and parallel edges. Test Auto and Low settings and repeated view switches; record measured frame rate or frame times where the environment allows. Measure memory before and after repeated opening/closing. Aim for a responsive usable graph on integrated graphics (around 30 fps or better while navigating representative larger charts at adaptive detail, with measured results rather than unverified guarantees). Ensure interactions remain usable and resource cleanup occurs when hidden.
8. Run type checks, automated tests, production build, schema upgrade tests on disposable copies, and available Windows packaging/startup checks. Confirm existing 2D chart editing, Notes/Academics/Projects links, all graph features and Home navigation continue working.

9. Verify every full-screen requirement in Section 7A, including windowed/full-display Readable and Presentation in both 2D and 3D, mode transitions, exit and original state restoration.

Provide a concise completion report with actual screenshots or application observations of the new graph, implemented appearance/layout/interaction options, affected files, export compatibility, measured performance, tests run, failures and any environment limitations. Do not claim a feature is complete solely because its control appears in the interface.

