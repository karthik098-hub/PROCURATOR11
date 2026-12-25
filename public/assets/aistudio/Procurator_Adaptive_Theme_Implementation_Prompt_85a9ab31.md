# PROCURATOR — COMPLETE THEME AND ADAPTIVE COLOUR ENGINE IMPLEMENTATION

## 1. Objective

Act as a senior UI/UX engineer, colour-system designer, Electron developer and React/TypeScript engineer. Modify the existing Procurator desktop application to implement a comprehensive, intelligent and fully customizable appearance system.

The application must support:

- Six built-in base themes and eight built-in accent colours.
- Selection of any arbitrary colour as the foundation of a custom theme.
- Selection of any arbitrary colour as a custom accent, independently of the base theme.
- Automatic generation of coordinated interface colour shades.
- Dark, light, system and automatic appearance modes for adaptive themes.
- Complete manual colour customization, including global, module and widget-level overrides.
- Persistent custom themes, live previews, accessible colour combinations and safe import/export.

This is an implementation task, not a request for a static demonstration. Audit the existing theme implementation, reuse working components, semantic tokens, colour pickers, SQLite repositories and settings infrastructure. Do not create a second incompatible theme system. Do not redesign the dashboard or unrelated modules. Preserve existing notes, files, data, preferences, themes and security controls.

## 2. Appearance settings page

Place the complete appearance system under Settings → Appearance. Organize it into Base Theme, Accent Colour, Adaptive Colour Engine, Individual Colour Customization, Module Colours, Widget Colours, Typography and Density, Saved Themes and Live Preview.

Allow changes without restarting the application. Display six named theme cards with miniature application previews, followed by a Custom Adaptive Theme card with a multicoloured palette icon. Display eight named accent swatches, followed by a Custom Adaptive Accent option. Clearly indicate the currently applied settings and distinguish them from uncommitted preview changes.

## 3. Six built-in base themes

Implement the following exact foundational palette values. The recommended accent is a suggestion, not a mandatory change when choosing the theme.

| Theme | Application background | Panel background | Header | Border | Primary text | Secondary text | Recommended accent |
|---|---|---|---|---|---|---|---|
| Obsidian | #0D0F12 | #181B20 | #13161A | #2D323B | #E6EAF0 | #919BAA | #90B5E8 |
| Midnight Blue | #0B1120 | #151E30 | #10192A | #293952 | #DFE9FA | #8FA3BF | #60A5FA |
| Graphite | #171717 | #242424 | #1D1D1D | #3B3B3B | #EEEEEE | #A3A3A3 | #C4C4C4 |
| Deep Forest | #0D1814 | #172921 | #122019 | #30483C | #E0EDE6 | #91AE9D | #6EE7B7 |
| Royal Purple | #140F20 | #211A30 | #1B1428 | #3C3053 | #EDE5FA | #A99ABB | #B794F6 |
| Porcelain | #EDF0F5 | #FFFFFF | #F7F9FC | #D3DAE5 | #253044 | #65748A | #4169C1 |

Obsidian is premium and nearly neutral black; Midnight Blue is technology-oriented; Graphite is industrial grayscale; Deep Forest is calm green; Royal Purple is sophisticated purple; Porcelain is bright and academic. The first five presets are dark and Porcelain is light. Preserve these exact base values and derive additional tokens from them. The built-in presets are immutable: users may duplicate and edit a copy, but cannot delete or overwrite the originals.

## 4. Eight built-in accent colours

| Accent name | HEX |
|---|---|
| Ice Blue | #90B5E8 |
| Electric Blue | #2979FF |
| Violet | #A78BFA |
| Emerald | #34D399 |
| Cyan | #00E5FF |
| Amber | #FBBF24 |
| Crimson | #F43F5E |
| Silver | #BFC7D5 |

Show these as circular swatches with names and selection indicators. All 48 preset theme/accent combinations must be supported. Accent colours influence primary buttons, active navigation, selections, focus rings, interactive icons, hyperlinks, progress indicators, toggles, appropriate chart series and activity timers. Do not indiscriminately tint every element.

Changing a base theme must preserve the selected accent unless the user explicitly chooses the recommended accent. Preserve the exact selected seed even when deriving contrast-safe variants for particular controls.

## 5. Custom Adaptive Theme option

Provide a seventh theme choice named Custom Adaptive Theme. Open the complete Procurator colour picker. The user may select any displayable RGB colour, including red, orange, yellow, green, cyan, blue, purple, pink, brown, white, black and all intermediate colours. Accept HEX, RGB and HSL input.

Automatically generate the application's backgrounds, surfaces, borders, foregrounds and interaction states from the chosen base seed. Selecting emerald must produce a coordinated emerald-tinted interface rather than making every surface bright green. Selecting orange or neon pink must likewise produce usable, differentiated surfaces. The user should not need to manually choose every shade.

