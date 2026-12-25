# PROCURATOR — RESPONSIVE LAYOUT, CLIPPING AND VISUAL FOCUS CORRECTION

## 1. Objective and scope

Fix the four layout problems shown in my screenshots in the existing Procurator application. I want a compact, professional desktop workspace that uses available screen space intelligently, keeps my attention on the active content, and never hides text or controls due to CSS layout errors.

This is a targeted UI correction, not a redesign of the application. Preserve the existing logo, theme engine, dashboard structure, navigation, module functionality, database, files, preferences, security and update compatibility. Work in the existing Google AI Studio project linked to my GitHub repository. Do not overwrite unrelated GitHub changes or modify the Windows build workflow unless a verified dependency requires it.

Inspect the actual current source before editing. The following findings from the linked repository are starting points, not proof that the installed version has identical code:

- `src/client/modules/ProgressAnalyticsModule.tsx`: the analytics page is a full-height scrolling flex column. Its tab navigation uses `flex items-center gap-1 overflow-x-auto pb-1 border-b no-print` without an explicit non-shrinking row constraint; individual tab buttons already use `shrink-0`. Vertical flex shrink or an ancestor clipping constraint is a likely cause of the cropped tab labels.
- `src/client/components/AppearanceSettingsPanel.tsx`: the appearance action header is a full-width `sticky top-0 z-20` element inside the settings content. It currently spans across the colour controls.
- `src/client/modules/SettingsModule.tsx`: settings uses a fixed-width local navigation sidebar and a scrollable content area with `max-w-5xl` for Appearance and Categories, and `max-w-4xl` for other categories.
- `src/client/modules/ProjectsModule.tsx`: the project list has a `max-w-[1400px] mx-auto` wrapper and a centered empty state with `p-12`. The project workspace has a fixed-width local sidebar, a `min-h-[calc(100vh-100px)]` outer layout and several `max-w-4xl` content wrappers. These can contribute to the unused horizontal space and unnecessary scrolling shown in the screenshots.
- `src/client/components/AppShell.tsx`: the shell uses a full-height flex layout and scrollable module content. Inspect its sizing and scroll ownership when resolving nested module layout issues.

## 2. Screenshot 1 — Fix vertically clipped Analytics tabs

The Overview, Academics, Problem Solving, Projects, Skills & Books, Habits & Tasks, Future Plans and Revision & Review tab labels are partially hidden vertically. The active tab indicator also appears cut off.

Required behaviour:

- Every tab label, icon, active state, border and keyboard focus outline must be completely visible at all supported viewport sizes and text scales.
- The tab bar must have a content-driven height and must not collapse when the analytics content becomes taller than the available viewport.
- Preserve all eight existing tabs and their functionality.
- Keep the tab row horizontally scrollable when it cannot fit, or use an accessible wrapping layout if more suitable. Never truncate the vertical height to fit.
- Ensure the selected tab can be scrolled into view and keyboard navigation works.
- Avoid a horizontal scrollbar covering text or active indicators.

Investigate computed flex sizing, `flex-shrink`, min-height, line-height, vertical padding, overflow on both axes, sticky offsets, inherited styles for `pr-segmented-btn`, and the dimensions of ancestor containers. Inspect the actual rendered bounding boxes and scroll containers in browser developer tools.

A likely correction is to make the tab row non-shrinking (`flex-none` or `shrink-0`), give it sufficient natural height and vertical padding, and ensure the surrounding flex children use the correct `min-h-0` and scroll ownership. Apply the actual fix that the inspected DOM requires. Do not rely on an arbitrary fixed height, negative margin, hidden overflow, excessive z-index or reduced font size to conceal the problem.

## 3. Screenshot 2 — Move Appearance actions into a right-side panel

The full-width sticky Appearance & Adaptive Colour Engine action bar overlaps the colour controls as I scroll. There is unused space to the right of the settings content. Use that space for a dedicated action panel rather than covering the settings I am editing.

### Wide desktop layout

Keep the existing Settings navigation on the left. Inside the Appearance page, use a responsive two-column layout:

