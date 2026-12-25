package com.procurator.desktop

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import java.time.Instant
import java.time.ZoneId

class AlarmReceiver : BroadcastReceiver() {
    companion object {
        const val TAG = "ProcuratorAlarmRcvr"
        const val ACTION_TRIGGER_ALERT = "com.procurator.desktop.ACTION_TRIGGER_ALERT"
        const val EXTRA_SCHEDULE_ID = "extra_schedule_id"
        private const val GROUP_SUMMARY_KEY = "com.procurator.desktop.ALERT_GROUP"
        private const val GROUP_SUMMARY_NOTIFICATION_ID = 880001
    }

    override fun onReceive(context: Context, intent: Intent?) {
        val scheduleId = intent?.getStringExtra(EXTRA_SCHEDULE_ID)
            ?: intent?.data?.lastPathSegment
            ?: return

        val payload = NotificationScheduleStore.loadPayload(context) ?: return
        if (!payload.masterEnabled && scheduleId != "sched_test_android_offline") {
            return
        }

        val alert = payload.schedules.firstOrNull { it.id == scheduleId } ?: return
        if (alert.status != "scheduled" && alert.status != "snoozed") return

        val nowMs = System.currentTimeMillis()
        val isSnooze = alert.status == "snoozed" && alert.snoozedUntilUtcMs != null
        val deliveryKey = when {
            isSnooze -> "snooze:${alert.occurrenceKey}:${alert.snoozedUntilUtcMs}"
            alert.offsetMinutes > 0 -> "adv:${alert.offsetMinutes}:${alert.occurrenceKey}"
            else -> alert.occurrenceKey
        }

        if (NotificationScheduleStore.wasDeliveryKeySent(context, alert.id, deliveryKey)) {
            return
        }

        val localNow = Instant.ofEpochMilli(nowMs).atZone(ZoneId.systemDefault()).toLocalTime()
        val localHHMM = "%02d:%02d".format(localNow.hour, localNow.minute)
        val quietActive = payload.quietHours.enabled &&
            RecurrenceCalculator.isInQuietHours(localHHMM, payload.quietHours.start, payload.quietHours.end)

        if (!quietActive || alert.quietExempt) {
            postSystemNotification(context, alert)
        }

        NotificationScheduleStore.markDeliveryKeySent(context, alert.id, deliveryKey)

        // Advance recurring alarms natively without launching WebView/JS
        if (alert.isRecurring && alert.recurrenceSpec != null) {
            val minAfter = maxOf(nowMs + 1000L, alert.intendedAtUtcMs + 1000L)
            val next = RecurrenceCalculator.computeNextOccurrence(
                spec = alert.recurrenceSpec,
                offsetMinutes = alert.offsetMinutes,
                afterUtcMs = minAfter
            )
            if (next != null) {
                val updated = alert.copy(
                    status = "scheduled",
                    occurrenceKey = next.occurrenceKey,
                    scheduledAtUtcMs = next.scheduledAtUtcMs,
                    intendedAtUtcMs = next.intendedAtUtcMs,
                    localDate = next.localDate,
                    localTime = next.localTime,
                    snoozedUntilUtcMs = null
                )
                NotificationScheduleStore.updateSchedule(context, updated)
                ProcuratorAlarmScheduler.scheduleSingleAlert(context, updated)
                return
            }
        }

        val delivered = alert.copy(status = "delivered", snoozedUntilUtcMs = null)
        NotificationScheduleStore.updateSchedule(context, delivered)
    }

