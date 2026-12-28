// The Map and its teams: the checks of ios/RealKit's realkit-check/teams.swift on the same examples, the layout against
// the web's (map-layout.json, written by scripts/generate.mjs) and the camera.
package realkit

import java.time.ZoneOffset
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.serialization.Serializable

private fun chat(id: String, status: String = "idle", parent: String? = null, active: Double = 100.0, space: String = "acme", archived: Boolean = false, reply: String? = null) =
    Agent(id, name = id, status = status, spaceId = space, lastActive = active, archived = archived, lastPrompt = "task of $id", parent = parent, lastReply = reply)

private fun link(s: String, t: String, since: Number?, at: Number?) = TeamLink(s, t, since?.toDouble(), at?.toDouble())

class TeamTest {
    @Test fun `the computer's links are read, an older one's and what is no graph are none`() {
        val graph = """{"nodes":[],"edges":[{"source":"space:a","target":"l","type":"contains"},{"source":"l","target":"h","type":"delegates","since":5,"at":9},{"source":"l","target":"g","type":"delegates","since":null,"at":null},{"source":"l","target":"b","type":"branches"}]}"""
        assertEquals(listOf(link("l", "h", 5, 9), link("l", "g", null, null)), TeamLinks.decode(graph))
        val old = TeamLinks.decode("""{"nodes":[],"edges":[{"source":"l","target":"h","type":"delegates"}]}""")
        assertNull(old)
        assertTrue(Team.all(listOf(chat("l"), chat("h", parent = "l")), TeamLinks.merge(listOf(null to old))).isEmpty())
        assertNull(TeamLinks.decode("nope"))
    }

    private fun leads(agents: List<Agent>, vararg links: TeamLink) = Team.all(agents, links.toList()).joinToString(" ") { t -> "${t.id}:${t.helpers.joinToString("+") { it.id }}" }

    @Test fun `who leads`() {
        val two = listOf(chat("a"), chat("b"))
        assertEquals("", leads(two))
        assertEquals("", leads(emptyList(), link("a", "b", 1, 1)))
        assertEquals("a:b", leads(listOf(chat("a"), chat("b", parent = "a")), link("b", "a", 1, 9), link("a", "b", null, null)), "the chat that made the other leads it")
        assertEquals("a:b", leads(two, link("a", "b", 1, 1)))
        assertEquals("b:a", leads(two, link("a", "b", 5, 9), link("b", "a", 3, 4)), "both wrote: the first one")
        assertTrue("b:" in leads(two + chat("c"), link("a", "b", null, 5), link("b", "a", null, 6), link("b", "c", 1, 1)), "times not known: who writes to more chats")
        assertEquals("a:c", leads(listOf(chat("a"), chat("b", archived = true), chat("c")), link("a", "b", 1, 1), link("a", "c", 1, 1)))
        assertEquals("", leads(listOf(chat("a", archived = true), chat("b")), link("a", "b", 1, 1)))
    }

    @Test fun `a helper that leads its own chats has its own team`() {
        val teams = Team.all(listOf(chat("a"), chat("b", parent = "a", space = "x"), chat("c", parent = "b", space = "y")), listOf(link("a", "b", 1, 1), link("b", "c", 1, 1)))
        assertEquals(listOf("a", "b"), teams.map { it.id })
        assertEquals("b", Team.of("b", teams)?.id)
        assertEquals("b", Team.of("c", teams)?.id)
        assertEquals(setOf("a", "b"), Team.of("a", teams)?.ids)
        assertNull(Team.of("z", teams))
        assertNull(Team.of(null, teams))
    }

