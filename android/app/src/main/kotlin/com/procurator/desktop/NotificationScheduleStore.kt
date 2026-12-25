package com.procurator.desktop

import android.content.Context
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

data class QuietHoursConfig(
    val enabled: Boolean,
    val start: String,
    val end: String,
    val urgentBypass: Boolean
)

data class StoredAlertDescriptor(
    val id: String,
    val alarmRequestCode: Int,
    val module: String,
    val sourceType: String,
    val entityId: String,
    val occurrenceKey: String,
    val offsetMinutes: Int,
    val revision: Long,
    val status: String,
    val scheduledAtUtcMs: Long,
    val intendedAtUtcMs: Long,
    val localDate: String,
    val localTime: String,
    val snoozedUntilUtcMs: Long?,
    val preciseTiming: Boolean,
    val isRecurring: Boolean,
    val recurrenceSpec: JSONObject?,
    val priority: String,
    val channelId: String,
    val publicTitle: String,
    val publicBody: String,
    val deepLinkRoute: String,
    val canMarkDone: Boolean,
    val soundEnabled: Boolean,
    val quietExempt: Boolean
)

data class StoredSchedulePayload(
    val schemaVersion: Int,
    val scheduleEpoch: Long,
    val masterEnabled: Boolean,
    val hideSensitivePreviews: Boolean,
    val timezone: String,
    val quietHours: QuietHoursConfig,
    val missedPolicy: String,
    val schedules: List<StoredAlertDescriptor>
)

object NotificationScheduleStore {
    private const val PAYLOAD_FILE = "procurator_schedule_payload.json"
    private const val DELIVERED_FILE = "procurator_delivered_keys.json"
    private const val PENDING_ACTIONS_FILE = "procurator_pending_actions.json"
    private const val PENDING_DEEP_LINK_FILE = "procurator_pending_deep_link.txt"

