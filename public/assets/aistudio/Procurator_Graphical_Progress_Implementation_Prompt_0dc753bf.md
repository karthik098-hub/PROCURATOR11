# PROCURATOR — Graphical Progress & Analytics Upgrade

## 1. Objective and scope

Act as a senior data-visualization engineer, productivity analytics architect and application developer. Implement a complete graphical Progress & Analytics experience in the existing Procurator application. Do not merely return a mockup, sample chart, or design proposal. Audit the current Progress page, storage repositories, session timer, planner, Study Hub, projects, habits, tasks, revisions, skills, books and goals. Reuse the authoritative records and existing architecture. If a required source is not implemented, make the source limitation explicit and do not invent metrics. This is an additive upgrade, not a replacement of other working modules. Preserve existing user records, application PIN, encrypted Safe Notes, themes, navigation and backup compatibility.

Implement in the existing edition: Electron/React/TypeScript/SQLite on desktop, or the existing web stack if working in the Hatchable project. Do not create an unrelated app or assume a particular component filename. The complete specification is contained here. Inspect available chart libraries before choosing one; prefer the existing Recharts or equivalent on desktop, and native SVG or a compatible vendored library in build-free web environments. No external AI service is required for analytics.

## 2. Location and dashboard layout

The top navigation Progress destination and existing Progress shortcut must both open the same analytics dashboard. Do not add a ninth Home shortcut, replace the Home Habit Tracker or change the dashboard arrangement. Add an optional small progress summary or sparkline within the existing Progress shortcut only if it fits its compact square without compromising navigation and readability. Keep the right-hand Calendar, Reminders and Tasks stack full height. Detailed charts belong on the dedicated Progress page, not in every Home widget.

The Progress page layout should be responsive:

```text
PROGRESS & ANALYTICS                          Date range | Compare | Export
[Overview] [Academics] [Problem Solving] [Projects] [Skills & Books]
[Habits & Tasks] [Future Plans] [Revision & Review]

[Productive time] [Study time] [Problem solving] [Project work]
[Revision time]   [Execution rate]

[Daily productive time — stacked bars, full trend] [Time allocation — donut]
[Planned vs actual — grouped bars]                 [Goal target — bars]
[Academic coverage / subject progress — horizontal bars]
[Productivity calendar — heatmap]                  [Habit consistency]
[Detailed records and drill-down tables]
```

This is a conceptual grid, not fixed pixel dimensions. Use the six existing summary metrics; allow six across when space permits and wrap gracefully on narrower screens. On laptop widths, use a two-column chart grid where readable. Time-series charts should have more width than donuts. Keep minimum useful chart heights approximately 220–300 CSS pixels; avoid excessive empty space and inaccessible labels. Use the existing typography and spacing tokens. Permit vertical page scrolling and internal scrolling for long tables. Preserve the header and existing navigation. Provide a compact/comfortable density setting via the established appearance system, not a separate theme engine.

## 3. Shared filters and comparison controls

Provide Today, This Week, This Month, This Year, All Time and Custom date range presets. Add previous/next period navigation for fixed periods. Use the user's configured timezone and first day of week. Today means the current local calendar day; use half-open timestamp bounds from local midnight to next midnight. This Week/Month/Year are calendar periods, not trailing seven/thirty/365 days. Custom end date is inclusive in the UI and exclusive at the following midnight internally. Distinguish calendar period from elapsed period when comparing a partially completed current week or month. Offer a previous comparable elapsed period by default and label exact dates.

Provide All, Semester, GATE and Others filters for applicable academic views. Add subject/topic, project, skill, activity category and status filters where relevant. Do not apply an academic filter to unrelated finance or habits silently: label each chart's scope and reset or disable irrelevant filters. Filters must update summaries, charts, tables and exports consistently. Persist chart preferences and last selected range where appropriate. Provide Reset Filters.

For dense ranges, auto-select hourly buckets for Today, daily buckets for week/month, weekly or monthly buckets for long ranges. Allow manual granularity when supported. Respect local calendar boundaries including daylight-saving changes. Zero-duration buckets and unknown data are different: distinguish no logged activity from missing history or an inapplicable metric. Never interpolate historical mastery values that were never recorded.

## 4. Overview: six authoritative summary cards