## 6. Custom Adaptive Accent option

Provide a ninth accent choice named Custom Adaptive Accent. Open the same complete colour picker. Accept any arbitrary RGB seed independently from the base theme. Automatically derive usable accent variants, foregrounds, hover, pressed, selected, disabled and focus states. Support combinations such as purple with gold, Midnight Blue with emerald, Graphite with crimson, orange with cyan and Porcelain with royal purple. A custom accent must work with all presets and custom themes.

## 7. Colour generation algorithm

Implement deterministic local colour generation; no AI model, paid API or internet connection is required. Prefer OKLCH or another perceptually uniform colour space. HSL is suitable for user-facing controls, but simple HSL lightness shifts alone are not an adequate production algorithm.

Pipeline:

1. Validate and normalize the selected seed and generation parameters.
2. Convert sRGB into the chosen internal colour space and extract lightness, chroma and hue.
3. Generate ordered tonal palettes for both seeds; handle achromatic seeds without undefined hue errors.
4. Generate neutral or tinted backgrounds and differentiated surface elevations.
5. Generate foregrounds, borders, semantic interaction states and appropriate accent variants.
6. Map out-of-gamut colours into displayable sRGB using perceptual chroma reduction or an equivalent justified method; avoid invalid channels.
7. Evaluate contrast against actual backgrounds, including composited transparent surfaces.
8. Correct generated shades or foregrounds where required for readability.
9. Resolve semantic tokens and existing overrides and apply the final configuration to the interface.

The same inputs and algorithm version must produce the same palette. Store generation parameters, resolved tokens and algorithm version. Do not silently regenerate previously saved themes after an algorithm update. Allow intentional regeneration with a preview.

## 8. Separate base and accent generation

Base generator inputs: base seed, mode, colour intensity, surface contrast and neutralization. Generate application, header, navigation, sidebar, primary/secondary/elevated panel, input, dialog, dropdown, hover and disabled backgrounds; dividers, borders, scrollbar tracks and primary/secondary/muted/disabled text.

Accent generator inputs: accent seed, resolved base theme, accent intensity and contrast requirements. Generate primary accent, accent foreground, hover, pressed, selected background, subtle background, border, focus ring, disabled, highlight and accent-related progress tokens.

Changing the accent must not regenerate unrelated base surfaces. Changing the base may adjust accent variants for readability but must preserve the original accent seed. Preserve manual overrides unless the user explicitly removes them.

## 9. Appearance modes

For Custom Adaptive Theme, offer Dark, Light, System and Automatic. Dark generates dark surfaces and light foregrounds. Light generates bright surfaces and dark foregrounds. System follows the operating system's appearance preference and reacts to changes. Automatic derives an appropriate mode from seed lightness using a documented deterministic rule. The user may always override the mode. Preset themes retain their specified appearance unless duplicated or deliberately customized.

## 10. Colour intensity controls

Provide four independently adjustable 0–100% sliders:

- Theme colour intensity: strength of the base tint, from nearly neutral to strongly coloured but readable surfaces.
- Accent intensity: strength and saturation of the accent family.
- Surface contrast: separation between background, panel, input and elevated surfaces.
- Neutralization: degree to which generated surfaces move toward neutral colours.

Document how intensity and neutralization interact so their behaviour is predictable. Apply changes immediately to the live preview, not permanently to the saved active configuration until Apply or Save. Use sensible initial values and document them. Do not let high intensity make text unreadable or low surface contrast hide essential controls.

## 11. Automatic shade generation

Generate reusable base and accent tonal scales with suggested identifiers 50, 100, 200, 300, 400, 500, 600, 700, 800, 900 and 950, ordered from light to dark. These are tonal identifiers, not fixed RGB values. Display the generated swatches, descriptive names and HEX codes in Appearance settings.

Assign shades using semantic mappings, not arbitrary numbered references scattered across components. For example, the application background uses a suitable low-elevation surface; panels use a differentiated surface; borders distinguish controls; primary buttons use a contrast-safe accent variant; selected backgrounds use subdued or translucent variants. Preserve the original seed for user inspection even if the generated interaction token differs.

## 12. Complete colour picker

Preserve the established Procurator colour picker and make it reusable for base seeds, accent seeds and individual colour overrides.

- Standard tab: hexagonal spectrum of 169 round colour balls (15 rows with counts 8 through 15 and back to 8), plus 16 grayscale shades beneath it.
- Vibrant tab: approximately 20 highly saturated and neon swatches.
- Custom tab: full-spectrum hue, saturation and brightness/lightness controls; editable HEX, RGB and HSL; opacity where appropriate; optional eyedropper where supported.
- Favourites tab: persistent favourite colours, with recently used colours accessible in the picker.

