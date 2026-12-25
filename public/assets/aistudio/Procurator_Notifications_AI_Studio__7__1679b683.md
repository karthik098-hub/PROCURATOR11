# Procurator | Offline notifications while closed

Modify my existing Procurator project in place. Implement, build and test the feature. Start with the installed Android APK. If this repository also contains Windows Electron, integrate it there too. Inspect the actual framework, native wrapper, build scripts, data model, reminder code, sync and app lifecycle first. Preserve package identity, signing configuration, user data, PIN, Safe Notes and existing UI. Use backward-compatible migrations. Do not rewrite unrelated modules.

## Non-negotiable behavior

I set a daily GATE revision reminder at 7 PM, close Procurator and leave my phone offline. I should receive a system notification each evening without reopening the app. The OS owns the wait. Procurator may briefly handle a due alert, an action or a necessary schedule change, then must finish. Never launch the UI automatically.

- No persistent service, foreground service, hidden WebView, tray keepalive, login startup of the full app, periodic polling, heartbeat, background socket, permanent wake lock or recurring WorkManager scan for notifications. No cloud push, internet dependency or request to disable battery optimization. No background work when no alerts are scheduled.
- Remove redundant reminder polling and duplicate delivery paths. Keep unrelated features intact. Visible countdowns can update while the screen is active. Compute remaining time from a stored deadline on resume. Never depend on JavaScript timers for closed-app delivery.
- If this is web-only, add the minimal compatible native Android wrapper and bridge needed for the APK where possible. If native builds are unavailable, provide the actual native project changes and build steps, explicitly identifying what remains unverified. Never present a browser preview or in-app toast as proof.

## Connect the existing modules

Use one scheduling interface for create/update, cancel, snooze, reconcile, permission status and test alerts. Connect existing Reminders (including hourly, today-only, daily, weekly and custom repeats), Tasks, Calendar, Habits, Revision & Review, project milestones and Current Activity countdowns wherever supported. Respect opt-in alerts, advance offsets, end dates and category switches. Never generate alerts merely because a record exists.

- Keep existing records authoritative. Commit changes before scheduling. Persist only the minimum native scheduling data needed for delivery without React or an unlocked journal. Use stable IDs based on profile, source type, record ID, alert offset and occurrence. Track revisions. Ensure distinct simultaneous reminders never overwrite each other. Deduplicate retries, repeated sync and foreground delivery.
- Reconcile on save, edit, delete, completion, disable, sync import, permission changes and app launch. Cancel stale alerts and snoozes immediately. Recheck revision at delivery where possible. Keep failures visible and retry on appropriate events. A completed recurring occurrence must leave future occurrences intact.
- Schedule from the intended time, never the delayed delivery time. Keep daily alerts at the chosen local hour across time zone and daylight saving changes. Respect fixed instants and elapsed countdowns separately. Pause, reset or stop cancels timer alerts. Resume schedules the new deadline. A stopwatch has no deadline.
- Only locally saved or already synced items can fire offline. Do not start continuous sync. Suppress expired alerts and avoid a burst of missed repeats after reboot. Summarize overdue items once on next open if useful.

## Android implementation

1. Use Android AlarmManager with explicit immutable PendingIntent broadcasts and a short native BroadcastReceiver, or an existing native plugin verified to provide equivalent closed-process behavior. Use distinct intent identities, not extras alone. Avoid starting the JS runtime for delivery.
2. Create notification channels on API 26+. Request POST_NOTIFICATIONS contextually on API 33+. Check global and channel status. If blocked, explain how to enable notifications without repeated prompts.
3. Default to battery-friendly inexact alarms for flexible reminders. Offer precise timing for genuinely time-sensitive user-selected reminders and timer completion. On applicable versions check canScheduleExactAlarms() before exact scheduling. Use SCHEDULE_EXACT_ALARM special access only when justified and requested, with setExactAndAllowWhileIdle() where necessary. Handle denial and SecurityException with an inexact fallback and clearly label possible delays. Reconcile after access grants and on resume following revocation. Do not promise exact timing under all restrictions.
4. For recurring items register the next one-shot occurrence. On receipt validate, post once through NotificationManager, arrange the next occurrence even without app launch and finish promptly. Group same-time alerts where appropriate. Keep work bounded and release resources. No permanent service.
5. Persist schedules across process death. Restore future alerts after reboot using RECEIVE_BOOT_COMPLETED and BOOT_COMPLETED, after app replacement and after relevant clock/time-zone changes. Respect first unlock and encrypted storage. Keep private content out of the schedule cache. Explain that Force Stop is different from swiping away and may require reopening to restore alerts. Never bypass it.

## Windows if present

Use native Windows scheduled notifications with correct installed app identity and activation handling where supported. Verify the packaged build after quitting all Electron processes. If native scheduling cannot handle recurring delivery indefinitely, use a per-user Windows Task Scheduler one-shot trigger for the next due time with a lightweight helper that posts due notifications, schedules the next trigger and exits. Do not run both delivery paths for the same alert. Avoid elevation, periodic scans and waking the computer by default. Handle missed triggers and remove owned tasks on disable or uninstall. Report any platform limits.

## Settings and privacy

Add Settings > Notifications in the current theme. Include master and module switches, permission and timing status, next scheduled time, a test reminder due in two minutes, cancel test and repair schedules. Make clear when timing is approximate. Disabling everything cancels pending alerts and prevents restoration until re-enabled.

Tap opens the correct record after normal authentication. Provide Snooze 10 minutes and Mark Done where meaningful and permitted. Require unlock for protected actions. Dismissal alone never completes a task. Hide sensitive previews by default. Never expose Safe Notes, journal text, tokens or PINs in notifications, logs or activation arguments.

## Acceptance tests and handoff

- On an installed Android build, schedule a test, close and swipe away the app, lock the screen and disable internet. Check the OS notification, actual delay, absence of duplicate alerts and absence of automatic UI launch. Separately test normal process death without Force Stop.
- Verify two successive repeat occurrences without reopening, reboot followed by unlock, idle mode, denied permissions, exact access changes, time changes, simultaneous alerts, snooze, edit, completion, deletion, sync replay, timer pause and master disable. Test Force Stop separately and verify recovery on reopen.
- Inspect adb shell dumpsys alarm, jobscheduler, activity services and battery statistics for this package between events. Verify no notification polling, running service or repeated idle work. An OS-cached process alone is not evidence of active work. On Windows verify full exit and scheduled delivery, then verify any helper exits.
- Run available build, type checks and automated tests. Supply changed files, build commands, APK location if built, permissions with reasons, and a pass/fail/untested table with evidence. Give device test steps for anything unavailable. Never claim a physical-device test from simulation. Fix observed failures before finishing.

Platform references
- https://developer.android.com/develop/background-work/services/alarms
- https://developer.android.com/about/versions/15/behavior-changes-all
- https://learn.microsoft.com/en-us/windows/uwp/design/shell/tiles-and-notifications/scheduled-toast