// A finger on the chat's terminal, as mouse-wheel ticks (ios/RealKit TerminalWheel.swift). Full-screen terminal apps
// draw on the alternate screen, which has no scrollback, and scroll their own history on wheel events: one tick per
// row the finger travels, then a few more while the swipe coasts.
package realkit

import kotlin.math.abs
import kotlin.math.min
import kotlin.math.sign

class TerminalWheel {
    private var carried = 0.0 // travel not sent yet: less than a row

    /** The finger moved `dy` down. Ticks to send: positive is wheel up, so the text follows the finger. */
    fun move(dy: Double, rowHeight: Double): Int {
        if (rowHeight <= 0) return 0
        carried += dy
        val ticks = (carried / rowHeight).toInt()
        carried -= ticks * rowHeight
        return ticks
    }

    fun reset() { carried = 0.0 }

    companion object {
        const val FRAME = 1.0 / 60

        /** After the finger lifts at `velocity` per second: the ticks of each following frame, slowing down. */
        fun coast(velocity: Double, rowHeight: Double, maxTicks: Int = 40): List<Int> {
            if (rowHeight <= 0 || abs(velocity) < 300) return emptyList()
            var v = velocity
            val wheel = TerminalWheel()
            val frames = mutableListOf<Int>()
            var sent = 0
            while (abs(v) >= 60 && sent < maxTicks) {
                val n = wheel.move(v * FRAME, rowHeight).let { it.sign * min(abs(it), maxTicks - sent) }
                sent += abs(n)
                frames += n
                v *= 0.95
            }
            return frames.dropLastWhile { it == 0 }
        }
    }
}
