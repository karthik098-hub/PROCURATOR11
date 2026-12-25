# PROCURATOR — COMPLETE GLOBAL TOP NAVIGATION BAR

## Objective

Update the existing Procurator application in my Google AI Studio project, which is linked to my GitHub repository `thinesh-1115C/Overall-dashboard-for-college-students-`.

I want to access every existing primary module directly from the horizontal navigation bar at the top of the application, without returning to Home to use the shortcut cards. Add Settings as a normal named navigation tab as well.

Implement the change in the existing application. Do not rebuild or redesign the dashboard, introduce a permanent left sidebar, or create duplicate modules.

## 1. Source-code audit

Inspect the latest source before editing. In the inspected GitHub version:

- `src/client/components/AppShell.tsx` defines `MAIN_NAV_TABS` with only eight entries, and renders a secondary active-module label for destinations not in that array.
- `src/client/modules/HomeDashboard.tsx` already contains shortcuts for the missing modules.
- `AppShell.tsx` already has a Settings gear that calls `navigate('settings')`.
- The application uses `ModuleId`, `MODULE_LABELS` and the existing `navigate()` mechanism in its shared navigation architecture.

Reuse those existing routes and components. If AI Studio contains a newer revision, adapt the implementation to that revision rather than reverting other changes.

## 2. Required top navigation tabs

Keep the existing eight tabs in their current order, and append the six missing tabs. The complete default navigation order must be:

| Order | Visible tab | Existing module ID |
| --- | --- | --- |
| 1 | Home | `home` |
| 2 | Planner | `planner` |
| 3 | Notes | `notes` |
| 4 | Academics | `study-hub` |
| 5 | Projects | `projects` |
| 6 | Future Plans | `future-plans` |
| 7 | Resources | `resources` |
| 8 | Progress | `progress` |
| 9 | Tools & Components | `tools-components` |
| 10 | Study Log | `study-log` |
| 11 | Money Manager | `money-manager` |
| 12 | Other Skills | `other-skills` |
| 13 | Revision & Review | `revision-review` |
| 14 | Settings | `settings` |

Use the actual existing module IDs and verify them against the current code. Academics and Study Hub are the same destination; do not add a duplicate Study Hub tab. Progress and Study Log are distinct existing modules and must both be accessible.

Settings must be a normal, permanently available text tab, not only a gear icon, dropdown entry or temporary breadcrumb. It must open the complete existing Settings module, including its existing subsections.

Keep the existing Settings gear and profile shortcut working. Both the gear and Settings tab must navigate to the same Settings module and display the same active navigation state.

## 3. Persistent global navigation

- Display the complete navigation bar on Home and every normal module page, including nested pages such as Semester 4, individual notes, project workspaces and file folders.
- Clicking a tab must immediately navigate to its existing module landing page through the existing navigation engine. Do not require an intermediate Home visit.
- Highlight the active module using the current accent colour and underline/background treatment. Keep its tab highlighted while viewing any nested page within that module.
- Preserve Back, Forward, Up, breadcrumbs, exact-location Quick Access, global search, notifications, keyboard shortcuts and existing navigation history.
- Remove the redundant secondary active-module label for modules that now have their own primary tab. Preserve useful breadcrumb information in the existing navigation toolbar.
- Respect existing unsaved-changes confirmation, active timer behaviour and security restrictions when switching modules. Do not bypass navigation guards.
- Preserve module state and user data using existing application behaviour. Do not reset filters, drafts, sessions or scroll positions unnecessarily.

## 4. Responsive layout and prevention of clipping

The current desktop navigation bar is compact. Maintain its appearance while accommodating all 14 tabs.

