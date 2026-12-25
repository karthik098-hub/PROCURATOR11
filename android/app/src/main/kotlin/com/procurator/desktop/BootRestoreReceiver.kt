package com.procurator.desktop

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class BootRestoreReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        val allowed = setOf(
            Intent.ACTION_BOOT_COMPLETED,
            Intent.ACTION_LOCKED_BOOT_COMPLETED,
            Intent.ACTION_MY_PACKAGE_REPLACED,
            Intent.ACTION_TIME_CHANGED,
            Intent.ACTION_TIMEZONE_CHANGED
        )
        if (!allowed.contains(action)) return

        val payload = NotificationScheduleStore.loadPayload(context) ?: return
        if (!payload.masterEnabled) {
            ProcuratorAlarmScheduler.cancelAllFromPayload(context, payload)
            return
        }

        // Restore strictly future alerts only; missed alerts are summarized inside Procurator on next open
        val nowMs = System.currentTimeMillis()
        val futureOnly = payload.copy(
            schedules = payload.schedules.filter {
                (it.status == "scheduled" || it.status == "snoozed") && it.scheduledAtUtcMs > nowMs - 10_000L
            }
        )
        ProcuratorAlarmScheduler.syncAll(context, payload, futureOnly)
    }
}
