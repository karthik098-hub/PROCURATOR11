package com.procurator.desktop

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build

object NotificationChannelHelper {
    const val CHANNEL_REMINDERS = "procurator_reminders"
    const val CHANNEL_TASKS = "procurator_tasks"
    const val CHANNEL_CALENDAR = "procurator_calendar"
    const val CHANNEL_HABITS = "procurator_habits"
    const val CHANNEL_REVISIONS = "procurator_revisions"
    const val CHANNEL_MILESTONES = "procurator_milestones"
    const val CHANNEL_TIMERS = "procurator_timers"
    const val CHANNEL_TEST = "procurator_test"

    private data class ChannelSpec(
        val id: String,
        val name: String,
        val description: String,
        val importance: Int
    )

    private val specs = listOf(
        ChannelSpec(CHANNEL_REMINDERS, "Reminders & Alerts", "Scheduled personal reminders", NotificationManager.IMPORTANCE_HIGH),
        ChannelSpec(CHANNEL_TASKS, "Tasks & Deadlines", "Opt-in due alerts for scheduled tasks", NotificationManager.IMPORTANCE_HIGH),
        ChannelSpec(CHANNEL_CALENDAR, "Calendar & Study Blocks", "Upcoming calendar and study block alerts", NotificationManager.IMPORTANCE_HIGH),
        ChannelSpec(CHANNEL_HABITS, "Habit Check-Ins", "Opt-in daily habit check-in reminders", NotificationManager.IMPORTANCE_DEFAULT),
        ChannelSpec(CHANNEL_REVISIONS, "Revision & Review", "Opt-in spaced revision review alerts", NotificationManager.IMPORTANCE_DEFAULT),
        ChannelSpec(CHANNEL_MILESTONES, "Project Milestones", "Opt-in milestone deadline notifications", NotificationManager.IMPORTANCE_HIGH),
        ChannelSpec(CHANNEL_TIMERS, "Countdown Timers", "Active countdown session completion alarms", NotificationManager.IMPORTANCE_HIGH),
        ChannelSpec(CHANNEL_TEST, "Notification Diagnostics", "Scheduled offline test notifications", NotificationManager.IMPORTANCE_HIGH)
    )

    fun ensureChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        for (spec in specs) {
            val channel = NotificationChannel(spec.id, spec.name, spec.importance).apply {
                description = spec.description
                enableVibration(true)
            }
            manager.createNotificationChannel(channel)
        }
    }

    fun resolveChannelId(rawChannelId: String?, module: String?): String {
        if (!rawChannelId.isNullOrBlank() && specs.any { it.id == rawChannelId }) {
            return rawChannelId
        }
        return when (module) {
            "tasks" -> CHANNEL_TASKS
            "calendar" -> CHANNEL_CALENDAR
            "habits" -> CHANNEL_HABITS
            "revisions" -> CHANNEL_REVISIONS
            "milestones" -> CHANNEL_MILESTONES
            "timers" -> CHANNEL_TIMERS
            "test" -> CHANNEL_TEST
            else -> CHANNEL_REMINDERS
        }
    }
}