Every predefined swatch must have a stable identifier and a meaningful descriptive name. Show its name and HEX on hover and its name, HEX, RGB and HSL when selected. Support name and HEX search, optional names below swatches, named custom colours, copy HEX, current/new colour previews, Apply and Cancel. Any valid 24-bit RGB colour must be selectable, not just the preset swatches. Provide keyboard navigation and accessible names. Invalid partial input must not commit a colour. Preserve round swatches and the hexagonal overall arrangement, not a rectangular substitute.

## 13. Three colour-generation modes

- Automatic: choose base and accent seeds; generate all interface tokens automatically.
- Automatic with overrides: generate the palette, then allow any individual supported token to be overridden. For example, retain a purple application theme but use a white Notes canvas.
- Fully manual: allow independent configuration of every supported semantic token. Automatic regeneration must not overwrite manual choices.

Provide a per-token reset command to remove its override and return to the inherited or generated value. Clearly indicate whether a displayed value is generated, preset, inherited or manually overridden.

## 14. Individual colour customization

Support manual customization for application background, header, navigation, active/inactive tabs, sidebar, widgets, borders, headings, primary/secondary/muted text, icons, links, buttons and their foregrounds, hover/pressed/focus/disabled states, inputs, placeholders, dropdowns, scrollbars, pop-ups, notifications, dialog overlays, calendar, habits, project statuses, task completion, progress bars, chart series, Notes canvas, text boxes, equations, selection handles, alignment guides and grid lines.

Keep every relevant existing interface component connected to semantic theme tokens. Avoid hardcoded UI colours that prevent customization. User-authored content colours, imported images and brand assets must not be indiscriminately recoloured by a global theme change.

## 15. Theme inheritance

Resolve token values in this order, highest precedence first:

1. Individual widget manual override.
2. Module manual override.
3. Global manual override.
4. Generated or preset token.

Missing overrides inherit the appropriate parent. Regenerating the global palette must not erase module or widget overrides. Support resetting one colour, one widget, one module, all overrides or the complete theme, with explicit confirmation for destructive resets. Restore defaults must explain which customizations are affected. Preserve existing overrides during database migrations.

## 16. Automatic contrast protection

Use WCAG relative luminance and contrast-ratio calculations with linearized sRGB channels. Target at least 4.5:1 for ordinary text, 3:1 for large text, and 3:1 for essential graphical controls and focus indicators where applicable. Test foregrounds against their actual backgrounds and account for transparency.

For generated accent fills, select an appropriate light or dark foreground: yellow normally needs dark text; deep purple often needs light text. Accent hyperlinks and icon variants may need a different lightness than filled button backgrounds. Validate hover, pressed, focused and selected states, not only default colours. If a manual choice fails a contrast check, show a warning and suggest an improved shade, without silently erasing a deliberate choice. Do not claim formal accessibility compliance solely because some token pairs pass contrast tests.

## 17. Semantic status colours

Maintain separate semantic families for success, warning, error, information, completed, in progress, on hold, yet to start, dropped, overdue and disabled. Generate suitable foreground/background variants for the current surface mode. Choosing a red base must not automatically turn success red, and choosing green must not make errors indistinguishable from successes. Preserve meaning through text labels and icons, not colour alone. Manual semantic-colour overrides remain available. Retain the established five project statuses.

## 18. Live preview

Show representative examples of the header, horizontal navigation, dashboard, activity timer, habit grid, tasks, calendar, shortcuts, buttons, inputs, dropdowns, progress bars, notifications, Notes editor, text boxes and chart elements. Preview uses the same token resolution and components as the real UI wherever practical. Use clearly labelled illustrative data, never insert fictional records into the real database.

Preserve the latest dashboard arrangement: six main widgets on the left (Quick Access, Current Activity, Habit Tracker above Important Links, Personal Learning, Projects); eight compact square shortcuts below the left widgets; Event Calendar, Reminders and Tasks vertically stacked on the right from the top to the bottom of the dashboard. Do not relocate these widgets or expand the shortcut row across the right column. No layout redesign is authorized by this task.

## 19. Preview, Apply and Cancel

Provide Preview, Apply, Save as New Theme, Cancel and Restore Defaults. Preview edits are temporary. Apply activates and persists the committed configuration. Cancel restores the previous appearance without changing its stored values. Save as New Theme creates a separately named configuration. Do not commit invalid inputs. If leaving the Appearance page with unsaved edits, preserve or explicitly discard the draft according to a documented, predictable workflow.

## 20. Theme management

Implement create, name, rename, duplicate, save, edit, delete custom themes, favourite themes, switch, import, export and restore built-in presets. Keep built-in themes immutable. Store generation parameters and resolved colour tokens so the exact appearance can be restored. Validate imports against a versioned schema; reject invalid colours or malformed structures without corrupting existing settings. Theme imports must be data-only, not executable CSS or scripts. Use stable identifiers rather than theme names as primary keys.

