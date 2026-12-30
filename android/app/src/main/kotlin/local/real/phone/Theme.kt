// Real's colours and type, the same as the iPhone app's (ios/Real/Theme.swift): the backgrounds of iOS's grouped lists,
// one accent, and colour only for a status or a Space.
package local.real.phone

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import realkit.Space

@Immutable
data class Palette(
    val dark: Boolean,
    /** Behind the cards of a list. */
    val ground: Color,
    val card: Color,
    /** A chat's page, a sheet. */
    val page: Color,
    /** A bubble, a field, a code box: a tint over any ground. */
    val fill: Color,
    /** What lies over other things: a menu, a short message. */
    val menu: Color,
    /** The picked half of a switch. */
    val picked: Color,
    val text: Color,
    val secondary: Color,
    val faint: Color,
    val line: Color,
    /** The amber of "needs you" for words, dark enough to read on white. */
    val needsText: Color,
    /** Its shade for a large bold title, which reads at 3:1. */
    val needsTitle: Color,
    /** The second line of a row on a card: quieter than its name, as light as 4.5:1 lets it be. */
    val quiet: Color,
) {
    val accent = Color(0xFF3794FF)
    /** The accent for words, dark enough to read on white, and under white words. */
    val link = if (dark) accent else Color(0xFF0063D4)
    val button = Color(0xFF006FEF)
    val needs = Color(0xFFE0B000)
    val open = Color(0xFF3FB950)
    val openText = if (dark) open else Color(0xFF287734)
    val failed = if (dark) Color(0xFFFF6961) else Color(0xFFCB1010)
    /** The weeks in a row with a note. */
    val flame = Color(if (dark) 0xFFFF9F0A else 0xFFFF9500)
    /** Proactive's own hues, clear of the status colours (the orb's sphere), one of them for words and one under white words. */
    val orb = if (dark) listOf(Color(0xFF2FD3C0), Color(0xFF4C8DFF), Color(0xFFA274FF)) else listOf(Color(0xFF12A594), Color(0xFF2F6FDE), Color(0xFF7D4FE0))
    val proactive = Color(if (dark) 0xFF8F82F8 else 0xFF5F54E0)
    val proactiveButton = Color(0xFF5F54E0)
    /** A tab's count, as iOS shows it. */
    val badge = Color(0xFFD70015)

    fun status(status: String) = when (status) {
        "working" -> accent
        "needs_input" -> needs
        "failed" -> Color(0xFFF14C4C)
        "idle", "live_elsewhere" -> open
        else -> faint
    }

    /** One accent per Space, by its place in the list. */
    fun space(id: String?, spaces: List<Space>): Color {
        if (id == null || id == "other") return Color(if (dark) 0xFFA0A0A0 else 0xFF839496)
        val (d, l) = ACCENTS[spaces.indexOfFirst { it.id == id }.coerceAtLeast(0) % ACCENTS.size]
        return Color(if (dark) d else l)
    }

    private companion object {
        val ACCENTS = listOf(
            0xFF35C4A8 to 0xFF2AA198, 0xFFA990FF to 0xFF6C71C4, 0xFFF2789F to 0xFFD33682, 0xFF9CCC58 to 0xFF859900, 0xFFF0A35E to 0xFFCB4B16, 0xFF62C3E8 to 0xFF2C8FBF,
        )
    }
}

// the iPhone's, measured on its screens for the phone page (web/src/styles.css, data-look='phone')
private val Dark = Palette(
    dark = true, ground = Color.Black, card = Color(0xFF1C1C1E), page = Color.Black, fill = Color(0x3D767680), menu = Color(0xFF2C2C2E), picked = Color(0xFF5A5A5F),
    text = Color.White, secondary = Color(0xFFA0A0A7), faint = Color(0xFF636366), line = Color(0x99545458), needsText = Color(0xFFE0B000), needsTitle = Color(0xFFE0B000), quiet = Color(0xFF98989F),
)
private val Light = Palette(
    dark = false, ground = Color(0xFFF2F2F7), card = Color.White, page = Color.White, fill = Color(0x1F767680), menu = Color.White, picked = Color.White,
    text = Color.Black, secondary = Color(0xFF636366), faint = Color(0xFFB1B1B5), line = Color(0x333C3C43), needsText = Color(0xFF7A6000), needsTitle = Color(0xFFAA8600), quiet = Color(0xFF76767B),
)

