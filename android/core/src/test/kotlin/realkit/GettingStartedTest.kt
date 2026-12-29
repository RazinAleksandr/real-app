// The tour's record, the window of a new feature, a computer's state in words, the letter to the author.
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.serialization.encodeToString
import realkit.FeedbackMail
import realkit.Intro
import realkit.RealJson
import realkit.RelayStatus
import realkit.RelayStatus.State
import realkit.TourRecord
import realkit.TourRecord.Mode
import realkit.TourStep
import realkit.words

class GettingStartedTest {
    @Test fun `the first pairing starts the tour once`() {
        val t = TourRecord.first(paired = false).paired()
        assertEquals(Mode.TOUR to TourStep.CHAT, t.mode to t.next)
        assertEquals(Mode.CLOSED, t.leave().close().paired().mode)
        // a phone paired before the tour came never sees it by itself
        assertEquals(Mode.OFF, TourRecord.first(paired = true).paired().mark(TourStep.CHAT).mark(TourStep.MAP).mode)
    }

    @Test fun `steps done for real end it, in any order`() {
        val t = TourRecord.first(false).paired().mark(TourStep.MAP)
        assertEquals(TourStep.CHAT, t.next)
        assertEquals(Mode.DONE, t.mark(TourStep.CHAT).mode)
        assertEquals(Mode.DONE, t.leave().mark(TourStep.CHAT).mode)
        // the steps were done before the first pairing: nothing to show
        assertEquals(Mode.DONE, TourRecord.first(false).mark(TourStep.CHAT).mark(TourStep.MAP).paired().mode)
        assertEquals(Mode.CLOSED, t.close().mark(TourStep.CHAT).mode)
    }

    @Test fun `skip hands over to the list, and back`() {
        val t = TourRecord.first(false).paired().copy(collapsed = true).leave()
        assertEquals(Mode.LIST to false, t.mode to t.collapsed)
        assertEquals(Mode.TOUR, t.showMe().mode)
        val again = t.mark(TourStep.CHAT).mark(TourStep.MAP).take()
        assertEquals(Mode.TOUR to TourStep.CHAT, again.mode to again.next)
    }

    @Test fun `it is read back as it was`() {
        val t = TourRecord.first(false).paired().leave().copy(collapsed = true)
        assertEquals(t, RealJson.decodeFromString<TourRecord>(RealJson.encodeToString(t)))
    }

    @Test fun `only the newest feature, once`() {
        fun intro(id: String, version: String, needs: String? = null) = Intro(id, version, id, "", "Try It", id, needs)
        val all = listOf(intro("old", "0.9.2"), intro("new", "0.14.0", "appIcon"))
        assertEquals("new", Intro.next(all, setOf("appIcon"), emptySet())?.id)
        assertNull(Intro.next(all, setOf("appIcon"), setOf("new")))
        assertEquals("old", Intro.next(all, emptySet(), emptySet())?.id)
        assertNull(Intro.next(emptyList(), emptySet(), emptySet()))
    }

    @Test fun `a computer's state in words`() {
        assertEquals("Online", RelayStatus(State.READY).words(null, "5m"))
        assertEquals("Offline · last seen 5m ago", RelayStatus(State.WAITING).words(null, "5m"))
        assertEquals("Offline · last seen just now", RelayStatus(State.WAITING).words(null, "now"))
        assertEquals("Offline", RelayStatus(State.WAITING).words(null, null))
        assertEquals("Connecting…", RelayStatus(State.CONNECTING, retries = 2).words(null, null))
        assertEquals("No connection", RelayStatus(State.CONNECTING, retries = 3).words(null, null))
        assertEquals("Can’t connect", RelayStatus(State.FAILED).words(null, null))
        assertEquals("Not connected", null.words(null, null))
        assertEquals("Removed", RelayStatus(State.READY).words("Removed", null))
    }

    @Test fun `the letter has the version, and nothing a mail app reads its own way`() {
        val url = FeedbackMail.url("2.0.0 (7)", "16")
        assertTrue(url.startsWith("mailto:"))
        assertTrue(url.endsWith("Real%20for%20Android%202%2E0%2E0%20%287%29%2C%20Android%2016"), url)
        assertEquals("subject=Feedback%20on%20Real%20for%20Android", url.substringAfter('?').substringBefore('&'))
    }
}