```text
Settings navigation | Appearance editing area       | Appearance actions
                    | Base colour                   | Saved / Draft status
                    | Accent colour                 | Current theme summary
                    | Colour palettes               | Apply
                    | Theme customization           | Save as New Theme
                    | Existing overrides            | Restore Defaults
                    | Existing theme controls       | Cancel (when dirty)
```

- Keep the main Appearance title in the normal page header, without repeating it unnecessarily in the side panel.
- Put the existing theme status, base/accent summary, mode, override count and action buttons in a compact right-side panel. Reuse the existing state and handlers.
- Keep the side panel visible while the settings content scrolls, using a properly constrained sticky position within its own grid column or a separate non-overlapping pane.
- The panel must occupy real layout space, never float on top of swatches, headings, sliders or inputs.
- A suggested starting width is 240–300 CSS pixels, adjustable to fit actual content and the available space. The editing column should use the remaining width with `min-width: 0`.
- Place Apply prominently. Keep Save as New Theme, Restore Defaults and Cancel accessible. Preserve current disabled states, live preview, save dialogs and confirmations. Do not create a second theme state or a second set of active controls.
- Keep the existing theme swatches, presets, colour names, HEX controls, overrides and preview functionality intact.

### Narrow windows

When the available content width cannot accommodate the side panel, switch to a compact, non-overlapping action area in normal document flow or a reserved action footer. Do not introduce a floating full-width bar that obscures the content. Use the actual module content width, not only the physical screen resolution, when choosing the breakpoint. Preserve accessibility at increased font scale and Windows display scaling.

## 4. Screenshot 3 — Use the Project Plan workspace efficiently

The Project Plan content stops well before the right edge, leaving a large unused region. This makes the screen visually unbalanced and draws my attention away from the active work.

- Replace unnecessarily restrictive fixed content widths with responsive workspace sizing where appropriate. Inspect `max-w-4xl` and the project main area's flex sizing before changing them.
- Keep the existing project navigation sidebar and all seven existing project sections. Do not add a Tasks section or change the five official project statuses.
- Make the Project Plan heading, Edit Status / Metadata action and Linked Notes, Tasks, Plans & Events bar align with the full usable content width.
- On wide screens, arrange the Objective and Requirements & Constraints panels side by side, with equal or appropriately balanced widths and comfortable text-entry sizes. Stack them when the available width is insufficient.
- Keep Milestones directly below, aligned to the same content grid. The milestone input, date and Add button should fit without excessive gaps or horizontal clipping.
- Avoid stretching text lines and form fields to uncomfortable lengths. Use sensible responsive grid tracks and readable text measures rather than a rigid narrow wrapper or unlimited full-width text.
- Reduce excessive vertical padding and gaps. Keep cards sized according to their content; allow useful text areas to resize without creating unnecessary blank containers.
- Do not add unrelated widgets, fake milestones, generated project data, decorative illustrations or new mandatory fields to occupy space.
- Keep any remaining empty viewport visually quiet using the existing neutral theme surface. A short page does not need to fill its entire height.
- Apply the same responsive width and scroll principles to the other six project workspace sections wherever they have the same layout defect, without changing their actual functionality.

## 5. Screenshot 4 — Compact Projects overview and empty state

The Projects overview displays a very wide, tall empty-state card with its message centered far away from the page heading. I want the important action near the active content, not a large decorative empty area.

- Align the Projects heading, description, search, category filter, Categories and New Project controls in a responsive header. Wrap controls cleanly when necessary.
- Use a compact, top-aligned empty state immediately below the header. Prefer a small left-aligned or neatly grouped icon, message and Create Project button. A compact inline panel is preferable to a giant centered card.
- Remove excessive empty-state padding and artificial minimum heights. As a starting point, aim for approximately 100–160 CSS pixels in normal desktop density if the content fits; let the content determine height at other scales.
- Preserve the existing Create Project functionality and the New Project toolbar action. Avoid competing oversized calls to action.
- Distinguish a genuinely empty project collection from a search/filter with no matching results. For the latter, provide a useful Clear Filters action instead of incorrectly saying that no projects exist.
- When projects exist, display the existing project cards in a responsive grid with sensible minimum card widths and consistent gaps. Keep the cards compact and readable; do not stretch a single card across an entire ultrawide screen.
- Preserve the existing project status badges, category controls, multiple selection and bulk operations. Do not add status columns, counters or progress bars contrary to the existing project design.
- Do not fill the unused lower screen with invented data or unrelated content. Make the unused area quiet rather than artificially busy.