    @Test fun `where the work stands, its words and times`() {
        val h = listOf(
            chat("needs", "needs_input", active = 60.0, reply = "Which one?"), chat("failed", "failed"), chat("quiet", "dormant", active = 50.0), chat("busy", "working"),
            chat("back", active = 95.0, reply = "Done."), chat("again", active = 40.0), chat("made", parent = "l"),
        )
        val links = listOf(link("l", "made", null, null)) + listOf("needs", "failed", "quiet", "busy", "back").map { link("l", it, 10, 20) } +
            listOf(link("back", "l", 90, 90), link("l", "again", 10, 80), link("again", "l", 30, 30))
        val t = Team.all(listOf(chat("l", "working")) + h, links).first()
        assertEquals(
            mapOf("needs" to Work.NEEDS, "failed" to Work.FAILED, "busy" to Work.WORKING, "again" to Work.QUIET, "quiet" to Work.QUIET, "back" to Work.REPORTED, "made" to Work.IDLE),
            t.helpers.associate { it.id to it.work },
        )
        assertEquals(listOf("Needs you", "Failed", "Working", "No report", "Reported back", "Idle"), Work.entries.map { it.label })
        assertEquals(listOf("Needs you", "Failed", "Working", "Recent", "Older"), TeamGroup.entries.map { it.label })
        assertEquals("1 needs you · 1 failed · 1 working · 2 no report · 1 reported · 1 idle", t.summary.replace('\u00a0', ' '))
        val pair = Team.all(listOf(chat("l"), chat("p", "needs_input"), chat("q", "needs_input")), listOf(link("l", "p", 1, 1), link("l", "q", 1, 1))).first()
        assertEquals("2\u00a0need\u00a0you", pair.summary)
        val rows = listOf("needs", "failed", "again", "quiet", "busy", "back", "made").map { id -> t.helpers.first { it.id == id } }
        assertEquals(listOf("waits 40m", "0m ago", "silent 60m", "silent 50m", "for 80m", "10m ago", "0m ago"), rows.map { r -> r.whenText { "${(100 - it).toInt()}m" } })
        assertEquals(listOf("waits", "just now", "silent", "silent", "working", "just now", "just now"), rows.map { r -> r.whenText { "now" } })
        assertEquals(listOf("Which one?", "task of busy", "Done."), listOf(rows[0], rows[4], rows[5]).map { it.says })
        val big = Team.all(listOf(chat("l")) + (0..<24).map { chat("h$it", active = it.toDouble()) }, (0..<24).map { link("l", "h$it", 1, 1) }).first()
        assertEquals(24 to "h23", big.helpers.size to big.helpers.first().id)
    }

    private val hour = 3_600_000.0
    private val now = 1000 * hour
    private fun ago(h: Int) = now - h * hour

    @Test fun `the list's order, and rows hold still`() {
        fun helper(id: String, status: String, h: Int) = chat(id, status, active = ago(h))
        val agents = listOf(
            helper("old-ask", "needs_input", 90), helper("old-run", "working", 80), helper("fail", "failed", 2), helper("old-fail", "failed", 25), helper("back", "idle", 3),
            helper("silent", "dormant", 24), helper("old-back", "idle", 30), helper("old-silent", "dormant", 26),
        )
        val links = agents.map { link("l", it.id, ago(200), ago(200)) } + listOf(link("back", "l", ago(3), ago(3)), link("old-back", "l", ago(30), ago(30)))
        fun list(links: List<TeamLink>, before: Map<TeamGroup, List<String>>? = null, at: Double = now) =
            settle(Team.all(listOf(chat("l")) + agents, links).first().helpers, { it.id }, { it.group(at) }, { it.last }, before).mapValues { (_, l) -> l.map { it.id } }
        val first = list(links)
        assertEquals(
            mapOf(
                TeamGroup.NEEDS to listOf("old-ask"), TeamGroup.FAILED to listOf("fail"), TeamGroup.WORKING to listOf("old-run"),
                TeamGroup.RECENT to listOf("back", "silent"), TeamGroup.OLDER to listOf("old-fail", "old-silent", "old-back"),
            ), first,
        )
        val later = list(links, first, now + hour)
        assertEquals(listOf("back"), later[TeamGroup.RECENT])
        assertEquals(listOf("silent", "old-fail", "old-silent", "old-back"), later[TeamGroup.OLDER], "a day passes: before the ones that are older")
        assertEquals(listOf("old-back", "back", "silent"), list(TeamLinks.after(links, "l", "old-back", now), first)[TeamGroup.RECENT], "a new message brings it up")
    }

