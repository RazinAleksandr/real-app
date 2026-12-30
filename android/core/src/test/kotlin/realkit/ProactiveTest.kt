// The proactive layer on realkit-check's examples (ios/RealKit proactive.swift).
package realkit

import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ProactiveTest {
    private val now = 1_800_000_000_000L // 08:00 UTC
    private val utc = ZoneId.of("UTC")

    private fun moment(id: String, kind: String, chat: String? = null, status: String = "shown", action: String = "send", at: Long = 0, more: String = "") =
        """{"id":"$id","kind":"$kind","spaceId":"acme","projectId":null,"agentId":${chat?.let { "\"$it\"" }},"title":"T $id","why":"w","evidence":"e","draft":"d","action":"$action","status":"$status","createdAt":$at,"shownAt":$at,"confidence":0.5,"model":"x"$more}"""

    private val p = assertNotNull(Proactive.picture("""{"spaces":{"acme":"high","side":"light","personal":"off"},"projects":{"acme/api":"off","acmeish/x":"high"},"muted":{"side":["owed"]},"quiet":{"from":22,"to":9},
        "learned":{"acme/owed":{"useful":0.5,"n":1}},"looking":[],"today":{"date":"2027-01-15","spaces":{"acme":{"looks":3,"costUsd":0.01}}},"moments":[
        ${moment("m1", "unfinished", "c1", at = now - 60_000)},${moment("m2", "owed", "c2", action = "draft", at = now - 30_000)},${moment("m3", "idea", action = "new_chat", at = now - 90_000)},
        ${moment("m4", "next_step", "c4", "snoozed", at = now, more = ",\"snoozedUntil\":${now + 1000}")},
        ${moment("m5", "unfinished", "c5", "accepted", at = now, more = ",\"answer\":\"sent\",\"answeredAt\":${now - 3_600_000}")},
        ${moment("m6", "unfinished", "c6", "accepted", at = now, more = ",\"answer\":\"sent\",\"answeredAt\":${now - 3 * 3_600_000}")},
        ${moment("m7", "a_new_kind", "c7", "resolved", at = now)}]}"""))
    private val byId = p.moments.associateBy { it.id }

    @Test fun `the computer's picture`() {
        assertEquals(listOf(ProactiveLevel.HIGH, ProactiveLevel.OFF, ProactiveLevel.OFF), listOf("acme", "personal", "unknown").map(p::level))
        assertEquals(listOf("m2", "m1", "m3"), p.waiting.map { it.id })
        assertEquals(listOf("m1", null, null), listOf("c1", "c4", "c7").map { p.moment(it)?.id })
        assertEquals(listOf("m4") to listOf("m5", "m6"), p.later.map { it.id } to p.answered.map { it.id })
        assertEquals(3, p.today?.spaces?.get("acme")?.looks)
        assertEquals(listOf("api"), p.ownLevels("acme").map { it.first })
        assertEquals(listOf("m5", null, null), listOf("c5", "c6", "c1").map { p.toRate(it, now)?.id })
        for (bad in listOf("""{"levels":{"spaces":{},"projects":{}},"suggestions":[],"learned":{}}""", "<!doctype html>", "")) assertNull(Proactive.picture(bad), bad)
        assertEquals(Proactive.Orb.OFF, Proactive.picture("""{"spaces":{},"moments":[]}""")?.orb(now, utc))
    }

    @Test fun orb() {
        val none = p.copy(moments = emptyList())
        val states = listOf(
            p, p.copy(looking = listOf("acme")), none, none.copy(quiet = Proactive.Quiet(9, 12)),
            none.copy(quiet = null, spaces = mapOf("acme" to "off"), projects = mapOf("acme/api" to "light")), none.copy(quiet = null, spaces = mapOf("acme" to "off"), projects = emptyMap()),
        ).map { it.orb(now, utc).name }
        assertEquals(listOf("HAS", "LOOKING", "PAUSED", "QUIET", "QUIET", "OFF"), states)
        val night = Proactive.Quiet(22, 9)
        assertTrue(listOf(22, 23, 0, 8).all { it in night } && listOf(9, 21).none { it in night })
        assertTrue(12 in Proactive.Quiet(12, 14) && 14 !in Proactive.Quiet(12, 14))
        assertEquals(listOf("acme", "acme", "side", null), listOf(
            p.startSpace(listOf("side", "acme"), "side"), p.startSpace(listOf("side", "acme"), null), p.startSpace(listOf("side"), "side"), p.startSpace(emptyList(), "side")))
    }

    @Test fun answers() {
        fun hour(ms: Long) = java.time.Instant.ofEpochMilli(ms).atZone(utc).hour
        val morning = LaterChoice.all(now, Proactive.Quiet(22, 7), utc)
        val evening = LaterChoice.all(now + 10 * 3_600_000, null, utc)
        assertEquals(listOf("In 1 Hour" to 9, "This Evening" to 18, "Tomorrow Morning" to 7), morning.map { it.title to hour(it.at) })
        assertEquals(listOf("In 1 Hour" to 19, "Tomorrow Morning" to 9), evening.map { it.title to hour(it.at) })
        val bodies = listOf(MomentAnswer.Yes(), MomentAnswer.Yes(true), MomentAnswer.Started("c9"), MomentAnswer.Later(now), MomentAnswer.No("mute"), MomentAnswer.Rate(0), MomentAnswer.Comment("x"), MomentAnswer.Seen)
        assertEquals(listOf("yes{}", """yes{"edit":true}""", """yes{"started":"c9"}""", """later{"until":$now}""", """no{"reason":"mute"}""", """feedback{"rating":0}""", """feedback{"comment":"x"}""", "seen{}"), bodies.map { it.verb + it.body })
        assertEquals("Yes, send" to true, byId["m1"]!!.let { it.yesLabel to it.canEdit })
        assertEquals("Yes, type it" to false, byId["m2"]!!.let { it.yesLabel to it.canEdit })
        assertEquals(listOf("Yes, new chat…", "A New Kind", "Sent"), listOf(byId["m3"]!!.yesLabel, byId["m7"]!!.kindName, byId["m5"]!!.answerName))
        fun look(s: String) = RealJson.decodeFromString<MomentLook>(s).text
        assertEquals("Found 1 moment.", look("""{"moments":[${moment("m1", "idea")}]}"""))
        assertEquals("All handled.", look("""{"moments":[],"silentReason":"All handled."}"""))
        assertTrue("80%" in look("""{"skipped":"budget_91pct","moments":[]}"""))
        assertEquals("No look this time.", look("""{"skipped":"judge_failed: x","moments":[]}"""))
    }

    @Test fun `two machines make one picture`() {
        val s = "~hostB000"
        val night = Proactive.Quiet(22, 9)
        val other = Proactive(mapOf("acme" to "light"), mapOf("acme/api" to "high"), moments = listOf(byId["m1"]!!), today = Proactive.Today(mapOf("acme" to Proactive.Day(1))), looking = listOf("acme"))
        val home = other.copy(looking = emptyList(), quiet = night)
        val both = assertNotNull(Proactive.merged(listOf(null to home, s to other, "~hostC000" to null)))
        assertEquals(setOf("c1", "c1$s"), both.waiting.map { it.agentId }.toSet<String?>())
        assertEquals("acme$s", both.moment("c1$s")?.spaceId)
        assertEquals(ProactiveLevel.LIGHT to listOf("api"), both.level("acme$s") to both.ownLevels("acme$s").map { it.first })
        assertEquals(listOf("acme$s") to 1, both.looking to both.today?.spaces?.get("acme$s")?.looks)
        assertNull(both.quiet)
        assertEquals(night, Proactive.merged(listOf(null to home, s to home))?.quiet)
        assertNull(Proactive.merged(listOf(null to null, s to null)))
        assertFalse(MomentPlan("new_chat", spaceId = "acme").onMachine(s).spaceId == "acme")
    }
}
