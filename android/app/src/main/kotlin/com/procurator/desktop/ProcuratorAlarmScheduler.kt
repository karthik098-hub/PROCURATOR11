package com.procurator.desktop

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.util.Log
import org.json.JSONObject

object ProcuratorAlarmScheduler {
    private const val TAG = "ProcuratorAlarmSched"
    private const val TEST_SCHEDULE_ID = "sched_test_android_offline"
    private const val TEST_REQUEST_CODE = 990042

    fun canUseExactAlarms(context: Context): Boolean {
        val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return false
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            am.canScheduleExactAlarms()
        } else {
            true
        }
    }

    private fun buildAlarmPendingIntent(
        context: Context,
        scheduleId: String,
        requestCode: Int,
        flags: Int
    ): PendingIntent? {
        val intent = Intent(context, AlarmReceiver::class.java).apply {
            action = AlarmReceiver.ACTION_TRIGGER_ALERT
            data = Uri.parse("procurator://alarm/$scheduleId")
            putExtra(AlarmReceiver.EXTRA_SCHEDULE_ID, scheduleId)
        }
        return PendingIntent.getBroadcast(
            context,
            requestCode,
            intent,
            flags or PendingIntent.FLAG_IMMUTABLE
        )
    }

    fun cancelSchedule(context: Context, scheduleId: String, requestCode: Int) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
        val pi = buildAlarmPendingIntent(context, scheduleId, requestCode, PendingIntent.FLAG_NO_CREATE)
        if (pi != null) {
            am.cancel(pi)
            pi.cancel()
        }
    }

    fun cancelAllFromPayload(context: Context, payload: StoredSchedulePayload?) {
        if (payload == null) return
        for (item in payload.schedules) {
            cancelSchedule(context, item.id, item.alarmRequestCode)
        }
        cancelTestNotification(context)
    }

    fun scheduleSingleAlert(context: Context, alert: StoredAlertDescriptor): Boolean {
        val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return false
        val pi = buildAlarmPendingIntent(context, alert.id, alert.alarmRequestCode, PendingIntent.FLAG_UPDATE_CURRENT)
            ?: return false

        val triggerAt = maxOf(System.currentTimeMillis() + 1_500L, alert.scheduledAtUtcMs)
        val wantsExact = alert.preciseTiming && canUseExactAlarms(context)

        return try {
            if (wantsExact) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi)
                } else {
                    am.setExact(AlarmManager.RTC_WAKEUP, triggerAt, pi)
                }
            } else {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi)
                } else {
                    am.set(AlarmManager.RTC_WAKEUP, triggerAt, pi)
                }
            }
            true
        } catch (_: SecurityException) {
            // Exact alarm permission revoked or rejected at runtime — fall back cleanly without crashing
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi)
                } else {
                    am.set(AlarmManager.RTC_WAKEUP, triggerAt, pi)
                }
                true
            } catch (err: Exception) {
                Log.w(TAG, "Failed scheduling fallback alarm for ${alert.id}: ${err.message}")
                false
            }
        } catch (err: Exception) {
            Log.w(TAG, "Failed scheduling alarm for ${alert.id}: ${err.message}")
            false
        }
    }

    fun syncAll(context: Context, previousPayload: StoredSchedulePayload?, nextPayload: StoredSchedulePayload): Int {
        NotificationChannelHelper.ensureChannels(context)
        val nextMap = nextPayload.schedules.associateBy { it.id }

        if (previousPayload != null) {
            for (oldItem in previousPayload.schedules) {
                if (!nextPayload.masterEnabled || !nextMap.containsKey(oldItem.id)) {
                    cancelSchedule(context, oldItem.id, oldItem.alarmRequestCode)
                }
            }
        }

        if (!nextPayload.masterEnabled) {
            cancelAllFromPayload(context, nextPayload)
            return 0
        }

        val nowMs = System.currentTimeMillis()
        var scheduledCount = 0
        for (item in nextPayload.schedules) {
            if ((item.status == "scheduled" || item.status == "snoozed") && item.scheduledAtUtcMs > nowMs - 10_000L) {
                if (scheduleSingleAlert(context, item)) {
                    scheduledCount += 1
                }
            } else {
                cancelSchedule(context, item.id, item.alarmRequestCode)
            }
        }
        return scheduledCount
    }

    fun scheduleTestInSeconds(context: Context, delaySeconds: Int): StoredAlertDescriptor {
        NotificationChannelHelper.ensureChannels(context)
        val nowMs = System.currentTimeMillis()
        val targetMs = nowMs + (delaySeconds.coerceIn(5, 3600) * 1000L)
        val desc = StoredAlertDescriptor(
            id = TEST_SCHEDULE_ID,
            alarmRequestCode = TEST_REQUEST_CODE,
            module = "test",
            sourceType = "test",
            entityId = "android-offline-test",
            occurrenceKey = "test:$targetMs",
            offsetMinutes = 0,
            revision = 1L,
            status = "scheduled",
            scheduledAtUtcMs = targetMs,
            intendedAtUtcMs = targetMs,
            localDate = "",
            localTime = "",
            snoozedUntilUtcMs = null,
            preciseTiming = true,
            isRecurring = false,
            recurrenceSpec = null,
            priority = "high",
            channelId = NotificationChannelHelper.CHANNEL_TEST,
            publicTitle = "Procurator Offline Test Alert",
            publicBody = "Native Android AlarmManager offline delivery verified.",
            deepLinkRoute = "settings:notifications",
            canMarkDone = false,
            soundEnabled = true,
            quietExempt = true
        )
        NotificationScheduleStore.upsertSchedule(context, desc)
        scheduleSingleAlert(context, desc)
        return desc
    }

    fun cancelTestNotification(context: Context) {
        cancelSchedule(context, TEST_SCHEDULE_ID, TEST_REQUEST_CODE)
        NotificationScheduleStore.removeSchedule(context, TEST_SCHEDULE_ID)
    }

    fun buildSyncResultJson(scheduledCount: Int, context: Context): String {
        return JSONObject().apply {
            put("ok", true)
            put("scheduledCount", scheduledCount)
            put("canScheduleExact", canUseExactAlarms(context))
        }.toString()
    }
}
