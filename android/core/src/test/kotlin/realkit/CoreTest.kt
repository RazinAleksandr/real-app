// The checks of ios/RealKit's realkit-check that apply to Android, on the same vectors and examples.
package realkit

import java.io.File
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.serialization.Serializable

private fun hex(s: String) = ByteArray(s.length / 2) { s.substring(it * 2, it * 2 + 2).toInt(16).toByte() }
private fun ByteArray.hex() = joinToString("") { "%02x".format(it) }

@Serializable
private data class Vectors(val noise: Noise) {
    @Serializable
    data class Noise(
        val prologue: String, val initEphemeral: String, val initRemoteStatic: String, val respStatic: String,
        val respEphemeral: String, val handshakeHash: String, val messages: List<List<String>>,
    )
}

private val V = RealJson.decodeFromString<Vectors>(File(System.getProperty("vectors")).readText()).noise

class NoiseTest {
    private val prologue = hex(V.prologue)
    private val mac = hex(V.initRemoteStatic)

    private fun session(): Pair<NoiseSession, NoiseSession> {
        val a = NoiseInitiator(mac, prologue)
        val b = NoiseResponder(hex(V.respStatic), prologue)
        b.readMessage1(a.writeMessage1())
        val (m, theirs) = b.writeMessage2()
        return a.readMessage2(m) to theirs
    }

    @Test fun `the cacophony vector, both ways`() {
        val phone = NoiseInitiator(mac, prologue, hex(V.initEphemeral))
        val computer = NoiseResponder(hex(V.respStatic), prologue, hex(V.respEphemeral))
        val (m0, m1, m2, m3) = V.messages
        val one = phone.writeMessage1(hex(m0[0]))
        assertEquals(m0[1], one.hex())
        assertEquals(m0[0], computer.readMessage1(one).hex())
        val (two, theirs) = computer.writeMessage2(hex(m1[0]))
        assertEquals(m1[1], two.hex())
        val ours = phone.readMessage2(two)
        assertEquals(m1[0], ours.payload.hex())
        assertEquals(V.handshakeHash, ours.hash.hex())
        assertEquals(V.handshakeHash, theirs.hash.hex())
        val three = ours.send.encrypt(hex(m2[0]))
        assertEquals(m2[1], three.hex())
        assertEquals(m2[0], theirs.recv.decrypt(three).hex())
        val four = theirs.send.encrypt(hex(m3[0]))
        assertEquals(m3[1], four.hex())
        assertEquals(m3[0], ours.recv.decrypt(four).hex())
    }

    @Test fun `a flipped bit and a replay are refused`() {
        val (ours, theirs) = session()
        val c = ours.send.encrypt("one".toByteArray())
        val flipped = c.copyOf().also { it[0] = (it[0].toInt() xor 1).toByte() }
        assertFailsWith<NoiseException> { theirs.recv.decrypt(flipped) }
        assertContentEquals("one".toByteArray(), theirs.recv.decrypt(c))
        assertFailsWith<NoiseException> { theirs.recv.decrypt(c) }
    }

    @Test fun `a wrong key, another computer's prologue and a low-order key are refused`() {
        val responder = { p: ByteArray -> NoiseResponder(hex(V.respStatic), p) }
        assertFailsWith<NoiseException> { responder(prologue).readMessage1(NoiseInitiator(ByteArray(32) { 0x11 }, prologue).writeMessage1()) }
        assertFailsWith<NoiseException> { responder(Wire.prologue("another")).readMessage1(NoiseInitiator(mac, prologue).writeMessage1()) }
        assertEquals(NoiseException.Kind.LOW_ORDER, assertFailsWith<NoiseException> { NoiseInitiator(ByteArray(32), prologue).writeMessage1() }.kind)
    }
}

class WireTest {
    @Test fun `150 KB goes in 3 chunks and comes back whole`() {
        val big = WireMessage(t = "res", id = 7, s = 200, b = "x".repeat(150_000))
        val chunks = Wire.encode(big)
        assertEquals(listOf<Byte>(1, 1, 0), chunks.map { it[0] })
        val r = Wire.Reassembler()
        assertEquals(big, chunks.map(r::push).last())
        assertFailsWith<WireException> { r.push(byteArrayOf(2, 1)) }
    }

    @Test fun `absent fields stay out of the JSON`() =
        assertEquals("""{"t":"auth","token":"T"}""", Wire.encode(WireMessage(t = "auth", token = "T"))[0].drop(1).toByteArray().decodeToString())