    private data class Row(val id: String, val group: Int, val time: Double)
    private fun hold(before: Map<Int, List<String>>?, vararg rows: Row) = settle(rows.toList(), { it.id }, { it.group }, { it.time }, before).mapValues { (_, l) -> l.map { it.id } }

    @Test fun `a row that gets newer keeps its place, one that changes group goes where its time puts it`() {
        val z = Row("z", 1, 5.0)
        val before = hold(null, Row("a", 0, 30.0), Row("b", 0, 20.0), Row("c", 0, 10.0), z)
        assertEquals(mapOf(0 to listOf("a", "b", "c"), 1 to listOf("z")), before)
        val active = arrayOf(Row("a", 0, 30.0), Row("b", 0, 20.0), Row("c", 0, 99.0), z)
        assertEquals(before, hold(before, *active))
        assertEquals(listOf("c", "a", "b"), hold(null, *active)[0])
        assertEquals(mapOf(0 to listOf("a", "z", "c"), 1 to listOf("b")), hold(before, Row("a", 0, 30.0), Row("c", 0, 10.0), Row("z", 0, 25.0), Row("b", 1, 20.0)))
        assertEquals(mapOf(0 to listOf("c")), hold(before, Row("c", 0, 10.0)))
    }

    @Test fun `teams where someone waits or works first, then by the last activity, not by size`() {
        val teams = Team.all(
            listOf(chat("big", active = ago(50)), chat("x", active = ago(60)), chat("y", active = ago(70)), chat("runs", "working", active = ago(5)), chat("r", active = ago(9)),
                chat("waits", active = ago(400)), chat("w", "needs_input", active = ago(4)), chat("calm", active = ago(1)), chat("k", active = ago(2))),
            listOf("big" to "x", "big" to "y", "runs" to "r", "waits" to "w", "calm" to "k").map { link(it.first, it.second, ago(500), ago(500)) },
        )
        val leads = settle(teams, { it.id }, { it.isActive }, { it.last }, null).mapValues { (_, l) -> l.map { it.id } }
        assertEquals(mapOf(true to listOf("waits", "runs"), false to listOf("calm", "big")), leads)
    }

    @Test fun `one more message, and several machines`() {
        assertEquals(listOf(link("a", "b", 1, 7)), TeamLinks.after(listOf(link("a", "b", 1, 2)), "a", "b", 7.0))
        assertEquals(listOf(link("a", "b", 7, 7)), TeamLinks.after(emptyList(), "a", "b", 7.0))
        val merged = TeamLinks.merge(listOf(null to listOf(link("a", "b", 1, 2), link("x~HoMeLaB0", "y~HoMeLaB0", 6, 8)), "~HoMeLaB0" to listOf(link("x", "y", 3, 7)), "~OlDoLd00" to null))
        assertEquals(listOf(link("a", "b", 1, 2), link("x~HoMeLaB0", "y~HoMeLaB0", 3, 8)), merged)
        assertEquals("l~HoMeLaB0", chat("h", parent = "l").onMachine("~HoMeLaB0").parent)
        assertEquals("l", chat("h", parent = "l").onMachine("~HoMeLaB0").offMachine("~HoMeLaB0").parent)
    }
}

class MapLayoutTest {
    @Serializable private data class G(val id: String, val kind: String, val spaceId: String, val projectId: String?, val title: String, val ids: List<String>)
    @Serializable private data class Case(val aspect: Float, val spaces: List<Space>, val groups: List<G>, val bounds: List<Float>, val regions: Map<String, List<Float>>, val chats: Map<String, List<Float>>)

    private val cases = RealJson.decodeFromString<List<Case>>(javaClass.getResource("/map-layout.json")!!.readText())
    private fun Case.build() = MapLayout.build(spaces, groups.map { MapLayout.Group(it.id, it.kind == "general", it.spaceId, it.projectId, it.title, it.ids) }, aspect)

