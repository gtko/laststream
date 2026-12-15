package app.laststream.ui.design

import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector

/** Icônes du lecteur web (apps/web/src/player/icons.ts, `LI`) : trait de 2, bouts et jointures arrondis. */
object LsPlayerIcons {
    private fun line(name: String, vararg paths: String): ImageVector =
        icon(name, strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Round) { paths.forEach { p(it, fill = false, stroke = true) } }

    val Play: ImageVector by lazy { icon("lp.play", 2f, StrokeCap.Butt, StrokeJoin.Miter) { p("M7 4l13 8-13 8z", fill = true, stroke = false) } }
    val Pause: ImageVector by lazy { icon("lp.pause", 2f, StrokeCap.Butt, StrokeJoin.Miter) { p("M6 4h4v16H6zM14 4h4v16h-4z", fill = true, stroke = false) } }
    val Back10: ImageVector by lazy {
        line("lp.back10", "M3 12a9 9 0 1 0 3-6.7", "M3 4v5h5", "M9.5 15.5v-4.2l-1 .6M13 11.3h2.2a.9.9 0 0 1 .9.9v2.4a.9.9 0 0 1-.9.9H13z")
    }
    val Fwd10: ImageVector by lazy {
        line("lp.fwd10", "M21 12a9 9 0 1 1-3-6.7", "M21 4v5h-5", "M9.5 15.5v-4.2l-1 .6M13 11.3h2.2a.9.9 0 0 1 .9.9v2.4a.9.9 0 0 1-.9.9H13z")
    }
    val Volume: ImageVector by lazy { line("lp.vol", "M4 9v6h4l5 4V5L8 9z", "M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12") }
    val Mute: ImageVector by lazy { line("lp.mute", "M4 9v6h4l5 4V5L8 9z", "M17 9l5 6M22 9l-5 6") }
    val Tracks: ImageVector by lazy {
        line("lp.tracks", "M6 5h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3z", "M7 12h3M12.5 12H17M7 15.5h5M14 15.5h3")
    }
    val Source: ImageVector by lazy { line("lp.source", "M4 7h16M4 12h16M4 17h10", "M16 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0z") }
    val List: ImageVector by lazy { line("lp.list", "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01") }
    val Full: ImageVector by lazy { line("lp.full", "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5") }
    val FullExit: ImageVector by lazy { line("lp.fullExit", "M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5") }
    val Gear: ImageVector by lazy {
        line("lp.gear", "M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0z", "M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1")
    }
    val Back: ImageVector by lazy { line("lp.back", "M19 12H5M12 19l-7-7 7-7") }
    val Next: ImageVector by lazy { line("lp.next", "M5 5l9 7-9 7zM18 5v14") }
    val ChevDown: ImageVector by lazy { line("lp.chevDown", "M6 9l6 6 6-6") }
    val Check: ImageVector by lazy { line("lp.check", "M5 12.5l4.5 4.5L19 7.5") }
}