    @Test fun `the QR link, and other codes refused`() {
        val key = Base64Url.encode(hex(V.initRemoteStatic))
        val tail = "pair=v1.F1xtur3sH0st1d00000000.$key.abcdefghijklmnopqrstuv"
        val o = Offer.parse(" https://real-relay.example/#$tail\n")!!
        assertEquals("https://real-relay.example", o.base)
        assertEquals("F1xtur3sH0st1d00000000", o.hostId)
        assertEquals(V.initRemoteStatic, o.key.hex())
        assertEquals("abcdefghijklmnopqrstuv", o.secret)
        assertEquals(o, Offer.parse("https://real-relay.example/?$tail"))
        assertEquals("http://127.0.0.1:47830", Offer.parse("http://127.0.0.1:47830/#$tail")?.base)
        for (bad in listOf("http://evil.example/#$tail", "https://real-relay.example/#pair=v1.F1xtur3sH0st1d00000000.AAAA.abcdefghijklmnopqrstuv", "https://example.com/", "hello world", ""))
            assertNull(Offer.parse(bad), bad)
    }
}

class ConsentTest {
    private fun asks(m: String, p: String, b: String? = null) = AISharing.needsConsent(m, p, b)

    @Test fun `reading and marks need no permission, words do`() {
        for ((m, p, b) in listOf(
            Triple("GET", "/api/agents", null), Triple("DELETE", "/api/push/apns", null), Triple("POST", "/api/agents/search", """{"q":"x"}"""),
            Triple("POST", "/api/agents/a1/resume", "{}"), Triple("POST", "/api/agents/a1/seen", "{}"), Triple("PATCH", "/api/agents/a1", """{"pinned":true}"""),
            Triple("POST", "/api/agents", """{"spaceId":"n"}"""), Triple("POST", "/api/trust", """{"path":"/w"}"""), Triple("PUT", "/api/proactive/level", """{"level":"off"}"""),
            Triple("PATCH", "/api/spaces/acme", """{"closed":true}"""),
        )) assertFalse(asks(m, p, b), "$m $p")
        for ((m, p, b) in listOf(
            Triple("POST", "/api/agents/a1/send", """{"text":"hi"}"""), Triple("POST", "/api/agents", """{"prompt":"hi"}"""), Triple("PATCH", "/api/agents/a1", """{"name":"x"}"""),
            Triple("PATCH", "/api/agents/a1", "{}"), Triple("POST", "/api/uploads?name=a.jpg", null), Triple("POST", "/api/notes", """{"text":"x"}"""),
            Triple("PUT", "/api/proactive/level", """{"level":"often"}"""), Triple("POST", "/api/something/new", null), Triple("POST", "/other", null),
            Triple("PATCH", "/api/spaces/acme", """{"title":"Acme","closed":true}"""), Triple("PATCH", "/api/spaces/acme", """{"title":"Acme"}"""),
        )) assertTrue(asks(m, p, b), "$m $p")
    }

    @Test fun `a computer without closed Spaces has nothing to switch`() {
        fun closed(json: String) = RealJson.decodeFromString<Space>(json).closed
        assertEquals(listOf(null, false, true), listOf(closed("""{"id":"a"}"""), closed("""{"id":"a","closed":false}"""), closed("""{"id":"a","closed":true}""")))
    }

    @Test fun `a terminal's own answers pass, keys do not`() {
        for (s in listOf("""{"type":"resize","cols":48,"rows":30}""", "\u001B[<64;10;5M", "\u001B[?1;2c", "\u001B[12;40R", "\u001B]11;rgb:1e1e/1e1e/1e1e\u001B\\", "\u001B[<65;1;1M\u001B[<65;1;1M"))
            assertFalse(AISharing.needsConsent(WireMessage(t = "wsm", d = s)), s)
        for (s in listOf("a", "\r", "\u001B", "\u001B[A", "\u0003", "", "\u001B[<64;10;5Mx", "\u001B[<0;10;5M"))
            assertTrue(AISharing.needsConsent(WireMessage(t = "wsm", d = s)), s)
        assertTrue(AISharing.needsConsent(WireMessage(t = "wsm", b64 = "YQ==")))
    }
}

class OrderTest {
    private val now = 1_797_000_000_000.0
    private fun chat(id: String, status: String, minutes: Int, project: String? = null, pinnedAt: Double? = null, pinned: Boolean? = pinnedAt?.let { true }, attachable: Boolean? = true) =
        Agent(id = id, name = id, status = status, lastActive = now - minutes * 60_000.0, projectId = project, pinned = pinned, pinnedAt = pinnedAt, attachable = attachable)