    @Test fun `every region and chat stands where the web puts it`() {
        for ((n, c) in cases.withIndex()) {
            val m = c.build()
            fun same(what: String, want: List<Float>, vararg got: Float) = want.zip(got.toList()).forEach { (a, b) -> assertTrue(abs(a - b) < 0.1f, "world $n, $what: $want, not ${got.toList()}") }
            same("bounds", c.bounds, m.bounds.w, m.bounds.h)
            assertEquals(c.regions.keys, m.regions.map { it.id }.toSet())
            m.regions.forEach { same(it.id, c.regions.getValue(it.id), it.box.x, it.box.y, it.box.w, it.box.h) }
            assertEquals(c.chats.keys, m.chats.keys)
            m.chats.values.forEach { same(it.id, c.chats.getValue(it.id), it.center.x, it.center.y, if (it.chip) 1f else 0f) }
        }
    }

    @Test fun `the blocks of the chats`() {
        val spaces = listOf(Space("a", "A", projects = listOf(Project("p", "Web"))), Space("b", "B"))
        fun at(id: String, project: String?, t: Double) = chat(id, active = t, space = "a").copy(projectId = project)
        val groups = MapLayout.groups(spaces, listOf(at("1", "p", 1.0), at("2", "p", 5.0), at("3", "q", 3.0)))
        assertEquals(listOf("P:a/p", "P:a/q", "G:b"), groups.map { it.id }, "an empty General only as the Space's one block")
        assertEquals(listOf("2", "1"), groups[0].ids, "the newest first")
        assertEquals(listOf("Web", "q", "General"), groups.map { it.title })
        assertEquals(0, MapLayout.build(emptyList(), emptyList(), 1f).regions.size)
    }

    @Test fun `which chats a time window shows`() {
        val now = 20_000 * 86_400_000.0 + 3_600_000 // 01:00
        fun shown(ago: Double, status: String = "dormant", pinned: Boolean = false) =
            MapRange.entries.filter { it.includes(chat("x", status, active = now - ago).copy(pinned = pinned), now, ZoneOffset.UTC) }
        assertEquals(MapRange.entries.toList(), shown(1_800_000.0))
        assertEquals(MapRange.entries - MapRange.TODAY, shown(2 * 3_600_000.0), "yesterday evening is not today")
        assertEquals(listOf(MapRange.MONTH, MapRange.ALL), shown(8 * 86_400_000.0))
        assertEquals(listOf(MapRange.ALL), shown(31 * 86_400_000.0))
        for (list in listOf(shown(99 * 86_400_000.0, "working"), shown(99 * 86_400_000.0, "needs_input"), shown(99 * 86_400_000.0, pinned = true))) assertEquals(MapRange.entries.toList(), list)
        assertEquals(listOf("", "now", "5m", "3h", "13d", "2w", "2mo"), listOf(null, 0, 5 * 60, 3 * 3600, 13 * 86_400, 15 * 86_400, 61 * 86_400).map { s -> mapAge(s?.let { now - it * 1000.0 }, now) })
    }
}

class MapCameraTest {
    private val w = MapWindow(400f, 800f, MapBox(0f, 0f, 1000f, 1000f))

    @Test fun `the whole Map fits, and nothing is smaller or further away`() {
        assertEquals(0.38f, w.whole.scale)
        assertTrue(w.whole.screen(MapBox(0f, 0f, 1000f, 1000f)).let { abs(it.x - 10) < 0.01f && abs(it.right - 390) < 0.01f })
        assertEquals(w.whole, w.settled(Camera(0.2f, 50f, 50f)))
        assertEquals(MapWindow.READ_ZOOM, w.fit(MapBox(100f, 100f, 50f, 50f))!!.scale, "a small block is not blown up")
        assertNull(w.fit(MapBox(0f, 0f, 0f, 0f)))
        assertEquals(MapWindow.MAX_ZOOM, w.settled(Camera(9f, -100f, -100f)).scale)
    }

    @Test fun `it springs back to the edges and gives way past them`() {
        val at = w.settled(Camera(1f, 300f, -5000f))
        assertEquals(Camera(1f, 10f, 800f - 12 - 1000), at)
        assertEquals(Camera(1f, -50f, -50f), w.settled(Camera(1f, -50f, -50f)), "inside it stays")
        val band = w.banded(Camera(1f, 110f, -50f))
        assertTrue(band.x > 10 && band.x < 110, "100 past the edge shows as less: ${band.x}")
        assertEquals(-50f, band.y)
    }

