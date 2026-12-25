# Procurator Android Wrapper (`com.procurator.desktop`)

This directory contains the minimal native Kotlin Android wrapper providing offline OS-scheduled notifications via Android `AlarmManager` (`RTC_WAKEUP`, `setAndAllowWhileIdle` / opt-in `setExactAndAllowWhileIdle`) and `BroadcastReceiver`s (`AlarmReceiver`, `NotificationActionReceiver`, `BootRestoreReceiver`).

## Architecture Highlights
- **Zero Background Polling / No Foreground Service**: Notifications are registered individually with explicit immutable `PendingIntent`s keyed to unique URIs (`procurator://alarm/<scheduleId>`) and deterministic `alarmRequestCode` integers.
- **Locked/Offline-Safe Public Payloads**: Only sanitized non-sensitive schedule descriptors (`NotificationScheduleStore` backed by `DeviceProtectedStorage`) are stored natively. Safe Notes, Vault items, journal contents, PINs, and tokens never enter `NotificationScheduleStore`.
- **Action Handling**:
  - `Snooze 10 min`: Reschedules natively for +10 minutes and enqueues `snooze_10` for backend SQLite reconciliation on next open.
  - `Mark Done`: Enqueues `mark_done` into the pending action queue so SQLite completion executes strictly inside the PIN-unlocked workspace session.
  - `Dismiss`: Never marks linked tasks complete.
- **Boot & Time Restoration**: `BootRestoreReceiver` restores strictly future alarms on `BOOT_COMPLETED`, `LOCKED_BOOT_COMPLETED`, `MY_PACKAGE_REPLACED`, `TIME_SET`, and `TIMEZONE_CHANGED` without re-emitting a burst of missed alerts.

## Building & Testing
From inside `android/` (requires JDK 17 and Android SDK 35):

```bash
./gradlew testDebugUnitTest assembleDebug
```

Or run the GitHub Actions workflow `.github/workflows/build-android.yml`.

## Physical Device Verification Commands
Install debug APK onto a connected device (`adb install -r app/build/outputs/apk/debug/app-debug.apk`):

1. **Inspect registered OS alarms**:
   ```bash
   adb shell dumpsys alarm | grep com.procurator.desktop
   ```
2. **Schedule a 2-minute test alert** in Settings > Notifications, force-swipe Procurator out of Android Recents (note: do *not* Force Stop in Android App Info, as Android clears all pending `AlarmManager` alarms on Force Stop), wait 2 minutes, and verify the native notification fires.
3. **Verify boot restoration**:
   ```bash
   adb reboot
   ```
   Wait for reboot and inspect `adb shell dumpsys alarm | grep com.procurator.desktop` again.
