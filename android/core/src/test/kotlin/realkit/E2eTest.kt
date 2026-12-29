// The phone's client against a real Real server through a local relay. scripts/e2e.mjs starts both and passes the
// pairing link; without it these checks are skipped.
package realkit

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNotNull
import kotlin.test.assertTrue
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.jupiter.api.Assumptions.assumeTrue

class E2eTest {
    private suspend fun RelaySocket.readUntil(text: String): String = withTimeout(8_000) {
        val seen = StringBuilder()
        while (text !in seen) when (val e = events.receive()) {
            is RelaySocket.Event.Data -> seen.append(e.text)
            is RelaySocket.Event.Closed -> error("closed ${e.code}: $seen")
            RelaySocket.Event.Open -> {}
        }
        seen.toString()
    }

    @Test fun `pairs, lists, chats, types in the terminal, comes back with its token`() = runBlocking {
        val link = System.getProperty("e2e.link")
        assumeTrue(link != null, "no E2E_LINK: run scripts/e2e.mjs")
        val offer = assertNotNull(Offer.parse(link))
        var allowed = false
        var paired: Pairing? = null
        val c = RelayClient(offer.base, offer.hostId, offer.key, RelayAuth.Pair(offer.secret, "Android phone"), { allowed }) { paired = it }
        c.start()
        assertTrue(c.whenSettled(15_000).ready, "paired: ${c.status.value}")
        assertEquals(43, paired?.token?.length)

        val api = RealApi(c)
        assertTrue(api.health().ok)
        val space = api.spaces().single { it.title == "Acme" }
        val chat = api.agents().single { it.name == "e2e-term" }
        assertEquals(space.id, chat.spaceId)
        assertEquals(ChatState.OPEN, chat.state)
        var t = Transcript().with(api.messages(chat.id))
        assertEquals(listOf("Say hello.", "Hello from **the scratch computer**."), t.messages.map { it.text })
        assertTrue(t.canSend && t.keysAllowed)

        // closed to other Spaces and open again: a switch, not words, so no permission is asked; a new name asks
        assertEquals(false, space.closed)
        for (on in listOf(true, false)) {
            assertEquals(on, api.setSpaceClosed(space.id, on).closed)
            assertEquals(on, api.spaces().single { it.id == space.id }.closed)
        }
        assertEquals(404, assertFailsWith<ApiException> { api.setSpaceClosed("nowhere", true) }.status)
        assertFailsWith<RelayException.NotAllowed> { api.call("PATCH", "/api/spaces/${space.id}", json("title" to "Acme 2")) }

        // held back on the phone until sending is allowed
        assertFailsWith<RelayException.NotAllowed> { api.send(chat.id, "held back") }
        val term = api.terminal(chat.id, 48, 30)
        assertTrue("attached 48x30" in term.readUntil("attached 48x30"))
        term.send("""{"type":"resize","cols":60,"rows":20}""")
        term.readUntil("resized 60x20")
        term.send("held back")
        delay(300)
        allowed = true
        api.send(chat.id, "allowed")
        term.readUntil("allowed")
        withTimeout(15_000) {
            while (t.messages.none { it.text == "Heard: allowed" }) {
                delay(300)
                t = t.with(api.messages(chat.id, after = t.cursor))
            }
        }
        term.close()

        // a pin goes and comes back; a refusal has its code
        api.patch(chat.id, json("pinned" to true))
        assertEquals(true, api.agents().single { it.id == chat.id }.pinned)
        assertEquals("bad_space", assertFailsWith<ApiException> { api.call("POST", "/api/agents", json("spaceId" to "nowhere", "agentKind" to "claude")) }.code)

        // the events of the app's lists
        val events = c.socket("/ws/events")
        assertEquals(RelaySocket.Event.Open, withTimeout(5_000) { events.events.receive() })
        c.stop()

        // the next start: the token instead of the one-time secret, which no longer works
        val again = RelayClient(paired!!) { false }
        again.start()
        assertTrue(again.whenSettled().ready, "token: ${again.status.value}")
        assertEquals(1, RealApi(again).agents().count { it.name == "e2e-term" })
        again.stop()
        val used = RelayClient(offer.base, offer.hostId, offer.key, RelayAuth.Pair(offer.secret, "Another"), { false })
        used.start()
        assertEquals(RelayStatus.State.FAILED, used.whenSettled().state)
    }
}