    @Test fun home() {
        val h = ChatOrder.home(listOf(
            chat("waits-long", "needs_input", 30), chat("waits-short", "needs_input", 2), chat("busy", "working", 1), chat("free", "idle", 5),
            chat("broken", "failed", 50), chat("elsewhere", "live_elsewhere", 9), chat("asleep-idle", "idle", 3, attachable = false),
            chat("asleep", "dormant", 600), chat("old", "dormant", 9000),
        ))
        assertEquals(listOf("waits-long", "waits-short"), h.needs.map { it.id })
        assertEquals(listOf("free", "elsewhere", "broken"), h.open.map { it.id })
        assertEquals(listOf("asleep-idle", "asleep", "old"), h.recent.map { it.id })
    }

    @Test fun `a project's chats`() {
        val (shown, older) = ChatOrder.project(listOf(
            chat("new", "idle", 1), chat("pin-2", "dormant", 9000, pinnedAt = 2000.0), chat("mid", "dormant", 600), chat("pin-1", "working", 5, pinnedAt = 1000.0),
            chat("pin-old-b", "dormant", 9, pinned = true), chat("pin-old-a", "dormant", 9, pinned = true), chat("stale", "dormant", 4000), chat("stale-but-failed", "failed", 4000),
        ), now)
        assertEquals(listOf("pin-old-a", "pin-old-b", "pin-1", "pin-2", "new", "mid", "stale-but-failed"), shown.map { it.id })
        assertEquals(listOf("stale"), older.map { it.id })
        val (quiet, rest) = ChatOrder.project((1..5).map { chat("q$it", "dormant", it * 4000) }, now)
        assertEquals(listOf("q1", "q2", "q3") to 2, quiet.map { it.id } to rest.size)
    }

    @Test fun `a Space's projects`() {
        fun a(id: String, p: String?, last: Double) = Agent(id = id, projectId = p, lastActive = last)
        val chats = listOf(a("z1", "z", 900.0), a("g1", null, 999.0), a("b1", "b", 100.0), a("b2", "b", 50.0), a("a1", "a", 500.0), a("a2", "a", 10.0), a("a3", "a", 20.0))
        val known = listOf("z", "docs", "b", "api", "a")
        fun by(s: ChatOrder.ProjectSort) = ChatOrder.spaceProjects(known, chats, s) { it }
        assertEquals(listOf("a", "b", "z", "api", "docs", null), by(ChatOrder.ProjectSort.NAME))
        assertEquals(listOf("z", "a", "b", "api", "docs", null), by(ChatOrder.ProjectSort.RECENT))
        assertEquals(listOf("a", "b", "z", "api", "docs", null), by(ChatOrder.ProjectSort.CHATS))
        val rows = ChatOrder.spaceRows(by(ChatOrder.ProjectSort.RECENT), chats, now, keep = setOf("docs"))
        assertEquals(ChatOrder.SpaceRows(listOf("z", "a", "b", "docs"), listOf("api"), general = true, quiet = true), rows)
        assertTrue(NaturalOrder.compare("atlas-2", "Atlas-10") < 0)
    }

    @Test fun `search, machines, unknown fields`() {
        assertEquals(2, ChatOrder.match("northwind atlas pass", listOf("Northwind", "atlas", "atlas-passkeys"), emptyList()))
        assertEquals(1, ChatOrder.match("webauthn", listOf("Northwind"), listOf("add WebAuthn")))
        assertEquals(0, ChatOrder.match("atlas zzz", listOf("atlas"), emptyList()))
        val s = MachineId.suffix("HoMeLaB0abcdefghijklmn")
        val hub = Agent(id = "y", machine = "HoMeLaB0")
        assertEquals(listOf("x", "y$s"), MachineId.agents(listOf(null to listOf(Agent(id = "x"), hub), s to listOf(Agent(id = "y")))).map { it.id })
        assertEquals("y", MachineId.strip("y$s", s))
        val list = RealApi.decodeAgents(RealJson.parseToJsonElement("""[{"id":"k","status":"idle","agentKind":"future","new":{"a":1}},{"no":"id"},{"id":"q","agentKind":"qwen"}]"""))
        assertEquals(listOf("claude" to null, "qwen" to "Qwen"), list.map { it.kind to it.mark })
    }

    @Test fun `a swipe as wheel ticks`() {
        val w = TerminalWheel()
        assertEquals(listOf(0, 1, 1, -2, 0), listOf(10.0, 10.0, 10.0, -40.0, 3.0).map { w.move(it, 14.0) })
        val flick = TerminalWheel.coast(2400.0, 14.0)
        assertTrue(flick.sum() in 5..40 && flick.all { it >= 0 })
        assertTrue(TerminalWheel.coast(-2400.0, 14.0).sum() < 0 && TerminalWheel.coast(200.0, 14.0).isEmpty())
    }