- On sufficiently wide windows, display all 14 tabs in one horizontal row with complete labels.
- Use compact but comfortable horizontal padding and readable text. Do not force the labels into equal-width boxes.
- On narrower windows or at increased Windows display scaling, allow horizontal scrolling within the navigation strip. Provide subtle left/right scroll controls when needed, and ensure keyboard focus and the active tab are automatically scrolled into view.
- Keep all tabs accessible even when the full row cannot fit. Do not hide Settings or the new modules permanently, truncate their names, overlap labels, or squeeze them into unreadable text.
- Keep the navigation strip at a stable height with sufficient space for text and the active underline. Prevent flexbox shrinking, vertical clipping, and overlap with the title bar, navigation toolbar, or main content.
- Horizontal overflow must remain confined to the navigation strip, not the entire application. Do not introduce unnecessary page-level scrollbars.
- Maintain a clear focus indicator, accessible labels, appropriate navigation semantics, and keyboard access to all tabs.
- Preserve the existing light, dark and custom theme system. Use semantic theme tokens rather than hardcoded colours.
- Keep the application content area as large as possible. Do not add a second permanent navigation row or a left sidebar merely to accommodate the extra tabs.

## 5. Home dashboard preservation

Keep the existing eight bottom shortcut cards and all dashboard widgets. The new top tabs are an additional way to navigate, not a replacement for the dashboard shortcuts.

Do not change Quick Access ranking, pinning, exact-location navigation, Current Activity, Habit Tracker, Important Links, Personal Learning, Projects, Event Calendar, Reminders or Tasks as part of this request.

Do not add separate primary tabs for dashboard-only widgets unless they already have an independent existing primary module and I explicitly request it later. Preserve the existing global utilities such as search, clipboard, history, Recycle Bin and notifications in their current locations.

## 6. Maintainable implementation

Extend the existing typed navigation registry rather than introducing separate navigation systems. Reuse the same module identities, labels, route handlers and active-state logic wherever appropriate. Avoid duplicate route IDs, duplicate visit-history entries, or newly invented pages.

Update the outdated eight-tab-only comment and any corresponding binding rule in `AGENTS.md` or other active project specifications. This request supersedes the previous restriction limiting the primary navigation to eight tabs. Preserve all other existing layout and product requirements.

No database migration should be needed for this navigation-only change. Do not modify the SQLite schema, permanent storage directory, managed files, backup format, MCP permissions, encrypted Safe Notes, packaging configuration or application identity unless a separately demonstrated prerequisite requires it. Report any such prerequisite before making unrelated changes.

## 7. Mandatory verification

Use a disposable test workspace and verify:

1. All 14 tabs appear in the specified order.
2. Every tab opens its actual existing module, not a placeholder or duplicate screen.
3. Settings opens the same module as the existing gear.
4. Academics opens Study Hub; there is no duplicate top-level Study Hub tab.
5. The active indicator is correct on landing pages and nested pages.
6. All six new tabs are available from every module without visiting Home first.
7. Existing dashboard shortcut cards still work.
8. Back, Forward, Up, breadcrumbs, Quick Access deep links and global search continue working.
9. Switching modules with unsaved changes invokes the existing confirmation mechanism.
10. Switching modules during an active timer does not reset or duplicate the session.
11. The navigation strip remains readable and accessible at desktop widths including 1920, 1600, 1366 and 1280 CSS pixels, and at narrower supported window sizes.
12. Verify Windows display scaling at 100%, 125% and 150% in the packaged app where possible; test equivalent viewport/zoom conditions in the browser preview as a separate check.
13. No clipped labels, overlapping controls, broken underline, unintended page-level horizontal scrolling or inaccessible tabs.
14. Keyboard navigation and light, dark and custom themes work correctly.
15. Existing data, settings and security behaviour remain unchanged after restart.

Run the repository's existing TypeScript checks, lint, tests and production build. Add focused regression tests for the navigation registry and active-state behaviour where practical. Test the actual rendered interface, not just the TypeScript array.

## 8. Final instructions

Implement the requested change directly in the existing Google AI Studio project. Preserve compatibility with its linked GitHub repository and the existing Windows installer/update workflow. Do not create an independent competing GitHub modification or revert unrelated changes.

Report the modified files, final tab order, actual test/build results and any remaining limitations. Distinguish browser-preview verification from packaged Windows verification. Do not claim the installed Windows app has changed until the new build has actually been installed or updated.
