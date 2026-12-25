package com.procurator.desktop

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.ZoneId
import java.time.ZonedDateTime

class RecurrenceCalculatorTest {

    @Test
    fun dailyRecurrencePreservesLocalWallClockHourAcrossDstSpringForward() {
        val nyZone = ZoneId.of("America/New_York")
        // 2026-03-08 is US Spring Forward (02:00 jumps to 03:00)
        val spec = JSONObject().apply {
            put("mode", "daily")
            put("anchorDate", "2026-03-07")
            put("anchorTime", "09:00")
            put("repeatEndType", "never")
        }
        val mar7At9Utc = ZonedDateTime.of(2026, 3, 7, 9, 0, 0, 0, nyZone).toInstant().toEpochMilli()
        val next = RecurrenceCalculator.computeNextOccurrence(spec, 0, mar7At9Utc + 1000L, nyZone)
        assertNotNull(next)
        assertEquals("2026-03-08", next!!.localDate)
        assertEquals("09:00", next.localTime)

        val resolved = Instant.ofEpochMilli(next.scheduledAtUtcMs).atZone(nyZone)
        assertEquals(9, resolved.hour)
        assertEquals(0, resolved.minute)
    }

    @Test
    fun respectEndDateStopsAfterFinalDay() {
        val utc = ZoneId.of("UTC")
        val spec = JSONObject().apply {
            put("mode", "daily")
            put("anchorDate", "2026-04-01")
            put("anchorTime", "08:30")
            put("repeatEndType", "until_date")
            put("repeatEndDate", "2026-04-02")
        }
        val apr2Utc = ZonedDateTime.of(2026, 4, 2, 8, 30, 0, 0, utc).toInstant().toEpochMilli()
        val next = RecurrenceCalculator.computeNextOccurrence(spec, 0, apr2Utc + 1000L, utc)
        assertNull(next)
    }

    @Test
    fun advanceOffsetShiftsLocalTriggerCorrectly() {
        val utc = ZoneId.of("UTC")
        val spec = JSONObject().apply {
            put("mode", "weekly")
            put("anchorDate", "2026-05-04")
            put("anchorTime", "10:00")
            put("repeatEndType", "never")
        }
        val may4Utc = ZonedDateTime.of(2026, 5, 4, 10, 0, 0, 0, utc).toInstant().toEpochMilli()
        val next = RecurrenceCalculator.computeNextOccurrence(spec, 15, may4Utc + 1000L, utc)
        assertNotNull(next)
        assertEquals("2026-05-11", next!!.localDate)
        assertEquals("09:45", next.localTime)
        assertEquals("2026-05-11T10:00", next.occurrenceKey)
    }

    @Test
    fun quietHoursWrapAroundMidnightCorrectly() {
        assertTrue(RecurrenceCalculator.isInQuietHours("23:15", "22:00", "07:00"))
        assertTrue(RecurrenceCalculator.isInQuietHours("06:45", "22:00", "07:00"))
        assertFalse(RecurrenceCalculator.isInQuietHours("07:00", "22:00", "07:00"))
        assertFalse(RecurrenceCalculator.isInQuietHours("14:00", "22:00", "07:00"))
    }
}