Retain Productive time, Study time, Problem Solving time, Project work, Revision time, and Execution rate. Each displays a value, unit, optional previous comparable period difference, and tooltip explaining its calculation. Small sparklines may visualize the matching metric over real recorded time buckets, not random curves. Clicking a card opens its filtered source detail.

Productive time = Study + Problem Solving + Project + Revision. Count each unique session or segment once, excluding paused time and excluding unrelated routine time. Other skills and books count under Study only if explicitly categorized as study; never count the same session again merely because it appears in a skill and academic dashboard. Show live running session time separately from completed totals, or incorporate eligible running segments with a clearly labeled provisional value without writing duplicate records. Do not count scheduled time as actual time. Preserve manual entries as real records, identify them as manual, and provide overlap warnings rather than silently dropping overlapping user entries.

Execution rate is the proportion of eligible planned activity occurrences completed. Define eligible occurrences as non-cancelled, due occurrences in the selected period; skipped and missed occurrences remain eligible and incomplete for this proposed default. Future not-yet-due occurrences do not enter the denominator. Completed early occurrences assigned to the period may count once. Align this definition with any existing documented app rule; if a different rule already exists, retain and label it rather than silently changing historical interpretation. Show N/A for zero denominator. Do not confuse execution rate with actual/planned minutes, task completion, academic coverage or mastery.

## 5. Main graphical representations

### 5.1 Daily productive time — stacked bar chart

Horizontal axis: date or selected time bucket. Vertical axis: active minutes/hours. Stack separate Study, Problem Solving, Project and Revision series. Total height equals the sum of the displayed categories. Provide a legend that allows toggling series, clearly indicating when the displayed total is filtered. Tooltips show date, duration per category and total. Click a segment to open corresponding sessions. Show zero-activity dates in a date range with recorded history; no fake bars. Default axis starts at zero. A daily target line is optional only when a real target exists. Weekly/monthly aggregation must sum eligible active segments, not average daily durations by accident.

### 5.2 Time allocation — donut chart

Use the four mutually exclusive productive categories. Center label displays total active duration. Legend shows duration and percentage; percentages use the same denominator and rounding may cause a small display discrepancy. For total zero, render an empty ring and an explicit no-activity message, not four equal slices. Clicking a segment filters the session list. Do not add unrelated overlapping categories to the same donut. A separate allocation view may show subjects or projects with its own denominator.

### 5.3 Planned vs actual — grouped bars

For each date/week, display scheduled eligible minutes and actual linked active minutes. Display unscheduled actual minutes separately when useful. Do not infer that unrelated study fulfilled a scheduled occurrence. Show total planned, actual, and actual/planned ratio when a meaningful denominator exists. Ratio may exceed 100%; never silently cap it. Click a bar to open planned activities or logged sessions. Clearly label whether the metric compares all planned versus all actual, or only linked actual minutes. Prefer linked actual as the default execution comparison and expose unscheduled work separately.

### 5.4 Cumulative progress — line chart

Show cumulative productive hours and optionally cumulative attempted problems in separate selectable views; avoid misleading dual axes. Plot cumulative values from the start of the selected period and label that origin. A target line may show a real configured cumulative target; do not create a target without user input. For progress percentages, use recorded snapshots/events only. Show gaps or no-history state before the first real snapshot. Do not fabricate a linear path from zero to today's progress. Use an explicit step series for discrete progress updates and allow the user to inspect snapshot dates.

### 5.5 Calendar productivity heatmap

Display a 7-row weekday by week calendar (up to a year), with one square per local date. Use color intensity to represent actual productive minutes; include an explicit legend with duration buckets. Suggested fixed buckets: zero, greater than zero to one hour, greater than one to two hours, greater than two to four hours, greater than four hours. Make thresholds configurable or label the chosen fixed rule. Future dates and dates outside the selected range must appear inactive, not as failures. Click a date to open sessions, tasks and scheduled activities for that day. A tooltip shows date, duration and category split. Include accessible cell labels and keyboard navigation. Do not rely on color alone. A separate consistency metric may compute number of active days and current/longest streak using a user-defined activity threshold; label the threshold.

### 5.6 Period comparison

