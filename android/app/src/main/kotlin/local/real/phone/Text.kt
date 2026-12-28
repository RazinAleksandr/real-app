// Markdown as Compose text: one line for a row, and a message's blocks.
package local.real.phone

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import realkit.Inline
import realkit.MarkdownBlock

private fun AnnotatedString.Builder.piece(i: Inline, codeGround: Color) {
    pushStyle(
        SpanStyle(
            fontWeight = if (i.bold) FontWeight.Bold else null, fontStyle = if (i.italic) FontStyle.Italic else null,
            fontFamily = if (i.code) FontFamily.Monospace else null, fontSize = if (i.code) 0.93.em else androidx.compose.ui.unit.TextUnit.Unspecified,
            background = if (i.code) codeGround else Color.Unspecified, textDecoration = if (i.strike) TextDecoration.LineThrough else null,
        ),
    )
    append(i.text)
    pop()
}

/** One line for a list's row: the marks stay, links are plain words (the row is the button). */
fun preview(s: String): AnnotatedString = buildAnnotatedString { Inline.preview(s.take(400)).forEach { piece(it, Color.Transparent) } }

@Composable
fun inline(s: String): AnnotatedString {
    val p = palette
    return remember(s, p) {
        buildAnnotatedString {
            for (i in Inline.parse(s)) {
                val url = i.url?.takeIf { it.startsWith("https://") || it.startsWith("http://") || it.startsWith("mailto:") }
                if (url != null) pushLink(LinkAnnotation.Url(url, TextLinkStyles(SpanStyle(color = p.link))))
                piece(i, p.secondary.copy(alpha = 0.16f))
                if (url != null) pop()
            }
        }
    }
}

/** The agent's text: paragraphs, headings, lists, quotes, code and tables. */
@Composable
fun Markdown(text: String, modifier: Modifier = Modifier) {
    val blocks = remember(text) { MarkdownBlock.parse(text) }
    Column(modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp)) {
        for (b in blocks) when (b) {
            is MarkdownBlock.Paragraph -> Words(inline(b.text), Type.body)
            is MarkdownBlock.Heading -> Words(inline(b.text), if (b.level <= 1) Type.title else if (b.level == 2) Type.headline.copy(fontSize = Type.title.fontSize * 0.9f) else Type.headline, Modifier.padding(top = 4.dp).semantics { heading() })
            is MarkdownBlock.Item -> Row(Modifier.padding(start = (16 * b.indent).dp), Arrangement.spacedBy(8.dp)) {
                Words(b.marker, Type.body, color = palette.secondary)
                Words(inline(b.text), Type.body, Modifier.weight(1f))
            }
            is MarkdownBlock.Quote -> Row(Modifier.height(IntrinsicSize.Min), Arrangement.spacedBy(10.dp)) {
                Box(Modifier.width(3.dp).fillMaxHeight().background(palette.faint, CircleShape))
                Words(inline(b.text), Type.body, color = palette.secondary)
            }
            is MarkdownBlock.Code -> Mono(b.text)
            is MarkdownBlock.Table -> Mono(b.text)
        }
    }
}

@Composable
private fun Mono(text: String) = Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(palette.fill).horizontalScroll(rememberScrollState()).padding(12.dp)) {
    Text(text, color = palette.text, style = Type.note.copy(fontFamily = FontFamily.Monospace), softWrap = false)
}