    private fun postSystemNotification(context: Context, alert: StoredAlertDescriptor) {
        NotificationChannelHelper.ensureChannels(context)
        val channelId = NotificationChannelHelper.resolveChannelId(alert.channelId, alert.module)

        val openIntent = Intent(context, MainActivity::class.java).apply {
            action = Intent.ACTION_VIEW
            data = Uri.parse("procurator://open?sid=${Uri.encode(alert.id)}&occ=${Uri.encode(alert.occurrenceKey)}")
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val contentPi = PendingIntent.getActivity(
            context,
            alert.alarmRequestCode,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val snoozeIntent = Intent(context, NotificationActionReceiver::class.java).apply {
            action = NotificationActionReceiver.ACTION_SNOOZE_10
            data = Uri.parse("procurator://action/snooze_10/${alert.id}")
            putExtra(NotificationActionReceiver.EXTRA_SCHEDULE_ID, alert.id)
            putExtra(NotificationActionReceiver.EXTRA_OCCURRENCE_KEY, alert.occurrenceKey)
            putExtra(NotificationActionReceiver.EXTRA_NOTIFICATION_ID, alert.alarmRequestCode)
        }
        val snoozePi = PendingIntent.getBroadcast(
            context,
            alert.alarmRequestCode + 100000,
            snoozeIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val dismissIntent = Intent(context, NotificationActionReceiver::class.java).apply {
            action = NotificationActionReceiver.ACTION_DISMISS
            data = Uri.parse("procurator://action/dismiss/${alert.id}")
            putExtra(NotificationActionReceiver.EXTRA_SCHEDULE_ID, alert.id)
            putExtra(NotificationActionReceiver.EXTRA_OCCURRENCE_KEY, alert.occurrenceKey)
            putExtra(NotificationActionReceiver.EXTRA_NOTIFICATION_ID, alert.alarmRequestCode)
        }
        val dismissPi = PendingIntent.getBroadcast(
            context,
            alert.alarmRequestCode + 200000,
            dismissIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val compatPriority = when (alert.priority) {
            "urgent", "high" -> NotificationCompat.PRIORITY_HIGH
            else -> NotificationCompat.PRIORITY_DEFAULT
        }

        val category = if (alert.module == "timers") {
            NotificationCompat.CATEGORY_ALARM
        } else {
            NotificationCompat.CATEGORY_REMINDER
        }

        val builder = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle(alert.publicTitle)
            .setContentText(alert.publicBody.ifBlank { "Scheduled Procurator alert" })
            .setStyle(NotificationCompat.BigTextStyle().bigText(alert.publicBody.ifBlank { "Scheduled Procurator alert" }))
            .setPriority(compatPriority)
            .setCategory(category)
            .setAutoCancel(true)
            .setContentIntent(contentPi)
            .setDeleteIntent(dismissPi)
            .setGroup(GROUP_SUMMARY_KEY)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .addAction(0, "Snooze 10 min", snoozePi)

        if (!alert.soundEnabled) {
            builder.setSilent(true)
        }

        if (alert.canMarkDone) {
            val doneIntent = Intent(context, NotificationActionReceiver::class.java).apply {
                action = NotificationActionReceiver.ACTION_MARK_DONE
                data = Uri.parse("procurator://action/mark_done/${alert.id}")
                putExtra(NotificationActionReceiver.EXTRA_SCHEDULE_ID, alert.id)
                putExtra(NotificationActionReceiver.EXTRA_OCCURRENCE_KEY, alert.occurrenceKey)
                putExtra(NotificationActionReceiver.EXTRA_NOTIFICATION_ID, alert.alarmRequestCode)
            }
            val donePi = PendingIntent.getBroadcast(
                context,
                alert.alarmRequestCode + 300000,
                doneIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            builder.addAction(0, "Mark Done", donePi)
        }

        try {
            val nm = NotificationManagerCompat.from(context)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !nm.areNotificationsEnabled()) {
                return
            }
            nm.notify(alert.alarmRequestCode, builder.build())

            // Update group summary when multiple notifications appear in the shade
            val summary = NotificationCompat.Builder(context, channelId)
                .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setContentTitle("Procurator Alerts")
                .setContentText("Scheduled workspace notifications")
                .setGroup(GROUP_SUMMARY_KEY)
                .setGroupSummary(true)
                .setAutoCancel(true)
                .setSilent(true)
                .build()
            nm.notify(GROUP_SUMMARY_NOTIFICATION_ID, summary)
        } catch (se: SecurityException) {
            Log.w(TAG, "POST_NOTIFICATIONS denied or revoked: ${se.message}")
        }
    }
}