## 21. Persistence

Extend the existing SQLite persistence architecture. Store active theme ID, base preset/seed, accent preset/seed, appearance mode, intensity controls, generated palettes, resolved tokens, global/module/widget overrides, generation mode, algorithm version, saved themes, favourites and recent colours. Preserve typography and density settings. All committed settings must survive application restart. Use safe, versioned migrations and preserve existing user themes. Never replace or clear the user's actual database to simplify implementation. Use temporary databases for tests. Persist a complete valid configuration atomically where applicable.

## 22. Implementation architecture

Audit actual repository paths and components; do not assume any specific filename exists. Maintain logical separation between preset definitions, colour conversions, tonal palette generator, base generator, accent generator, contrast validation, semantic mapping, override resolution, persistence, settings UI, picker, preview and application-wide provider. Reuse existing abstractions where they are compatible.

Use CSS custom properties or the existing equivalent. Resolve module and widget overrides at the appropriate scope, including portalled dialogs and dropdowns. Keep Electron main/preload/renderer boundaries intact. Validate IPC, keep context isolation and sandboxing where applicable, and never expose unrestricted SQL or filesystem access to the renderer. Core generation must work offline.

## 23. Performance

Theme changes should feel immediate. Avoid whole-application reloads, unnecessary route remounts and losing the user's current editor selection or work. Update theme tokens efficiently. Debounce expensive slider calculations where appropriate, but preserve responsive previews. Persist committed edits rather than every intermediate mouse movement. Respect font-size, density and accessibility preferences. Optimize for Windows laptops with approximately Intel Core i5-13420H, 16 GB RAM and integrated graphics. Do not claim performance figures without actual measurements.

## 24. Mandatory testing

Test all six built-in themes with all eight accent presets (48 combinations). Test custom seeds including pure red, green, blue, yellow, orange, cyan, purple, pink, brown, black, white, neutral grey, saturated neon, very light pastel and very dark shades. Test both dark and light generation for these families, including independent custom base/accent pairs.

Verify:

1. Colour conversion and round-trip accuracy within documented tolerances.
2. Deterministic generation and valid in-gamut values, including achromatic inputs.
3. Readable generated text and essential control contrast across relevant states.
4. Correct hover/pressed/focus/selected/disabled variants.
5. Independent base and accent selection and original seed preservation.
6. Preview, Apply, Cancel and invalid input handling.
7. Global, module and widget override precedence and reset behaviour.
8. Palette regeneration without losing overrides.
9. Creation, duplication, deletion and restoration of themes.
10. Favourite and recent colour persistence and named colour search.
11. Valid import/export round trips and malformed import rejection.
12. Restart persistence and migration preservation.
13. System appearance switching.
14. Offline theme generation.
15. Compatibility with all existing modules and Notes editing.
16. No dashboard arrangement regression or clipped settings controls.

Run existing type checking, linting, automated tests and production build commands. Add meaningful tests for new functions and use disposable test data. Launch the actual Electron application wherever possible and visually verify the Appearance settings and representative module pages. Report tests actually executed and distinguish untested interactions. A successful build is not proof that the entire user-facing workflow works.

## 25. Acceptance criteria

The implementation is complete only when all six built-in themes and eight accents are selectable in Settings; every preset combination works; arbitrary RGB seeds generate coordinated base themes and accent families independently; the complete named round-ball colour picker is reusable; generated palettes have readable foregrounds and differentiated surfaces; adjustable intensity controls work; manual overrides remain available at global/module/widget levels; previews can be applied or cancelled; themes can be saved, imported and exported; saved preferences survive restart; prior themes and data are preserved; core generation works offline; and existing application functionality and dashboard layout remain intact.

No significant interface colour may remain unintentionally hardcoded. If a control or module cannot yet be themed, document the precise limitation rather than marking it complete.

## 26. Final execution instruction

Begin by inspecting the existing Procurator codebase, theme definitions, colour picker, settings, data repositories and semantic tokens. Implement the six built-in themes and eight built-in accent colours. Implement the Adaptive Colour Engine, separate base and accent generation, contrast protection, manual overrides, live preview and persistence. Integrate the result throughout existing modules, without unrelated redesigns or destructive data changes.

Do not merely provide a plan, CSS snippets, visual suggestions or a static mockup. Perform actual implementation with the available coding and terminal tools. Run the relevant tests, fix introduced regressions and update the development documentation. Continue through the scope without unnecessary approval requests; respect permissions and genuine blockers.

At completion, report the implemented features, modified files, migration details, algorithm decisions, actual test and build results, visual verification, known limitations and any interface elements still requiring token integration. Leave the application runnable if execution limits prevent full completion. Do not falsely report incomplete work as complete.

Build the complete working appearance system.