Display grouped bars for this period and previous comparable period: productive hours, study hours, practice hours, attempted questions, revision hours and completed activities, using separate metric selectors where units differ. Show absolute delta; show percentage change only when previous value is nonzero. If previous is zero and current positive, label as new activity rather than infinity or arbitrary 100%. A negative change is not necessarily bad (e.g. reduced unnecessary project hours); avoid assigning automatic moral judgments. Exact comparison dates and coverage must be visible.

## 6. Academics drill-down

Provide Semester/GATE/Others selector. Show subject cards and a horizontal progress bar chart with manually recorded unit/topic progress. Use the existing subject/unit/topic progress semantics. Do not treat missing progress as an explicit zero; do not automatically mark a unit mastered merely because time was spent or a file was uploaded. Show coverage, completion, mastery and confidence separately only where those fields actually exist. If an aggregate progress is necessary, use the documented weighted or unweighted mean of eligible recorded units and state its weighting. Show denominator and missing-unit count. Do not quietly average different meanings such as confidence and completion.

Provide a subject-by-unit progress matrix. Each cell contains a percentage or Not assessed; use color plus text. Click a cell to open the actual subject/unit workspace. Add a subject-wise stacked study/practice/revision duration bar chart, a subject time trend, and a subject performance table: subject, study time, practice time, revision time if supported, total eligible time, questions attempted, recorded progress. Sort by time, progress or name. Topic history chart requires genuine snapshots. Add a history mechanism prospectively if missing: record stable entity ID, timestamp, metric name, previous/new value and source on real progress changes. Preserve changes and safe migration; do not reconstruct invented past data. Display current progress as current even when a historical date range is selected unless an as-of snapshot exists, and label this clearly.

## 7. Problem Solving drill-down

Show total attempted questions, number of practice sessions, total practice duration and attempts per active practice hour (when denominator positive). Add a daily/weekly attempts bar chart, cumulative attempts line, and topic-wise horizontal bar chart. Provide actual session list and click-through to topic. Count attempts, not unique questions unless unique identifiers are explicitly captured. Never include correctness, accuracy percentage, estimated exam marks, pass probability or inferred mastery: these were excluded from the Procurator design. Do not use questions per hour as a quality or intelligence score. Correct source edits must update all relevant charts. A session with zero attempted questions is valid if explicitly recorded.

## 8. Projects drill-down

Show project status distribution using exactly Completed, On Hold, In Progress, Yet to Start, Dropped. Count projects once and include all five categories in the legend. Status counts reflect current state unless a genuine status history supports historical as-of analysis. Add project work-time bars, milestone completion bars with completed/total labels, and a timeline of actual milestone due/completion dates. If project progress is stored manually, display it separately from milestone completion percentage. Never invent a percentage when neither exists. Project expenses can appear as a separate expense chart using the authoritative linked transactions, grouped by project or date. No duplicate purchase or expense records. Show INR or configured currency, exact amounts from integer minor units or existing decimal handling, and no fabricated financial estimates. Do not add status counters or progress bars to the main Projects landing/dashboard widget against its existing design.

## 9. Habits and Tasks drill-down

Habit consistency = completed eligible habit-date cells / eligible habit-date cells through today in the selected range. Eligibility respects habit start/end dates and configured recurrence; exclude future dates, dates before creation, and explicitly inactive dates. Handle paused habits according to existing records. A missing completion on an eligible past date is incomplete, not unknown unless historical data is unavailable. Show N/A for no eligible dates. Include a per-habit completion bar, weekly seven-day matrix, monthly calendar heatmap, and consistency trend. Support real current/longest streaks across consecutive eligible occurrences rather than all calendar dates; label rule.

Tasks: show completed and incomplete task counts by a clearly defined cohort (e.g. tasks due in selected period), and a separate completed-by-date trend. Tasks without due dates belong in a separate unscheduled count, not an invented due date. Overdue = incomplete active tasks whose due date/time has passed. Include completed date, actual due date, and status in drill-down. Do not use creation date as completion date. Do not count a finished study session as a completed task unless linked task completion is recorded under the existing workflow. Do not merge task completion and planner execution into a single unexplained percentage.

## 10. Skills, books and future plans

