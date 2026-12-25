package com.procurator.desktop

import org.json.JSONObject
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.YearMonth
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.temporal.TemporalAdjusters

data class NextRecurrenceResult(
    val scheduledAtUtcMs: Long,
    val intendedAtUtcMs: Long,
    val occurrenceKey: String,
    val localDate: String,
    val localTime: String
)

object RecurrenceCalculator {

    fun isInQuietHours(localTimeHHMM: String, startHHMM: String, endHHMM: String): Boolean {
        val cur = parseMinutes(localTimeHHMM) ?: return false
        val start = parseMinutes(startHHMM) ?: return false
        val end = parseMinutes(endHHMM) ?: return false
        if (start == end) return false
        return if (start < end) {
            cur >= start && cur < end
        } else {
            cur >= start || cur < end
        }
    }

    private fun parseMinutes(hhmm: String): Int? {
        val parts = hhmm.trim().split(":")
        if (parts.size != 2) return null
        val h = parts[0].toIntOrNull() ?: return null
        val m = parts[1].toIntOrNull() ?: return null
        if (h !in 0..23 || m !in 0..59) return null
        return h * 60 + m
    }

    fun computeNextOccurrence(
        spec: JSONObject?,
        offsetMinutes: Int,
        afterUtcMs: Long,
        zoneId: ZoneId = ZoneId.systemDefault()
    ): NextRecurrenceResult? {
        if (spec == null) return null
        val mode = spec.optString("mode", "once").trim().lowercase()
        if (mode == "once" || mode == "after_completion") return null

        val anchorDateStr = spec.optString("anchorDate", "")
        val anchorTimeStr = spec.optString("anchorTime", "09:00")
        val endType = spec.optString("repeatEndType", "never")
        val endDateStr = spec.optString("repeatEndDate", "")

        val anchorDate = try {
            LocalDate.parse(anchorDateStr)
        } catch (_: Exception) {
            return null
        }
        val anchorTime = try {
            LocalTime.parse(anchorTimeStr)
        } catch (_: Exception) {
            LocalTime.of(9, 0)
        }
        val endDate = if (endType == "until_date" && endDateStr.isNotBlank()) {
            try {
                LocalDate.parse(endDateStr)
            } catch (_: Exception) {
                null
            }
        } else {
            null
        }

        val startZdt = Instant.ofEpochMilli(afterUtcMs).atZone(zoneId)
        val scanStartDate = maxOf(anchorDate, startZdt.toLocalDate().minusDays(1))

        if (mode == "hourly" || (mode == "interval" && spec.optInt("intervalHours", 0) > 0 && !spec.has("intervalValue"))) {
            val activeStart = spec.optInt("activeStartHour", 8).coerceIn(0, 23)
            val activeEnd = spec.optInt("activeEndHour", 22).coerceIn(0, 23)
            val step = spec.optInt("intervalHours", 1).coerceAtLeast(1)
            for (dOffset in 0..14) {
                val candDate = scanStartDate.plusDays(dOffset.toLong())
                if (endDate != null && candDate.isAfter(endDate)) return null
                var h = activeStart
                while (h <= activeEnd) {
                    val slotTime = LocalTime.of(h, 0)
                    val cand = evaluateCandidate(candDate, slotTime, offsetMinutes, afterUtcMs, endDate, zoneId)
                    if (cand != null) return cand
                    h += step
                }
            }
            return null
        }

        if (mode == "interval") {
            val intervalVal = spec.optInt("intervalValue", 1).coerceAtLeast(1)
            val unit = spec.optString("intervalUnit", "days").lowercase()
            var cursor = ZonedDateTime.of(anchorDate, anchorTime, zoneId)
            for (step in 0..730) {
                val curDate = cursor.toLocalDate()
                if (endDate != null && curDate.isAfter(endDate)) return null
                val cand = evaluateCandidate(curDate, cursor.toLocalTime(), offsetMinutes, afterUtcMs, endDate, zoneId)
                if (cand != null) return cand
                cursor = when (unit) {
                    "hours" -> cursor.plusHours(intervalVal.toLong())
                    "weeks" -> cursor.plusWeeks(intervalVal.toLong())
                    "months" -> ZonedDateTime.of(curDate.plusMonths(intervalVal.toLong()), anchorTime, zoneId)
                    else -> ZonedDateTime.of(curDate.plusDays(intervalVal.toLong()), anchorTime, zoneId)
                }
            }
            return null
        }

        val weekdaysSet = mutableSetOf<Int>()
        val weekdaysArr = spec.optJSONArray("weekdays")
        if (weekdaysArr != null) {
            for (i in 0 until weekdaysArr.length()) {
                weekdaysSet.add(weekdaysArr.optInt(i, -1))
            }
        }

        val maxDays = if (mode == "yearly") 400 else 120
        for (dOffset in 0..maxDays) {
            val candDate = scanStartDate.plusDays(dOffset.toLong())
            if (candDate.isBefore(anchorDate)) continue
            if (endDate != null && candDate.isAfter(endDate)) return null
            if (!matchesDate(mode, candDate, anchorDate, weekdaysSet, spec)) continue

            val cand = evaluateCandidate(candDate, anchorTime, offsetMinutes, afterUtcMs, endDate, zoneId)
            if (cand != null) return cand
        }
        return null
    }