    @Test fun transcript() {
        fun m(id: String, role: String, text: String? = null) = ChatMessage(id, role, text = text, question = if (role == "question") ChatMessage.Question(text = "?") else null)
        val one = Transcript().with(MessagesPage(listOf(m("u", "user", "hi"), m("t1", "tool"), m("t2", "tool"), m("a", "assistant", "yo"), m("q", "question")), sendVia = "attach", cursor = "1", hasMore = true))
        assertEquals(listOf("u", "steps:t1", "a", "q"), one.items.map { it.id })
        assertFalse((one.items.last() as Transcript.Item.Question).answered)
        val two = one.with(MessagesPage(listOf(m("a", "assistant", "yo!"), m("u2", "user", "yes")), sendVia = "attach"))
        assertEquals("yo!", (two.items[2] as Transcript.Item.Message).m.text)
        assertTrue((two.items[3] as Transcript.Item.Question).answered && two.hasMore && two.cursor == "1")
        assertEquals("z", two.withOlder(MessagesPage(listOf(m("z", "user", "old"), m("u", "user", "hi")))).items.first().id)
    }
}

class TextTest {
    @Test fun blocks() {
        val b = MarkdownBlock.parse("# Plan\n\nHello\nthere\n1. one\n  - two\n> said\n```ts\nx = 1\n```\n| a | b |\n| - | - |")
        assertEquals(listOf(
            MarkdownBlock.Heading("Plan", 1), MarkdownBlock.Paragraph("Hello\nthere"), MarkdownBlock.Item("1.", "one", 0), MarkdownBlock.Item("•", "two", 1),
            MarkdownBlock.Quote("said"), MarkdownBlock.Code("x = 1"), MarkdownBlock.Table("| a | b |\n| - | - |"),
        ), b)
    }

    @Test fun `marks inside a line`() {
        assertEquals(listOf(Inline("a "), Inline("b", bold = true), Inline(" and "), Inline("*c*", code = true)), Inline.parse("a **b** and `*c*`"))
        assertEquals(listOf(Inline("site", url = "https://x.example"), Inline(", "), Inline("https://y.example/a", url = "https://y.example/a"), Inline(".")),
            Inline.parse("[site](https://x.example), https://y.example/a."))
        assertEquals("snake_case_name 2*3*4 **open", Inline.parse("snake_case_name 2*3*4 **open").joinToString("") { it.text })
        assertTrue(Inline.parse("_it_ is ***both***").let { it.first().italic && it.last().text.trim('*') == "both" })
    }

    @Test fun `attachments of a message`() {
        val (chips, parts) = MessageAttachments.split("[Image #1] '/h/uploads/spec v2.pdf' @~/r/journal/n1/note.md see it")
        assertEquals(listOf(MessageAttachments.Chip.Image("Image #1"), MessageAttachments.Chip.File("spec v2.pdf"), MessageAttachments.Chip.Note("n1", false)), chips)
        assertEquals(listOf<MessageAttachments.Part>(MessageAttachments.Part.Text("see it")), parts)
        assertEquals("'/a b/it'\\''s'", MessageAttachments.quoted("/a b/it's"))
    }

    @Test fun `slash commands`() {
        val all = listOf(SlashCommand("compact", "Shorten"), SlashCommand("pr:review", "Review bugs", "skill"), SlashCommand("preview", "Show compact view"))
        assertEquals(listOf("pr:review", "preview"), Slash.matches(all, "re").map { it.name })
        assertEquals(listOf("compact", "preview"), Slash.matches(all, "comp").map { it.name })
        assertEquals("/compact now", Slash.canonical("/Compact now", all))
    }

    @Test fun `the mouse mode across two messages, a wheel tick, a waking session`() {
        val s = TerminalStream()
        s.feed("x\u001B[?10")
        s.feed("00;1006hy")
        assertTrue(s.mouseOn && s.sgr)
        assertEquals("\u001B[<64;3;4M", s.mouse(64, 3, 4))
        assertTrue(AISharing.isPassive(s.mouse(65, 1, 1)) && !AISharing.isPassive(s.mouse(0, 1, 1)))
        s.feed("\u001B[?1000l")
        assertFalse(s.mouseOn)
        s.feed("Waking session…")
        assertTrue(s.waking)
        s.feed("\u276F ")
        assertFalse(s.waking)
        assertEquals("a ● ▶ é", "a ⏺ ⏵ é".toByteArray().also(TerminalStream::plainGlyphs).decodeToString())
        assertEquals("Hello", ChatText.revealed("Hello world again", 300).take(5))
    }
}
