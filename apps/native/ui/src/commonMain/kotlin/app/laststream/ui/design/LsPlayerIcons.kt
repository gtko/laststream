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
    // Barre haute et barre basse du lecteur web (ui.ts : WHO_ICON, MARK_ICON, SHARE_ICON, REACT_ICON ; icons.ts : info, dialog…).
    val Info: ImageVector by lazy { line("lp.info", "M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0z", "M12 11v5M12 8h.01") }
    val Dialog: ImageVector by lazy { line("lp.dialog", "M20 11.5a7.5 7.5 0 0 1-10.9 6.7L4 19.5l1.2-4.4A7.5 7.5 0 1 1 20 11.5z", "M8.5 10h7M8.5 13.5h4.5") }
    val Who: ImageVector by lazy {
        line("lp.who", "M3 8V5a2 2 0 0 1 2-2h3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3", "M9 10a3 3 0 1 0 6 0a3 3 0 1 0-6 0z", "M7 18c.8-2.3 2.7-3.5 5-3.5s4.2 1.2 5 3.5")
    }
    val Mark: ImageVector by lazy { line("lp.mark", "M8 4H5v16h3M16 4h3v16h-3M9 12h6") }
    val Share: ImageVector by lazy { line("lp.share", "M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M16 6l-4-4-4 4M12 2v14") }
    val React: ImageVector by lazy { line("lp.react", "M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0z", "M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01") }
    val People: ImageVector by lazy {
        line("lp.people", "M5.8 8a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0-6.4 0z", "M3 20c.6-3.3 3-5 6-5s5.4 1.7 6 5", "M14.5 9a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0z", "M16.5 14.2c2.6.1 4.1 1.6 4.5 4.3")
    }
    /** Clap de cinéma (`CINEMA_ICON` de ui.ts) : mode cinéma. */
    val Cinema: ImageVector by lazy { line("lp.cinema", "M20.2 6 3 11l-.9-2.4c-.3-1.1.3-2.2 1.3-2.5l13.5-4c1.1-.3 2.2.3 2.5 1.3Z", "m6.2 5.3 3.1 3.9M12.4 3.4l3.1 4M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z") }
    val Close: ImageVector by lazy { line("lp.close", "M6 6l12 12M18 6L6 18") }
}