    @Test fun `zoom keeps the point between the fingers`() {
        val c = Camera(0.5f, 20f, 30f)
        val p = Pt(120f, 200f)
        val z = c.zoomed(1.25f, p)
        val (a, b) = c.world(p) to z.world(p)
        assertTrue(abs(a.x - b.x) < 0.01f && abs(a.y - b.y) < 0.01f)
    }
}

class MapRoutesTest {
    // two Spaces, three blocks each: chips in two columns, and dots under them
    private val spaces = mutableListOf<MapLanes.Named>()
    private val blocks = mutableListOf<MapLanes.Block>()

    init {
        for (s in 0..<2) {
            val x = s * 500f
            spaces += MapLanes.Named(MapBox(x, 0f, 392f, 560f), MapBox(x, 0f, 392f, 31f))
            for (b in 0..<3) {
                val r = MapBox(x + 14, 40 + b * 170f, 364f, 158f)
                val chips = List(6) { MapLanes.Slot("$s${b}c$it", Pt(r.x + 94 + it % 2 * 176, r.y + 39 + it / 2 * 28), true) }
                val dots = List(4) { MapLanes.Slot("$s${b}d$it", Pt(r.x + 23 + it * 26, r.y + 131), false) }
                blocks += MapLanes.Block(r, MapBox(r.x + 3, r.y - 2, 120f, 27f), chips + dots)
            }
        }
    }

    private val all = blocks.flatMap { it.slots }

    private fun check(lines: Map<String, List<Pt>>, slots: List<MapLanes.Slot>, names: List<MapBox>) {
        for ((id, pts) in lines) for ((a, b) in pts.zipWithNext()) {
            assertTrue(abs(a.x - b.x) <= 0.6f || abs(a.y - b.y) <= 0.6f, "$id is not straight")
            val seg = MapBox(min(a.x, b.x), min(a.y, b.y), max(a.x, b.x) - min(a.x, b.x), max(a.y, b.y) - min(a.y, b.y)).grown(0.1f)
            for (s in slots) {
                val box = MapBox(s.center.x, s.center.y, 0f, 0f).let { if (s.chip) it.grown(84f, 11f) else it.grown(6f) }
                assertTrue(!seg.meets(box.grown(-0.5f)), "$id over ${s.id}")
            }
            for (n in names) assertTrue(!seg.meets(n.grown(-0.5f)), "$id over a name")
        }
    }

    @Test fun `lines keep to the gaps, over no chat and no name`() {
        val ids = all.map { it.id } - "00c0"
        val lines = MapLanes(spaces, blocks).routes("00c0", ids + "gone")
        assertEquals(ids.toSet(), lines.keys)
        check(lines, all, spaces.map { it.name } + blocks.map { it.name })
        val end = assertNotNull(lines["12c5"]).last()
        val at = all.first { it.id == "12c5" }.center
        assertTrue(abs(abs(end.x - at.x) - 84) < 0.6f && abs(end.y - at.y) < 0.6f, "a line ends at the chat's edge")
        assertTrue(MapLanes(spaces, blocks).routes("gone", ids).isEmpty())
    }

    @Test fun `lines on a real layout`() {
        val spaces = (1..3).map { Space("s$it", "Space $it") }
        val chats = (0..<90).map { chat("c$it", active = 1000.0 - it, space = "s${it % 3 + 1}").copy(projectId = if (it % 4 == 0) null else "p${it % 5}") }
        val m = MapLayout.build(spaces, MapLayout.groups(spaces, chats), 0.6f)
        val zoom = MapWindow(400f, 700f, m.bounds).whole.scale
        val helpers = chats.map { it.id }.filter { it != "c1" && it.length < 4 }
        val lines = MapLanes.of(m, zoom).routes("c1", helpers)
        assertEquals(helpers.size, lines.size)
        check(lines, m.chats.values.map { MapLanes.Slot(it.id, it.center, it.chip) }, emptyList())
    }
}
