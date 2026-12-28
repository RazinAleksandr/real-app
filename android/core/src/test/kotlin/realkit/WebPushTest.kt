// Web Push on the phone: the example of RFC 8291, and a message for other keys.
package realkit

import java.util.Base64
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertNull

class WebPushTest {
    // RFC 8291, section 5
    private val keys = WebPush.Keys(
        "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
        "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
        "BTBZMqHH6r4Tts7J_aSIgg",
    )
    private val body = Base64.getUrlDecoder().decode(
        "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
    )

    @Test fun rfcExample() = assertEquals("When I grow up, I want to be a watermelon", WebPush.decrypt(body, keys).decodeToString())

    @Test fun otherKeys() = assertNull(WebPush.open(body, WebPush.Keys.create()))

    @Test fun newKeys() {
        val a = WebPush.Keys.create()
        assertNotEquals(a, WebPush.Keys.create())
        assertEquals(listOf(32, 65, 16), listOf(a.secret, a.p256dh, a.auth).map { Base64.getUrlDecoder().decode(it).size })
    }
}