Skills & Books: show manually maintained skill/topic progress bars, logged time by skill, time trend, and learning milestones. Reading progress = current page / total pages for books with valid total pages, with explicit current/total page label; show N/A for unknown total. A historical pages-read chart requires logged page changes or reading sessions; if user goes backward, do not treat it as negative learning unless explicitly labeled as page-position change. Do not equate pages read with understanding. Count time only once in cross-module totals. Include links to the original skills and books.

Future Plans: group goals by existing horizons (10-year, 3-year, 1-year, 3-month, 1-month, custom). Show actual goal progress bars, milestone completion ratio, upcoming/overdue milestones and timeline. A goal with no milestones and no manual progress is not assessed. Manual goal progress and milestone completion remain separate. No predicted success percentage, financial forecast or arbitrary overall life score.

## 11. Revision & Review drill-down

Use the existing revision schedule and editable eligible days. Do not change the default intervals of 15, 30, 37, 44, 51 and 58 days from initial study or the Fri–Sun default unless the user changes their settings. Display completed, due today, overdue and upcoming revision occurrences using actual IDs and dates. Add a due-vs-completed trend, revision workload by future date, subject-wise revision counts and revision time trend. Completion rate should use eligible due occurrences in the range, excluding cancelled occurrences and future not-yet-due occurrences; define whether completed late counts for the due cohort and distinguish on-time completion. Do not count one revision both as general study and revision. Do not assume memory retention or plot a personalized forgetting curve without measurements. Periodic reviews can show the same graphs filtered to the review period, with a clearly separate user-written reflection and historical snapshot where supported.

## 12. Targets and goals

Allow optional explicit targets for productive hours, study hours, practice hours, questions attempted and revision sessions, with daily/weekly/monthly period and relevant category or subject scope. Reuse existing planner or goal targets if they already match the metric. Add target records only if missing and provide create/edit/disable controls. Preserve target history/effective dates where possible, and label historical comparisons if targets were edited. Show horizontal target progress bars with actual/target and percentage; actual may exceed target. A bar can visually fill to 100% but label the actual percentage above it. No target means Not set, not zero progress. No automatic target values unless offered as explicit uncommitted examples. Do not introduce a compulsory productivity score or gamification.

## 13. Chart interactions and presentation

Provide hover and keyboard-accessible tooltips, click-to-drill-down, meaningful titles, readable axes, labeled legends and units. Each chart must indicate the active date range and scope. Clicking a bar, segment, point, or heatmap cell should open the actual relevant records with filters applied, not a static decorative popup. Provide a back action restoring the prior filters. Allow users to expand charts into a large view, hide or restore optional chart widgets, reorder optional cards, and reset the layout. Preserve chart preferences per user. Do not remove the six core summary metrics.

Use lines for ordered time trends, bars for comparisons, stacked bars for additive categories, donuts for parts of a single whole, heatmaps for recurring daily patterns, and progress bars for recorded completion or target attainment. Avoid 3D pie charts, unnecessary gauges, misleading truncated axes, and mixing incompatible units. Long subject names should wrap or truncate with accessible full labels. Large series must aggregate or paginate sensibly. Use accessible tables as alternatives to chart-only information. Respect reduced-motion preferences, keyboard focus and screen readers.

Integrate the six existing themes and eight accents, custom adaptive palettes and global/module/widget overrides. Chart-specific semantic tokens should cover Study, Problem Solving, Projects, Revision, Other, success, warning, error, planned, actual, goal and grid/axis colors. Generate distinguishable series colors, not eight nearly identical shades of the current accent. Check readability in dark and light themes. Provide color-independent labels or patterns where necessary. Suggested defaults are blue for Study, violet for Problem Solving, amber for Projects, emerald for Revision; these are defaults, not compulsory fixed colors. Preserve manual chart color overrides and ensure exported charts use the selected appearance.

## 14. Data architecture, safety and performance

Create shared aggregation functions or queries used consistently by the overview, detailed charts and exports. Use stable IDs to deduplicate repeated representations of the same event. For timestamped timer sessions, calculate duration from actual active segments and clip at range boundaries; for manual sessions without timestamps use assigned local date and documented duration. Record integer durations in a consistent unit; convert only for display. Define source-of-truth mappings and metric semantics in documentation. Exclude deleted records and trashed entities from active analytics according to the existing application rules; restore must recompute affected aggregates. Do not change existing source records just to make charts look better.