/** A sheet over the screen is raised in the dark, as in iOS: one step lighter, its cards too. */
@Composable
fun Raised(content: @Composable () -> Unit) {
    val p = palette
    CompositionLocalProvider(LocalPalette provides if (p.dark) p.copy(ground = p.card, page = p.card, card = p.menu) else p, content = content)
}

/** The iPhone's text styles at Android's usual body size; all of them grow with the system's font size. */
object Type {
    val largeTitle = TextStyle(fontSize = 34.sp, lineHeight = 41.sp, fontWeight = FontWeight.Bold)
    val title = TextStyle(fontSize = 20.sp, lineHeight = 25.sp, fontWeight = FontWeight.Bold)
    val headline = TextStyle(fontSize = 17.sp, lineHeight = 22.sp, fontWeight = FontWeight.SemiBold)
    val body = TextStyle(fontSize = 17.sp, lineHeight = 23.sp)
    val sub = TextStyle(fontSize = 15.sp, lineHeight = 20.sp)
    val note = TextStyle(fontSize = 13.sp, lineHeight = 18.sp)
    val small = TextStyle(fontSize = 12.sp, lineHeight = 16.sp)
}

val LocalPalette = staticCompositionLocalOf { Dark }
val palette: Palette @Composable get() = LocalPalette.current

enum class AppTheme(val label: String) { SYSTEM("System"), LIGHT("Light"), DARK("Dark") }

@Composable
fun RealTheme(theme: AppTheme = AppTheme.SYSTEM, content: @Composable () -> Unit) {
    val dark = when (theme) { AppTheme.SYSTEM -> isSystemInDarkTheme(); AppTheme.DARK -> true; AppTheme.LIGHT -> false }
    val p = if (dark) Dark else Light
    val scheme = (if (dark) darkColorScheme() else lightColorScheme()).copy(
        primary = p.link, onPrimary = Color.White, background = p.ground, onBackground = p.text, surface = p.ground, onSurface = p.text,
        onSurfaceVariant = p.secondary, surfaceContainerLowest = p.card, surfaceContainerLow = p.card, surfaceContainer = p.card, surfaceContainerHigh = p.card,
        surfaceContainerHighest = p.menu, inverseSurface = if (dark) p.menu else Color(0xFF1C1C1E), inverseOnSurface = Color.White, inversePrimary = p.accent, outline = p.faint, outlineVariant = p.line, error = p.failed, secondaryContainer = p.menu, onSecondaryContainer = p.text,
    )
    val type = Typography(bodyLarge = Type.body, bodyMedium = Type.sub, bodySmall = Type.small, titleMedium = Type.headline, labelLarge = Type.sub.copy(fontWeight = FontWeight.SemiBold))
    CompositionLocalProvider(LocalPalette provides p) { MaterialTheme(scheme, typography = type, content = content) }
}

/** "Northwind" → "NO", "Side project" → "SP" (web/src/lib.js initials). */
fun initials(title: String): String {
    val words = title.split(' ', '-').filter { it.isNotEmpty() }
    if (words.size >= 2) return "${words[0].first()}${words[1].first()}".uppercase()
    val w = words.firstOrNull() ?: "?"
    val caps = w.filter { it.isUpperCase() }
    return if (caps.length in 2..<w.length) caps.take(2) else w.take(2).uppercase()
}

fun statusLabel(status: String) = when (status) {
    "working" -> "Working"
    "needs_input" -> "Needs you"
    "failed" -> "Failed"
    "live_elsewhere" -> "Open on the computer"
    "dormant" -> "Not running"
    "unknown" -> "Activity unknown"
    else -> "Open"
}

/** "now", "5m", "2h", "3d" */
fun ago(ms: Double?, now: Long): String {
    val s = ((now - (ms ?: return "")) / 1000).coerceAtLeast(0.0).toLong()
    return when {
        s < 60 -> "now"
        s < 3600 -> "${s / 60}m"
        s < 86_400 -> "${s / 3600}h"
        else -> "${s / 86_400}d"
    }
}

/** The same for TalkBack: "now", "5 minutes ago". */
fun spokenAgo(ms: Double?, now: Long): String {
    val short = ago(ms, now)
    val n = short.dropLast(1).toIntOrNull() ?: return short
    val unit = when (short.last()) { 'm' -> "minute"; 'h' -> "hour"; else -> "day" }
    return "${plural(n, unit)} ago"
}

fun plural(n: Int, word: String) = if (n == 1) "1 $word" else "$n ${word}s"

/** "~/work/northwind" for a folder on the computer. */
fun shortPath(path: String?) = path?.replace(Regex("^(/Users|/home)/[^/]+"), "~")
