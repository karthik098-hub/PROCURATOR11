package com.procurator.desktop

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationManagerCompat
import java.time.Instant
import java.time.ZoneId

class NotificationActionReceiver : BroadcastReceiver() {
    companion object {
        const val ACTION_SNOOZE_10 = "com.procurator.desktop.ACTION_SNOOZE_10"
        const val ACTION_MARK_DONE = "com.procurator.desktop.ACTION_MARK_DONE"
        const val ACTION_DISMISS = "com.procurator.desktop.ACTION_DISMISS"

        const val EXTRA_SCHEDULE_ID = "extra_schedule_id"
        const val EXTRA_OCCURRENCE_KEY = "extra_occurrence_key"
        const val EXTRA_NOTIFICATION_ID = "extra_notification_id"
    }

    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        val scheduleId = intent.getStringExtra(EXTRA_SCHEDULE_ID) ?: return
        val occKey = intent.getStringExtra(EXTRA_OCCURRENCE_KEY) ?: ""
        val notificationId = intent.getIntExtra(EXTRA_NOTIFICATION_ID, 0)
        val nowMs = System.currentTimeMillis()

        if (notificationId > 0) {
            NotificationManagerCompat.from(context).cancel(notificationId)
        }

        when (action) {
            ACTION_SNOOZE_10 -> {
                val targetMs = nowMs + 10L * 60_000L
                val existing = NotificationScheduleStore.findSchedule(context, scheduleId)
                if (existing != null) {
                    val zdt = Instant.ofEpochMilli(targetMs).atZone(ZoneId.systemDefault())
                    val snoozed = existing.copy(
                        status = "snoozed",
                        scheduledAtUtcMs = targetMs,
                        snoozedUntilUtcMs = targetMs,
                        localDate = zdt.toLocalDate().toString(),
                        localTime = "%02d:%02d".format(zdt.hour, zdt.minute)
                    )
                    NotificationScheduleStore.updateSchedule(context, snoozed)
                    ProcuratorAlarmScheduler.scheduleSingleAlert(context, snoozed)
                }
                NotificationScheduleStore.enqueuePendingAction(context, scheduleId, occKey, "snooze_10", nowMs)
            }
            ACTION_MARK_DONE -> {
                // Queue completion for PIN-guarded SQLite sync when workspace opens/unlocks
                NotificationScheduleStore.enqueuePendingAction(context, scheduleId, occKey, "mark_done", nowMs)
                val existing = NotificationScheduleStore.findSchedule(context, scheduleId)
                if (existing != null && !existing.isRecurring) {
                    ProcuratorAlarmScheduler.cancelSchedule(context, existing.id, existing.alarmRequestCode)
                }
            }
            ACTION_DISMISS -> {
                // Dismiss NEVER marks linked tasks complete
                NotificationScheduleStore.enqueuePendingAction(context, scheduleId, occKey, "dismiss", nowMs)
            }
        }
    }
}