Do not include Safe Notes titles, content, attachments, previews, or sensitive metadata in analytics or exports. Preserve the application's authentication boundary and owner-scoped queries. No untrusted HTML in tooltip rendering. Do not send user activity or financial data to third-party chart services. Core desktop charts must work offline. On the web edition, reuse the authenticated API and owner-scoped storage; do not assume the web app is local-first if it is not. Aggregate in the database/service where appropriate, use indexed time/category queries, avoid per-point database requests and expensive full history loading on every render. Cache derived values only with correct invalidation. Recompute when records are created, edited, restored or deleted. Provide loading, no-data, error and retry states. Do not confuse a failed query with an actual zero. Use responsive containers and bounded animation; verify a year of daily data and a large realistic disposable data fixture.

## 15. Reports and exports

Provide date-filtered CSV exports of underlying aggregate tables and a printable/PDF analytics report with summary cards, selected graphs, metric definitions, exact dates, filters, and units. Support PNG/SVG export of individual charts where supported by the existing stack; offer print-to-PDF with correct page breaks if direct PDF generation is unavailable. Preserve readable chart labels, legends and theme appearance; provide a light print option. Report unavailable data honestly. Exports must exclude Safe Notes and obey existing PIN/session authorization rules. Do not claim a format is implemented unless an actual file can be produced and opened.

## 16. Acceptance tests

Use a disposable database/workspace with explicit fixtures; never populate the real workspace with dummy data. At minimum implement and execute the following checks:

- A 60-minute study session, 30-minute problem session with 8 attempts, 20-minute project session and 10-minute revision session produce 120 productive minutes and 8 attempts. Category bars sum to 120, and donut shares represent 60/120, 30/120, 20/120, 10/120 respectively. The same session referenced by several pages is counted once.
- A timer running 60 minutes with 15 paused minutes contributes 45 active minutes. A session across midnight splits its actual active segments into correct local-day buckets. A date filter excluding the practice session yields 90 minutes and zero attempts.
- For a completed planned occurrence, a skipped due occurrence and a future occurrence, execution rate under the proposed eligibility rule is 1/2 = 50%; future occurrence is excluded. Test any retained existing definition according to its documented rule. Zero denominator shows N/A. Actual 90 minutes vs planned 60 minutes displays 150%.
- A habit created on Wednesday with daily eligibility, completed Wednesday and Thursday and evaluated Friday gives 2/3 when Friday is included; Monday/Tuesday are excluded. Ineligible and future dates do not lower the rate.
- Two topic progress values 40 and 80 yield a 60% simple mean only when equally weighted and both eligible. Missing assessment is not substituted with zero. Historical graphs do not contain snapshots from before the first recorded update.
- Editing a session, changing a topic progress value, completing a task, changing project status, editing a target, and deleting/restoring records all recompute the relevant chart without duplication. Deleted records are excluded as documented.
- A book at page 75 of 300 displays 25%. Zero/unknown total does not divide by zero. Goal with no recorded progress or milestones shows Not assessed.
- Empty workspaces, invalid ranges, missing history, API/database errors, no targets and zero denominators all render correct states without fake graphs or NaN/Infinity.
- Verify interactions, filter consistency, chart exports and actual drill-down record counts. Verify all six themes, representative custom accent palettes, manual overrides, light/dark appearance, keyboard access, and layouts at 1366x768 and 1920x1080 plus narrower windows. Ensure protected note data never appears in ordinary analytics or exports.

## 17. Execution and final report

Inspect the current implementation and establish an inventory of available data sources, existing charts and incomplete features. Implement the shared metrics layer first, then the overview charts, detailed analytics tabs, progress history, targets, interactions, theme integration, exports and tests. Reuse existing functionality; migrate only where necessary with backup and safe schema changes. Continue through implementation without stopping at a design document. If a source module is incomplete, implement what is supported and clearly record the missing source rather than simulating results. Run the actual application and existing typecheck, lint, test and build/deployment checks appropriate to the platform. Fix regressions. Report files modified, migrations, actual chart functionality, metric definitions, automated/manual tests executed, export formats verified, unresolved issues, and launch instructions. Do not claim unexecuted tests passed or call a static placeholder a functioning chart. Do not modify unrelated modules or reset existing themes. The final result should be a usable graphical representation of the user's real progress.
