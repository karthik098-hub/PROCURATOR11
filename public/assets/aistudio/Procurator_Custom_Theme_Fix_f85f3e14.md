# Procurator | Fix Custom Theme in the existing app

Implement this fix directly in the current project. Preserve all six preset themes, existing layouts, user data and unrelated settings.

## Reproduce and diagnose

In Appearance, choosing a custom colour appears to activate whichever of the six presets looks closest. Trace the picker through state updates, theme resolution, rendered styles, saved preferences and startup restoration. Identify the actual cause. Check for nearest-colour matching, hue buckets, preset-only validation, CSS overrides, fixed accent classes and startup effects that overwrite custom values.

## Required behaviour

- Treat Custom as an independent selection. Keep Custom selected even if its colour exactly matches a preset. Only an explicit preset selection should activate a preset.
- Accept any valid six-digit sRGB HEX colour. Keep the picker, editable HEX field, swatch and live preview synchronized. Allow partial input while typing. Flag invalid input without overwriting the last valid colour.
- Store the exact selected RGB value as the base accent. Use it directly for the swatch and visible primary fills. Never round-trip the base through a palette, hue classification or lossy colour conversion.
- Generate a coordinated theme from that colour at runtime. Derive subtle background, sidebar and card tints, borders, active navigation, hover and pressed states, focus rings, progress bars, timers and chart highlights. Preserve surface depth and the existing light or dark appearance where supported. Keep neutral choices neutral.
- Use readable foregrounds on accent fills. Derive separate contrast-safe text, link and outline colours where necessary. Preserve meaningful success, warning and error colours. Keep menus, dropdowns and dialogs legible and opaque.
- Apply changes immediately across the entire app, including off-screen routes when opened, overlays and charts. Check Dashboard, Study Hub, Activity Log, Projects, Expenses, Notes and Settings. Cover desktop and mobile wherever present in this project.

## Implementation

Reuse the existing theme provider, shared style tokens and settings storage. Keep selection mode, preset ID and last custom HEX distinct. Resolve custom colours directly from the stored HEX. Use one shared palette generator and apply its output at the app root. Ensure preset selectors and component-level styles cannot override custom tokens. Update any charts that cache colours.

Preserve the existing save interaction. If Apply and Cancel exist, preview changes immediately, commit on Apply and restore the previous theme on Cancel. For automatic saving, ensure the final colour survives immediate navigation or restart. Restore the saved mode and exact colour on launch. Switching to a preset and back to Custom must recover the last saved custom colour. Preserve legacy preset preferences and any recoverable custom value. Never clear storage to fix the issue.

## Verify before reporting completion

1. Choose #12B7A6, then #13B7A6. Inspect the actual computed background of a primary fill. It must change from rgb(18, 183, 166) to rgb(19, 183, 166). Verify the saved value and Custom indicator each time. A swatch-only change fails.
2. Compare #FF6B35 and #845EF7. Verify that selected navigation, tinted surfaces, progress bars and interactive states change across modules.
3. Test #FFFFFF, #000000 and #808080 for readable text, visible controls and focus indicators. Test invalid input and Cancel where available.
4. Restart the app, switch through all six presets, then return to Custom. Confirm exact colour restoration and unchanged preset designs.
5. Add regression tests for colour preservation and preference restoration using the existing test setup. Run available tests, type checks and build. Report the root cause, files changed, observed results and anything you could not verify. Do not claim an untested platform passed.