    private fun evaluateCandidate(
        occDate: LocalDate,
        occTime: LocalTime,
        offsetMinutes: Int,
        afterUtcMs: Long,
        endDate: LocalDate?,
        zoneId: ZoneId
    ): NextRecurrenceResult? {
        if (endDate != null && occDate.isAfter(endDate)) return null
        val intendedZdt = ZonedDateTime.of(occDate, occTime, zoneId)
        val schedZdt = if (offsetMinutes > 0) intendedZdt.minusMinutes(offsetMinutes.toLong()) else intendedZdt
        val schedMs = schedZdt.toInstant().toEpochMilli()
        if (schedMs <= afterUtcMs) return null

        val localTimeStr = "%02d:%02d".format(occTime.hour, occTime.minute)
        val schedTimeStr = "%02d:%02d".format(schedZdt.hour, schedZdt.minute)
        return NextRecurrenceResult(
            scheduledAtUtcMs = schedMs,
            intendedAtUtcMs = intendedZdt.toInstant().toEpochMilli(),
            occurrenceKey = "${occDate}T$localTimeStr",
            localDate = schedZdt.toLocalDate().toString(),
            localTime = schedTimeStr
        )
    }

    private fun matchesDate(
        mode: String,
        date: LocalDate,
        anchor: LocalDate,
        weekdays: Set<Int>,
        spec: JSONObject
    ): Boolean {
        // JS getDay(): 0=Sun .. 6=Sat; java.time DayOfWeek: 1=Mon .. 7=Sun -> (value % 7)
        val jsDow = date.dayOfWeek.value % 7
        return when (mode) {
            "daily" -> true
            "weekly" -> jsDow == (anchor.dayOfWeek.value % 7)
            "every_n_weeks" -> {
                val targetWeekdays = if (weekdays.isEmpty()) setOf(anchor.dayOfWeek.value % 7) else weekdays
                if (!targetWeekdays.contains(jsDow)) return false
                val nWeeks = spec.optInt("intervalValue", 2).coerceAtLeast(1)
                val anchorSunday = anchor.with(TemporalAdjusters.previousOrSame(DayOfWeek.SUNDAY))
                val dateSunday = date.with(TemporalAdjusters.previousOrSame(DayOfWeek.SUNDAY))
                val weeksBetween = java.time.temporal.ChronoUnit.WEEKS.between(anchorSunday, dateSunday)
                weeksBetween >= 0 && (weeksBetween % nWeeks) == 0L
            }
            "weekdays" -> jsDow in 1..5
            "weekends" -> jsDow == 0 || jsDow == 6
            "specific_weekdays" -> weekdays.isEmpty() || weekdays.contains(jsDow)
            "monthly" -> {
                val dom = if (spec.has("dayOfMonth")) spec.optInt("dayOfMonth", anchor.dayOfMonth) else anchor.dayOfMonth
                val maxDom = YearMonth.from(date).lengthOfMonth()
                date.dayOfMonth == minOf(maxOf(1, dom), maxDom)
            }
            "last_day_of_month" -> date.dayOfMonth == YearMonth.from(date).lengthOfMonth()
            "nth_weekday" -> {
                val targetDow = if (spec.has("nthWeekday")) spec.optInt("nthWeekday", anchor.dayOfWeek.value % 7) else (anchor.dayOfWeek.value % 7)
                if (jsDow != targetDow) return false
                val nth = spec.optInt("nthWeek", 1)
                if (nth == -1) {
                    date.plusDays(7).month != date.month
                } else {
                    val occurrenceIndex = ((date.dayOfMonth - 1) / 7) + 1
                    occurrenceIndex == nth
                }
            }
            "yearly" -> date.month == anchor.month && date.dayOfMonth == minOf(anchor.dayOfMonth, YearMonth.from(date).lengthOfMonth())
            else -> false
        }
    }
}
