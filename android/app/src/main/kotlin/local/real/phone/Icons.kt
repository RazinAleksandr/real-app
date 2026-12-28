// Real's 16 px line icons. Written by scripts/generate.mjs from web/src/icons.jsx: change them there.
package local.real.phone

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.unit.dp

private fun icon(d: String, filled: Boolean = false) = lazy {
    ImageVector.Builder(defaultWidth = 22.dp, defaultHeight = 22.dp, viewportWidth = 16f, viewportHeight = 16f)
        .addPath(addPathNodes(d), fill = if (filled) SolidColor(Color.Black) else null, stroke = SolidColor(Color.Black), strokeLineWidth = 1.2f, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round)
        .build()
}

object Icons {
    val settings by icon("M6.94 3.22L7.14 1.46A6.6 6.6 0 0 1 8.86 1.46L9.06 3.22A4.9 4.9 0 0 1 10.63 3.87L12.02 2.76A6.6 6.6 0 0 1 13.24 3.98L12.13 5.37A4.9 4.9 0 0 1 12.78 6.94L14.54 7.14A6.6 6.6 0 0 1 14.54 8.86L12.78 9.06A4.9 4.9 0 0 1 12.13 10.63L13.24 12.02A6.6 6.6 0 0 1 12.02 13.24L10.63 12.13A4.9 4.9 0 0 1 9.06 12.78L8.86 14.54A6.6 6.6 0 0 1 7.14 14.54L6.94 12.78A4.9 4.9 0 0 1 5.37 12.13L3.98 13.24A6.6 6.6 0 0 1 2.76 12.02L3.87 10.63A4.9 4.9 0 0 1 3.22 9.06L1.46 8.86A6.6 6.6 0 0 1 1.46 7.14L3.22 6.94A4.9 4.9 0 0 1 3.87 5.37L2.76 3.98A6.6 6.6 0 0 1 3.98 2.76L5.37 3.87A4.9 4.9 0 0 1 6.94 3.22ZM6 8a2 2 0 1 0 4 0a2 2 0 1 0 -4 0Z")
    val plus by icon("M8 3v10M3 8h10")
    val sort by icon("M5 13V3M2.5 5.5 5 3l2.5 2.5M11 3v10M8.5 10.5 11 13l2.5-2.5")
    val info by icon("M2 8a6 6 0 1 0 12 0a6 6 0 1 0 -12 0ZM8 7.2V11M8 5h.01")
    val close by icon("M4 4l8 8M12 4l-8 8")
    val chevronRight by icon("M6 3.5 10.5 8 6 12.5")
    val chevronDown by icon("M3.5 6 8 10.5 12.5 6")
    val back by icon("M10 3.5 5.5 8l4.5 4.5")
    val search by icon("M3 7a4 4 0 1 0 8 0a4 4 0 1 0 -8 0ZM10 10l3.5 3.5")
    val pin by icon("M6 2h4l-.5 4 2.5 2.5H4L6.5 6 6 2ZM8 8.5V14")
    val folder by icon("M2 4.5V12.5h12V5.5H8L6.5 4H2.5Z")
    val inbox by icon("M2 9.5V13h12V9.5M2 9.5 4 3h8l2 6.5h-3.5a2.5 2.5 0 0 1-5 0H2Z")
    val chat by icon("M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2Z")
    val archive by icon("M2 3h12a0 0 0 0 1 0 0v3a0 0 0 0 1 0 0h-12a0 0 0 0 1 0 0v-3a0 0 0 0 1 0 0ZM3 6v7h10V6M6.5 8.5h3")
    val terminal by icon("M2.5 2.5h11a1 1 0 0 1 1 1v9a1 1 0 0 1 -1 1h-11a1 1 0 0 1 -1 -1v-9a1 1 0 0 1 1 -1ZM4.5 6l2 2-2 2M8 10.5h3.5")
    val people by icon("M3.7 5.4a2.3 2.3 0 1 0 4.6 0a2.3 2.3 0 1 0 -4.6 0ZM1.8 13c.3-2.6 2-4 4.2-4s3.9 1.4 4.2 4M10.3 3.3a2.2 2.2 0 0 1 0 4.2M11.8 9.3c1.500.5 2.300 1.800 2.500 3.700")
    val link by icon("M6.5 9.500 9.500 6.500M7 4.500l1.300-1.300a2.700 2.700 0 0 1 3.900 3.900L10.900 8.400M9 11.500l-1.300 1.300a2.700 2.700 0 0 1-3.900-3.900l1.300-1.300")
    val branch by icon("M3.5 3.5a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0ZM3.5 12.5a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0ZM9.5 4.5a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0ZM5 5v6M11 6c0 3-6 2.5-6 5")
    val journal by icon("M3.5 2.5h8a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-8ZM5.5 2.5v11M8.5 2.5v3.5l1.25-1 1.25 1V2.5")
    val image by icon("M3.5 3h9a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1 -1.5 1.5h-9a1.5 1.5 0 0 1 -1.5 -1.5v-7a1.5 1.5 0 0 1 1.5 -1.5ZM4.65 6.25a1.1 1.1 0 1 0 2.2 0a1.1 1.1 0 1 0 -2.2 0ZM2.5 12l3.8-3.6 2.4 2.2 2-1.8 2.8 2.7")
    val trash by icon("M2.5 4h11M6.5 4V2.5h3V4M4 4l.7 9.5h6.6L12 4M6.75 6.5v4.5M9.25 6.5v4.5")
    val copy by icon("M6 5h6.5a1 1 0 0 1 1 1v6.5a1 1 0 0 1 -1 1h-6.5a1 1 0 0 1 -1 -1v-6.5a1 1 0 0 1 1 -1ZM3 10.5V3h7.5")
    val more by icon("M2.7 8a0.8 0.8 0 1 0 1.6 0a0.8 0.8 0 1 0 -1.6 0ZM7.2 8a0.8 0.8 0 1 0 1.6 0a0.8 0.8 0 1 0 -1.6 0ZM11.7 8a0.8 0.8 0 1 0 1.6 0a0.8 0.8 0 1 0 -1.6 0Z")
    val check by icon("M3.5 8.5l3 3 6-7")
    val arrowUp by icon("M8 13V3.5M3.5 7.5 8 3l4.5 4.5")
    val file by icon("M4 2h5.5L12.5 5v9h-8.5ZM9.5 2v3h3")
    val clock by icon("M2.25 8a5.75 5.75 0 1 0 11.5 0a5.75 5.75 0 1 0 -11.5 0ZM8 4.75V8l2.25 1.5")
    val pencil by icon("M10.5 2.5l3 3-8 8H2.5v-3ZM9 4l3 3")
    val globe by icon("M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0ZM2.5 8h11M8 2.5c-2 2.8-2 8.2 0 11M8 2.5c2 2.8 2 8.2 0 11")
    val tool by icon("M10 2.5a3.5 3.5 0 0 0-3.3 4.6L2.5 11.3l2.2 2.2 4.2-4.2A3.5 3.5 0 0 0 13.5 6l-2 .5-1.9-1.9.4-2.1Z")
    val layers by icon("M8 2.5 14 5.5 8 8.5 2 5.5ZM2 8.25l6 3 6-3M2 11l6 3 6-3")
    val map by icon("M2 4.25 6 2.5l4 1.75 4-1.75v9.25l-4 1.75-4-1.75-4 1.75ZM6 2.5v9.25M10 4.25v9.25")
    val keyboard by icon("M2.7 4h10.6a1.2 1.2 0 0 1 1.2 1.2v5.6a1.2 1.2 0 0 1 -1.2 1.2h-10.6a1.2 1.2 0 0 1 -1.2 -1.2v-5.6a1.2 1.2 0 0 1 1.2 -1.2ZM4 6.5h.01M6.3 6.5h.01M8.6 6.5h.01M10.9 6.5h.01M4 9h.01M12 6.5h.01M5.5 9.5h5M12 9h.01")
    val text by icon("M3 4h10M3 8h10M3 12h6")
    val send by icon("M2.5 8 13.5 3l-3.5 10.5-2.5-4.5Z")
    val compose by icon("M7.5 3H3.5a1 1 0 0 0-1 1v8.5a1 1 0 0 0 1 1H12a1 1 0 0 0 1-1v-4M11.5 2l2.5 2.5-5.5 5.5H6V7.5Z")
    val command by icon("M10.500 3 5.500 13")
    val moon by icon("M12.5 9.8A5.3 5.3 0 0 1 6.2 3.500 5.300 5.300 0 1 0 12.500 9.800Z")
    val lock by icon("M4.7 7h6.6a1.2 1.2 0 0 1 1.2 1.2v4.1a1.2 1.2 0 0 1 -1.2 1.2h-6.6a1.2 1.2 0 0 1 -1.2 -1.2v-4.1a1.2 1.2 0 0 1 1.2 -1.2ZM5.500 7V5a2.500 2.500 0 0 1 5 0v2")
    val qr by icon("M2.500 5V2.500H5M11 2.500h2.500V5M13.500 11v2.500H11M5 13.500H2.500V11M5.500 5.500h2v2h-2ZM9.500 5.500h1M10.500 8.500v2h-2M5.500 10.500h1")
    val paste by icon("M4.2 3h7.6a1.2 1.2 0 0 1 1.2 1.2v8.6a1.2 1.2 0 0 1 -1.2 1.2h-7.6a1.2 1.2 0 0 1 -1.2 -1.2v-8.6a1.2 1.2 0 0 1 1.2 -1.2ZM6 3V2h4v1.800H6Z")
    val play by icon("M5 3.5v9l7-4.5Z")
    val window by icon("M3.2 3h9.6a1.2 1.2 0 0 1 1.2 1.2v7.6a1.2 1.2 0 0 1 -1.2 1.2h-9.6a1.2 1.2 0 0 1 -1.2 -1.2v-7.6a1.2 1.2 0 0 1 1.2 -1.2ZM2 6h12")
    val share by icon("M8 10V2.500M5.500 4.800 8 2.300l2.500 2.500M4 8H3v5.500h10V8h-1")
    val select by icon("M6 3h1.500M10 3H8.500M8 3v10M6 13h1.500M10 13H8.500M3 6v4M13 6v4")
    val bookmark by icon("M4.500 2.500h7v11L8 10.800l-3.500 2.700Z")
    val mic by icon("M8 2h0a2 2 0 0 1 2 2v3.5a2 2 0 0 1 -2 2h0a2 2 0 0 1 -2 -2v-3.5a2 2 0 0 1 2 -2ZM3.5 8a4.5 4.5 0 0 0 9 0M8 12.5V14")
    val paperclip by icon("M10.5 4.5 5.6 9.4a1.3 1.3 0 0 0 1.9 1.9l5-5a2.6 2.6 0 0 0-3.7-3.7l-5.1 5.1a3.9 3.9 0 0 0 5.5 5.5l4.3-4.3")
    val waveform by icon("M2.5 6.5v3M5.25 4v8M8 2.5v11M10.75 5v6M13.5 6.5v3")
    val sparkle by icon("M8 2.5 9.2 6.8 13.5 8 9.2 9.2 8 13.5 6.8 9.2 2.5 8 6.8 6.8Z")
    val pause by icon("M5.5 3.5v9M10.5 3.5v9")
    val stop by icon("M5 4h6a1 1 0 0 1 1 1v6a1 1 0 0 1 -1 1h-6a1 1 0 0 1 -1 -1v-6a1 1 0 0 1 1 -1Z")
    val bell by icon("M4 11V7a4 4 0 0 1 8 0v4l1.2 1.5H2.8L4 11ZM6.6 14a1.5 1.5 0 0 0 2.8 0")
    val upload by icon("M4.800 11.500a2.900 2.900 0 0 1-.3-5.800A3.800 3.800 0 0 1 11.800 6a2.800 2.800 0 0 1-.4 5.500M8 13.500V8M6.200 9.600 8 7.800l1.800 1.800")
    val circle by icon("M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z")
    val updown by icon("M5.500 6.200 8 3.700l2.500 2.500M5.500 9.800 8 12.300l2.500-2.500")
    val square by icon("M4.5 3h7a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1 -1.5 1.5h-7a1.5 1.5 0 0 1 -1.5 -1.5v-7a1.5 1.5 0 0 1 1.5 -1.5Z")
    val hand by icon("M4 9.500V5a1 1 0 0 1 2 0V3.500a1 1 0 0 1 2 0V3a1 1 0 0 1 2 0v1.500a1 1 0 0 1 2 0V10a4 4 0 0 1-4 4C5.500 14 4.500 12.500 2.700 10.200a.9.9 0 0 1 1.300-1.200M6 5v3M8 3.500V8M10 4.500V8")
    val box by icon("M2.500 5 8 2.200 13.500 5v6L8 13.800 2.500 11ZM2.500 5 8 7.800 13.500 5M8 7.800v6M5.200 3.600l5.500 2.800")
    val warning by icon("M8 2.500 14 13H2ZM8 6.500v3M8 11.200v.1")
    val open by icon("M7 3.500H3.500v9h9V9M9.500 2.500h4v4M13.500 2.500 7.500 8.500")
    val home by icon("M2.5 7.5 8 3l5.5 4.5M4 6.5v7h8v-7")
    val grid by icon("M3.7 2.5h2.1a1.2 1.2 0 0 1 1.2 1.2v2.1a1.2 1.2 0 0 1 -1.2 1.2h-2.1a1.2 1.2 0 0 1 -1.2 -1.2v-2.1a1.2 1.2 0 0 1 1.2 -1.2ZM10.2 2.5h2.1a1.2 1.2 0 0 1 1.2 1.2v2.1a1.2 1.2 0 0 1 -1.2 1.2h-2.1a1.2 1.2 0 0 1 -1.2 -1.2v-2.1a1.2 1.2 0 0 1 1.2 -1.2ZM3.7 9h2.1a1.2 1.2 0 0 1 1.2 1.2v2.1a1.2 1.2 0 0 1 -1.2 1.2h-2.1a1.2 1.2 0 0 1 -1.2 -1.2v-2.1a1.2 1.2 0 0 1 1.2 -1.2ZM10.2 9h2.1a1.2 1.2 0 0 1 1.2 1.2v2.1a1.2 1.2 0 0 1 -1.2 1.2h-2.1a1.2 1.2 0 0 1 -1.2 -1.2v-2.1a1.2 1.2 0 0 1 1.2 -1.2Z")
    val flameFilled by icon("M9 1.7c.3 2 1.2 3.2 2.3 4.3 1 1 1.7 2.2 1.7 3.8a5 5 0 0 1-10 0c0-1.5.6-2.7 1.5-3.6.2 1.2.8 1.9 1.7 2.1C5.9 5.6 6.9 3.2 9 1.7Z", filled = true)
}