## 6. Global layout audit — Prevent similar problems elsewhere

Audit other modules for the same class of layout defect, especially tab bars, segmented controls, toolbars, headers, settings pages, forms, empty states and nested file managers. Correct confirmed problems only; do not redesign unrelated modules.

Use these principles:

- Let content determine the height of headers, tabs, buttons and form controls. Use non-shrinking rows for persistent navigation and actions.
- In nested flex/grid layouts, use `min-width: 0` and `min-height: 0` where necessary to allow the intended content area to resize and scroll.
- Establish clear scroll ownership. Avoid nested vertical scrolling unless deliberately required for an independent pane or list.
- Prefer responsive grids, content-aware sizing and consistent spacing over rigid viewport calculations and arbitrary width caps.
- Reserve actual layout space for sticky or fixed controls. They must not cover the first or last items in a scrollable area.
- Avoid page-level horizontal scrolling at supported desktop sizes. Local horizontal scrolling is acceptable for wide tables and tab strips.
- Maintain readable font sizes, accessible contrast, visible focus rings and complete click targets. Respect the existing density and font-scale settings.
- Use existing semantic theme tokens for backgrounds, borders, text, focus and active states. Do not hardcode colours that break light, dark or custom themes.
- Preserve the exact existing Home dashboard structure, its widgets and compact shortcuts. This task does not authorize a Home redesign.

## 7. Verification and acceptance criteria

Test using the actual rendered application, not only static source review. Use disposable data and do not alter my production workspace.

Test representative viewport sizes of 1024×768, 1280×720, 1366×768, 1600×900 and 1920×1080, plus a wide desktop and a resized narrow window. These are CSS viewport targets; also test Windows display scaling and browser/desktop zoom independently where supported. Test the application's supported density and font-scale settings, light/dark/custom themes, and long custom names.

Mandatory checks:

1. All eight analytics tabs are fully visible vertically, including active indicators, at every tested size. Long content below cannot collapse the tab row.
2. Horizontal tab overflow remains usable by mouse and keyboard; no scrollbar covers text.
3. The Appearance action panel stays on the right on sufficiently wide layouts and never covers colour swatches or form controls while scrolling.
4. On narrower layouts, the Appearance actions remain accessible without overlap or horizontal page overflow.
5. Apply, Cancel, Save as New Theme and Restore Defaults continue to work with the original theme state and confirmation behaviour.
6. Project Plan uses the available width appropriately, with aligned cards and a usable milestone form. It remains readable on both narrow and wide windows.
7. The Projects empty state is compact and top-aligned; a no-search-results state is distinct from an empty collection.
8. A populated project grid remains usable, including long names, category filtering, selection and bulk deletion confirmations.
9. No new clipping, overlapping sticky elements, broken scrolling or unnecessary large empty panels are introduced in other modules.
10. Existing navigation, Quick Access deep links, file management, notes, data persistence, theme settings and security protections remain functional.

Run the existing TypeScript checks, linting, automated tests and production build. Add targeted browser layout regression tests where the project supports them, including bounding-box checks for tab visibility and non-overlap between the Appearance action panel and editor content. Capture before/after screenshots of the four affected views where possible. Verify the packaged Windows application when a Windows build environment is available; do not claim native testing from a browser preview alone.

## 8. Final implementation instructions

Implement the corrections directly in my existing Google AI Studio project. Do not merely explain them or create placeholder components. Keep all current application features, personal data, saved themes, navigation IDs, managed files and update infrastructure intact. Avoid unnecessary dependencies, database migrations and unrelated refactoring for this UI-only task.

Report the actual root cause of each screenshot issue, the files changed, the responsive layout decisions, test results, screenshots where available and any remaining limitations. If native Windows testing is unavailable, explicitly state that it is pending. Do not claim the four defects are fixed until they have been verified in a rendered application.