    private fun safeStorageDir(context: Context): File {
        val storageCtx = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            context.createDeviceProtectedStorageContext()
        } else {
            context
        }
        return storageCtx.filesDir
    }

    @Synchronized
    fun savePayloadJson(context: Context, jsonStr: String): StoredSchedulePayload? {
        val parsed = parsePayload(jsonStr) ?: return null
        val file = File(safeStorageDir(context), PAYLOAD_FILE)
        val tmp = File(safeStorageDir(context), "$PAYLOAD_FILE.tmp")
        tmp.writeText(jsonStr, Charsets.UTF_8)
        tmp.renameTo(file)
        return parsed
    }

    @Synchronized
    fun loadPayload(context: Context): StoredSchedulePayload? {
        val file = File(safeStorageDir(context), PAYLOAD_FILE)
        if (!file.exists()) return null
        return try {
            parsePayload(file.readText(Charsets.UTF_8))
        } catch (_: Exception) {
            null
        }
    }

    @Synchronized
    fun savePayload(context: Context, payload: StoredSchedulePayload) {
        val root = serializePayload(payload)
        val file = File(safeStorageDir(context), PAYLOAD_FILE)
        val tmp = File(safeStorageDir(context), "$PAYLOAD_FILE.tmp")
        tmp.writeText(root.toString(), Charsets.UTF_8)
        tmp.renameTo(file)
    }

    @Synchronized
    fun findSchedule(context: Context, scheduleId: String): StoredAlertDescriptor? {
        val payload = loadPayload(context) ?: return null
        return payload.schedules.firstOrNull { it.id == scheduleId }
    }

    @Synchronized
    fun updateSchedule(context: Context, updated: StoredAlertDescriptor) {
        val payload = loadPayload(context) ?: return
        val nextList = payload.schedules.map { if (it.id == updated.id) updated else it }
        savePayload(context, payload.copy(schedules = nextList))
    }

    @Synchronized
    fun upsertSchedule(context: Context, descriptor: StoredAlertDescriptor) {
        val payload = loadPayload(context) ?: StoredSchedulePayload(
            schemaVersion = 1,
            scheduleEpoch = 1L,
            masterEnabled = true,
            hideSensitivePreviews = true,
            timezone = java.util.TimeZone.getDefault().id,
            quietHours = QuietHoursConfig(false, "22:00", "07:00", true),
            missedPolicy = "summarize",
            schedules = emptyList()
        )
        val filtered = payload.schedules.filter { it.id != descriptor.id } + descriptor
        savePayload(context, payload.copy(schedules = filtered))
    }

    @Synchronized
    fun removeSchedule(context: Context, scheduleId: String) {
        val payload = loadPayload(context) ?: return
        savePayload(context, payload.copy(schedules = payload.schedules.filter { it.id != scheduleId }))
    }

    @Synchronized
    fun wasDeliveryKeySent(context: Context, scheduleId: String, deliveryKey: String): Boolean {
        val map = loadDeliveredMap(context)
        return map.optString(scheduleId, "") == deliveryKey
    }

    @Synchronized
    fun markDeliveryKeySent(context: Context, scheduleId: String, deliveryKey: String) {
        val map = loadDeliveredMap(context)
        map.put(scheduleId, deliveryKey)
        // Cap dedupe map size to 1000 keys
        if (map.length() > 1000) {
            val keys = map.keys().asSequence().take(200).toList()
            for (k in keys) map.remove(k)
        }
        val file = File(safeStorageDir(context), DELIVERED_FILE)
        file.writeText(map.toString(), Charsets.UTF_8)
    }

    @Synchronized
    fun enqueuePendingAction(
        context: Context,
        scheduleId: String,
        occurrenceKey: String,
        action: String,
        triggeredAtUtcMs: Long
    ) {
        val arr = loadPendingActionsArray(context)
        val item = JSONObject().apply {
            put("actionId", "${action}_${scheduleId}_${triggeredAtUtcMs}")
            put("scheduleId", scheduleId)
            put("occurrenceKey", occurrenceKey)
            put("action", action)
            put("triggeredAtUtcMs", triggeredAtUtcMs)
        }
        arr.put(item)
        File(safeStorageDir(context), PENDING_ACTIONS_FILE).writeText(arr.toString(), Charsets.UTF_8)
    }

    @Synchronized
    fun consumePendingActionsJson(context: Context): String {
        val file = File(safeStorageDir(context), PENDING_ACTIONS_FILE)
        if (!file.exists()) return "[]"
        val text = try {
            file.readText(Charsets.UTF_8).trim().ifEmpty { "[]" }
        } catch (_: Exception) {
            "[]"
        }
        file.delete()
        return text
    }

    @Synchronized
    fun setPendingDeepLink(context: Context, routeOrSid: String) {
        if (routeOrSid.isBlank()) return
        File(safeStorageDir(context), PENDING_DEEP_LINK_FILE).writeText(routeOrSid.trim(), Charsets.UTF_8)
    }

    @Synchronized
    fun consumePendingDeepLink(context: Context): String {
        val file = File(safeStorageDir(context), PENDING_DEEP_LINK_FILE)
        if (!file.exists()) return ""
        val text = try {
            file.readText(Charsets.UTF_8).trim()
        } catch (_: Exception) {
            ""
        }
        file.delete()
        return text
    }

    private fun loadDeliveredMap(context: Context): JSONObject {
        val file = File(safeStorageDir(context), DELIVERED_FILE)
        if (!file.exists()) return JSONObject()
        return try {
            JSONObject(file.readText(Charsets.UTF_8))
        } catch (_: Exception) {
            JSONObject()
        }
    }

    private fun loadPendingActionsArray(context: Context): JSONArray {
        val file = File(safeStorageDir(context), PENDING_ACTIONS_FILE)
        if (!file.exists()) return JSONArray()
        return try {
            JSONArray(file.readText(Charsets.UTF_8))
        } catch (_: Exception) {
            JSONArray()
        }
    }

    fun parsePayload(jsonStr: String): StoredSchedulePayload? {
        return try {
            val root = JSONObject(jsonStr)
            val quietObj = root.optJSONObject("quietHours") ?: JSONObject()
            val quietHours = QuietHoursConfig(
                enabled = quietObj.optBoolean("enabled", false),
                start = quietObj.optString("start", "22:00"),
                end = quietObj.optString("end", "07:00"),
                urgentBypass = quietObj.optBoolean("urgentBypass", true)
            )
            val arr = root.optJSONArray("schedules") ?: JSONArray()
            val list = ArrayList<StoredAlertDescriptor>(arr.length())
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val snoozeVal = if (obj.isNull("snoozedUntilUtcMs")) null else obj.optLong("snoozedUntilUtcMs")
                list.add(
                    StoredAlertDescriptor(
                        id = obj.getString("id"),
                        alarmRequestCode = obj.optInt("alarmRequestCode", obj.getString("id").hashCode() and 0x7fffffff),
                        module = obj.optString("module", "reminders"),
                        sourceType = obj.optString("sourceType", "reminder"),
                        entityId = obj.optString("entityId", ""),
                        occurrenceKey = obj.optString("occurrenceKey", ""),
                        offsetMinutes = obj.optInt("offsetMinutes", 0),
                        revision = obj.optLong("revision", 1L),
                        status = obj.optString("status", "scheduled"),
                        scheduledAtUtcMs = obj.optLong("scheduledAtUtcMs", 0L),
                        intendedAtUtcMs = obj.optLong("intendedAtUtcMs", 0L),
                        localDate = obj.optString("localDate", ""),
                        localTime = obj.optString("localTime", ""),
                        snoozedUntilUtcMs = snoozeVal,
                        preciseTiming = obj.optBoolean("preciseTiming", false),
                        isRecurring = obj.optBoolean("isRecurring", false),
                        recurrenceSpec = obj.optJSONObject("recurrenceSpec"),
                        priority = obj.optString("priority", "normal"),
                        channelId = obj.optString("channelId", NotificationChannelHelper.CHANNEL_REMINDERS),
                        publicTitle = obj.optString("publicTitle", "Procurator Reminder"),
                        publicBody = obj.optString("publicBody", ""),
                        deepLinkRoute = obj.optString("deepLinkRoute", "reminders"),
                        canMarkDone = obj.optBoolean("canMarkDone", false),
                        soundEnabled = obj.optBoolean("soundEnabled", true),
                        quietExempt = obj.optBoolean("quietExempt", false)
                    )
                )
            }
            StoredSchedulePayload(
                schemaVersion = root.optInt("schemaVersion", 1),
                scheduleEpoch = root.optLong("scheduleEpoch", 1L),
                masterEnabled = root.optBoolean("masterEnabled", false),
                hideSensitivePreviews = root.optBoolean("hideSensitivePreviews", true),
                timezone = root.optString("timezone", "UTC"),
                quietHours = quietHours,
                missedPolicy = root.optString("missedPolicy", "summarize"),
                schedules = list
            )
        } catch (_: Exception) {
            null
        }
    }

    private fun serializePayload(payload: StoredSchedulePayload): JSONObject {
        val arr = JSONArray()
        for (s in payload.schedules) {
            arr.put(JSONObject().apply {
                put("id", s.id)
                put("alarmRequestCode", s.alarmRequestCode)
                put("module", s.module)
                put("sourceType", s.sourceType)
                put("entityId", s.entityId)
                put("occurrenceKey", s.occurrenceKey)
                put("offsetMinutes", s.offsetMinutes)
                put("revision", s.revision)
                put("status", s.status)
                put("scheduledAtUtcMs", s.scheduledAtUtcMs)
                put("intendedAtUtcMs", s.intendedAtUtcMs)
                put("localDate", s.localDate)
                put("localTime", s.localTime)
                put("snoozedUntilUtcMs", s.snoozedUntilUtcMs ?: JSONObject.NULL)
                put("preciseTiming", s.preciseTiming)
                put("isRecurring", s.isRecurring)
                put("recurrenceSpec", s.recurrenceSpec ?: JSONObject.NULL)
                put("priority", s.priority)
                put("channelId", s.channelId)
                put("publicTitle", s.publicTitle)
                put("publicBody", s.publicBody)
                put("deepLinkRoute", s.deepLinkRoute)
                put("canMarkDone", s.canMarkDone)
                put("soundEnabled", s.soundEnabled)
                put("quietExempt", s.quietExempt)
            })
        }
        return JSONObject().apply {
            put("schemaVersion", payload.schemaVersion)
            put("scheduleEpoch", payload.scheduleEpoch)
            put("masterEnabled", payload.masterEnabled)
            put("hideSensitivePreviews", payload.hideSensitivePreviews)
            put("timezone", payload.timezone)
            put("quietHours", JSONObject().apply {
                put("enabled", payload.quietHours.enabled)
                put("start", payload.quietHours.start)
                put("end", payload.quietHours.end)
                put("urgentBypass", payload.quietHours.urgentBypass)
            })
            put("missedPolicy", payload.missedPolicy)
            put("schedules", arr)
        }
    }
}
