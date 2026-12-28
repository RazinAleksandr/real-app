// The question before anything of yours goes to an agent's AI service: what is sent, where it goes, Allow or Not Now
// (ios/Real/Consent.swift, web/src/consent.js). A change of the list raises AISharing.VERSION, so everyone is asked again.
package local.real.phone

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties

private val services = listOf(
    "Claude Code" to "Anthropic, or the provider set on that account",
    "Codex" to "OpenAI",
    "Antigravity" to "Google",
    "Qwen Code" to "the provider set in it",
    "Kimi Code" to "Moonshot AI, or the provider set in it",
    "OpenCode" to "the provider set in it, or its own free models without one",
)

/** What is sent and who gets it. Keep it in step with the privacy page (site/src/pages/privacy.*.html). */
@Composable
fun ConsentText() = Column(verticalArrangement = Arrangement.spacedBy(20.dp)) {
    Part("What is sent") {
        Words("What you write, pick or record here: messages, answers and terminal input, photos and files, AJournal notes and voice recordings, and names you give to chats, projects and Spaces.", Type.sub, color = palette.secondary)
    }
    Part("Where it goes") {
        Words("It goes end-to-end encrypted to your own computer; Real has no servers that can read it. There, the agent you chose sends it to its AI service under your account:", Type.sub, color = palette.secondary)
        for ((agent, service) in services) Words(
            buildAnnotatedString { withStyle(SpanStyle(palette.text, fontWeight = FontWeight.SemiBold)) { append(agent) }; append(": $service") },
            Type.sub, Modifier.padding(start = 12.dp), palette.secondary,
        )
    }
    Part("AJournal and Proactive") {
        Words("Real on your computer uses your Claude Code or Codex account to file notes and to turn recordings into text. Where you turn on Proactive, it also reads recent chats and notes.", Type.sub, color = palette.secondary)
    }
}

@Composable
private fun Part(title: String, text: @Composable () -> Unit) = Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
    Words(title, Type.headline, Modifier.semantics { heading() })
    text()
}

/** Over any screen. A tap beside it or a swipe does nothing; Back is Not Now. */
@Composable
fun ConsentDialog(answer: (Boolean) -> Unit) = Dialog({ answer(false) }, DialogProperties(dismissOnClickOutside = false, usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
    val uri = LocalUriHandler.current
    Column(Modifier.fillMaxSize().background(palette.page).safeDrawingPadding()) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 24.dp).padding(top = 32.dp, bottom = 16.dp), Arrangement.spacedBy(20.dp)) {
            Words("Send to AI Services?", Type.largeTitle.copy(fontSize = Type.largeTitle.fontSize * 0.85f), Modifier.semantics { heading() })
            ConsentText()
        }
        Line()
        Column(Modifier.padding(horizontal = 24.dp, vertical = 12.dp), Arrangement.spacedBy(10.dp), Alignment.CenterHorizontally) {
            MainButton("Allow", Modifier.fillMaxWidth()) { answer(true) }
            MainButton("Not Now", Modifier.fillMaxWidth(), quiet = true) { answer(false) }
            Words("Privacy Policy", Type.note, Modifier.clickable(role = Role.Button) { uri.openUri(Links.PRIVACY) }.padding(14.dp), palette.link, align = TextAlign.Center)
        }
    }
}
