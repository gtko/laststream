package app.laststream.ui.design

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.unit.dp

/**
 * Icônes de l'app web (apps/web/src/ui/icons.ts, plus micro et téléphone de la recherche TV), en [ImageVector] 24×24.
 * Généré depuis les SVG : `circle` et `rect rx` sont réécrits en chemins, `fill="currentColor"` d'un élément le remplit.
 * Les tracés sont noirs : [LsIcon] les teinte (ColorFilter.tint), comme `currentColor`.
 */
object LsIcons {
    /** Icône web « bell » (apps/web/src/ui/icons.ts). */
    val Bell: ImageVector by lazy {
        icon("bell", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M6 17V11a6 6 0 0 1 12 0v6l1.5 2h-15zM10 21h4", fill = false, stroke = true)
        }
    }

    /** Icône web « chev » (apps/web/src/ui/icons.ts). */
    val Chev: ImageVector by lazy {
        icon("chev", strokeWidth = 2.4f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M9 5l7 7-7 7", fill = false, stroke = true)
        }
    }

    /** Icône web « star » (apps/web/src/ui/icons.ts). */
    val Star: ImageVector by lazy {
        icon("star", strokeWidth = 2f, cap = StrokeCap.Butt, join = StrokeJoin.Round) {
            p("M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z", fill = false, stroke = true)
        }
    }

    /** Icône web « starOn » (apps/web/src/ui/icons.ts). */
    val StarOn: ImageVector by lazy {
        icon("starOn", strokeWidth = 2f, cap = StrokeCap.Butt, join = StrokeJoin.Round) {
            p("M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z", fill = true, stroke = true)
        }
    }

    /** Icône web « tv » (apps/web/src/ui/icons.ts). */
    val Tv: ImageVector by lazy {
        icon("tv", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M5 5h14a2 2 0 0 1 2 2v8a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-8a2 2 0 0 1 2 -2z", fill = false, stroke = true)
            p("M8 21h8M12 17v4", fill = false, stroke = true)
        }
    }

    /** Icône web « gear » (apps/web/src/ui/icons.ts). */
    val Gear: ImageVector by lazy {
        icon("gear", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M9 12a3 3 0 1 0 6 0a3 3 0 1 0 -6 0z", fill = false, stroke = true)
            p("M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z", fill = false, stroke = true)
        }
    }

    /** Icône web « dots » (apps/web/src/ui/icons.ts). */
    val Dots: ImageVector by lazy {
        icon("dots", strokeWidth = 2f, cap = StrokeCap.Butt, join = StrokeJoin.Miter) {
            p("M3 12a2 2 0 1 0 4 0a2 2 0 1 0 -4 0z", fill = true, stroke = false)
            p("M10 12a2 2 0 1 0 4 0a2 2 0 1 0 -4 0z", fill = true, stroke = false)
            p("M17 12a2 2 0 1 0 4 0a2 2 0 1 0 -4 0z", fill = true, stroke = false)
        }
    }

    /** Icône web « play » (apps/web/src/ui/icons.ts). */
    val Play: ImageVector by lazy {
        icon("play", strokeWidth = 2f, cap = StrokeCap.Butt, join = StrokeJoin.Miter) {
            p("M7 4l13 8-13 8z", fill = true, stroke = false)
        }
    }

    /** Icône web « info » (apps/web/src/ui/icons.ts). */
    val Info: ImageVector by lazy {
        icon("info", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Miter) {
            p("M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0z", fill = false, stroke = true)
            p("M12 11v5M12 8h.01", fill = false, stroke = true)
        }
    }

    /** Icône web « search » (apps/web/src/ui/icons.ts). */
    val Search: ImageVector by lazy {
        icon("search", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Miter) {
            p("M4 11a7 7 0 1 0 14 0a7 7 0 1 0 -14 0z", fill = false, stroke = true)
            p("M20 20l-3.5-3.5", fill = false, stroke = true)
        }
    }

    /** Icône web « home » (apps/web/src/ui/icons.ts). */
    val Home: ImageVector by lazy {
        icon("home", strokeWidth = 2f, cap = StrokeCap.Butt, join = StrokeJoin.Round) {
            p("M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z", fill = false, stroke = true)
        }
    }

    /** Icône web « dice » (apps/web/src/ui/icons.ts). */
    val Dice: ImageVector by lazy {
        icon("dice", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M7.5 3.5h9a4 4 0 0 1 4 4v9a4 4 0 0 1 -4 4h-9a4 4 0 0 1 -4 -4v-9a4 4 0 0 1 4 -4z", fill = false, stroke = true)
            p("M7.4 8.5a1.1 1.1 0 1 0 2.2 0a1.1 1.1 0 1 0 -2.2 0z", fill = true, stroke = true)
            p("M10.9 12a1.1 1.1 0 1 0 2.2 0a1.1 1.1 0 1 0 -2.2 0z", fill = true, stroke = true)
            p("M14.4 15.5a1.1 1.1 0 1 0 2.2 0a1.1 1.1 0 1 0 -2.2 0z", fill = true, stroke = true)
        }
    }

    /** Icône web « compass » (apps/web/src/ui/icons.ts). */
    val Compass: ImageVector by lazy {
        icon("compass", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Miter) {
            p("M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0z", fill = false, stroke = true)
            p("M15.5 8.5l-2 5-5 2 2-5z", fill = false, stroke = true)
        }
    }

    /** Icône web « clock » (apps/web/src/ui/icons.ts). */
    val Clock: ImageVector by lazy {
        icon("clock", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0z", fill = false, stroke = true)
            p("M12 7v5l3 2", fill = false, stroke = true)
        }
    }

    /** Icône web « list » (apps/web/src/ui/icons.ts). */
    val List: ImageVector by lazy {
        icon("list", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Miter) {
            p("M5 4h14v17l-7-4-7 4z", fill = false, stroke = true)
        }
    }

    /** Icône web « stats » (apps/web/src/ui/icons.ts). */
    val Stats: ImageVector by lazy {
        icon("stats", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Miter) {
            p("M4 20V10M10 20V4M16 20v-7M22 20H2", fill = false, stroke = true)
        }
    }

    /** Icône web « film » (apps/web/src/ui/icons.ts). */
    val Film: ImageVector by lazy {
        icon("film", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-10a2 2 0 0 1 2 -2z", fill = false, stroke = true)
            p("M10 9.5v5l4.5-2.5z", fill = true, stroke = true)
        }
    }

    /** Icône web « plus » (apps/web/src/ui/icons.ts). */
    val Plus: ImageVector by lazy {
        icon("plus", strokeWidth = 2.2f, cap = StrokeCap.Round, join = StrokeJoin.Miter) {
            p("M12 5v14M5 12h14", fill = false, stroke = true)
        }
    }

    /** Icône web « check » (apps/web/src/ui/icons.ts). */
    val Check: ImageVector by lazy {
        icon("check", strokeWidth = 2.4f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M5 12.5l4.5 4.5L19 7.5", fill = false, stroke = true)
        }
    }

    /** Icône web « link » (apps/web/src/ui/icons.ts). */
    val Link: ImageVector by lazy {
        icon("link", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1", fill = false, stroke = true)
        }
    }

    /** Icône web « share » (apps/web/src/ui/icons.ts). */
    val Share: ImageVector by lazy {
        icon("share", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M12 15V4M8 8l4-4 4 4M5 12v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7", fill = false, stroke = true)
        }
    }

    /** Icône web « back » (apps/web/src/ui/icons.ts). */
    val Back: ImageVector by lazy {
        icon("back", strokeWidth = 2.2f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M15 5l-7 7 7 7", fill = false, stroke = true)
        }
    }

    /** Icône web « sound » (apps/web/src/ui/icons.ts). */
    val Sound: ImageVector by lazy {
        icon("sound", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M4 9v6h4l5 4V5L8 9zM17 9a4 4 0 0 1 0 6M19.5 6.5a8 8 0 0 1 0 11", fill = false, stroke = true)
        }
    }

    /** Icône web « close » (apps/web/src/ui/icons.ts). */
    val Close: ImageVector by lazy {
        icon("close", strokeWidth = 2.2f, cap = StrokeCap.Round, join = StrokeJoin.Miter) {
            p("M6 6l12 12M18 6L6 18", fill = false, stroke = true)
        }
    }

    /** Icône web « users » (apps/web/src/ui/icons.ts). */
    val Users: ImageVector by lazy {
        icon("users", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M5.8 8a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0 -6.4 0z", fill = false, stroke = true)
            p("M3 20c.6-3.3 3-5 6-5s5.4 1.7 6 5", fill = false, stroke = true)
            p("M14.5 9a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0 -5 0z", fill = false, stroke = true)
            p("M16.5 14.2c2.6.1 4.1 1.6 4.5 4.3", fill = false, stroke = true)
        }
    }

    /** Icône web « bellOn » (apps/web/src/ui/icons.ts). */
    val BellOn: ImageVector by lazy {
        icon("bellOn", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M6 17V11a6 6 0 0 1 12 0v6l1.5 2h-15zM10 21h4", fill = true, stroke = true)
        }
    }

    /** Icône web « lock » (apps/web/src/ui/icons.ts). */
    val Lock: ImageVector by lazy {
        icon("lock", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M7 11h10a2 2 0 0 1 2 2v5a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2v-5a2 2 0 0 1 2 -2z", fill = false, stroke = true)
            p("M8 11V8a4 4 0 0 1 8 0v3", fill = false, stroke = true)
        }
    }

    /** Icône web « pencil » (apps/web/src/ui/icons.ts). */
    val Pencil: ImageVector by lazy {
        icon("pencil", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M4 20h4L19 9l-4-4L4 16z", fill = false, stroke = true)
        }
    }

    /** Icône web « grid » (apps/web/src/ui/icons.ts). */
    val Grid: ImageVector by lazy {
        icon("grid", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M5 3.5h4a1.5 1.5 0 0 1 1.5 1.5v4a1.5 1.5 0 0 1 -1.5 1.5h-4a1.5 1.5 0 0 1 -1.5 -1.5v-4a1.5 1.5 0 0 1 1.5 -1.5z", fill = false, stroke = true)
            p("M15 3.5h4a1.5 1.5 0 0 1 1.5 1.5v4a1.5 1.5 0 0 1 -1.5 1.5h-4a1.5 1.5 0 0 1 -1.5 -1.5v-4a1.5 1.5 0 0 1 1.5 -1.5z", fill = false, stroke = true)
            p("M5 13.5h4a1.5 1.5 0 0 1 1.5 1.5v4a1.5 1.5 0 0 1 -1.5 1.5h-4a1.5 1.5 0 0 1 -1.5 -1.5v-4a1.5 1.5 0 0 1 1.5 -1.5z", fill = false, stroke = true)
            p("M15 13.5h4a1.5 1.5 0 0 1 1.5 1.5v4a1.5 1.5 0 0 1 -1.5 1.5h-4a1.5 1.5 0 0 1 -1.5 -1.5v-4a1.5 1.5 0 0 1 1.5 -1.5z", fill = false, stroke = true)
        }
    }

    /** Icône web « layers » (apps/web/src/ui/icons.ts). */
    val Layers: ImageVector by lazy {
        icon("layers", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M12 3l9 5-9 5-9-5 9-5z", fill = false, stroke = true)
            p("M3 13l9 5 9-5", fill = false, stroke = true)
        }
    }

    /** Icône web « calendar » (apps/web/src/ui/icons.ts). */
    val Calendar: ImageVector by lazy {
        icon("calendar", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2z", fill = false, stroke = true)
            p("M3 10h18M8 3v4M16 3v4", fill = false, stroke = true)
        }
    }

    /** Icône web « shield » (apps/web/src/ui/icons.ts). */
    val Shield: ImageVector by lazy {
        icon("shield", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M12 3l8 3v5.5c0 4.6-3.3 8.4-8 9.5-4.7-1.1-8-4.9-8-9.5V6z", fill = false, stroke = true)
        }
    }

    /** Icône web « switch » (apps/web/src/ui/icons.ts). */
    val Switch: ImageVector by lazy {
        icon("switch", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M4 8h13l-3-3M20 16H7l3 3", fill = false, stroke = true)
        }
    }

    /** Icône web « logout » (apps/web/src/ui/icons.ts). */
    val Logout: ImageVector by lazy {
        icon("logout", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4", fill = false, stroke = true)
            p("M16 17l5-5-5-5M21 12H9", fill = false, stroke = true)
        }
    }

    /** Icône web « party » (apps/web/src/ui/icons.ts). */
    val Party: ImageVector by lazy {
        icon("party", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M4.5 5h9a2 2 0 0 1 2 2v7a2 2 0 0 1 -2 2h-9a2 2 0 0 1 -2 -2v-7a2 2 0 0 1 2 -2z", fill = false, stroke = true)
            p("M15.5 10.5l6-3.5v8l-6-3.5", fill = false, stroke = true)
        }
    }

    /** Icône web « download » (apps/web/src/ui/icons.ts). */
    val Download: ImageVector by lazy {
        icon("download", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M12 4v11m0 0l-4-4m4 4l4-4M5 19h14", fill = false, stroke = true)
        }
    }

    /** Icône web « feedback » (apps/web/src/ui/icons.ts). */
    val Feedback: ImageVector by lazy {
        icon("feedback", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z", fill = false, stroke = true)
            p("M12 8v4M12 15.5h.01", fill = false, stroke = true)
        }
    }

    /** Icône web « forum » (apps/web/src/ui/icons.ts). */
    val Forum: ImageVector by lazy {
        icon("forum", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M4 5h11a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H9l-4 3v-3H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z", fill = false, stroke = true)
            p("M19 9h1a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-1v2l-3-2h-4a2 2 0 0 1-2-2", fill = false, stroke = true)
        }
    }

    /** Icône web « pause » (apps/web/src/ui/icons.ts). */
    val Pause: ImageVector by lazy {
        icon("pause", strokeWidth = 2f, cap = StrokeCap.Butt, join = StrokeJoin.Miter) {
            p("M7 4h4v16H7zM13 4h4v16h-4z", fill = true, stroke = false)
        }
    }

    /** Icône web « expand » (apps/web/src/ui/icons.ts). */
    val Expand: ImageVector by lazy {
        icon("expand", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5", fill = false, stroke = true)
        }
    }

    /** Icône web « mute » (apps/web/src/ui/icons.ts). */
    val Mute: ImageVector by lazy {
        icon("mute", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M4 9v6h4l5 4V5L8 9zM17 9l5 6M22 9l-5 6", fill = false, stroke = true)
        }
    }

    /** Icône web « mic » (apps/web/src/ui/icons.ts). */
    val Mic: ImageVector by lazy {
        icon("mic", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M12 3h0a3 3 0 0 1 3 3v5a3 3 0 0 1 -3 3h0a3 3 0 0 1 -3 -3v-5a3 3 0 0 1 3 -3z", fill = false, stroke = true)
            p("M5 11a7 7 0 0 0 14 0M12 18v3", fill = false, stroke = true)
        }
    }

    /** Icône web « phone » (apps/web/src/ui/icons.ts). */
    val Phone: ImageVector by lazy {
        icon("phone", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M8.5 2h7a2.5 2.5 0 0 1 2.5 2.5v15a2.5 2.5 0 0 1 -2.5 2.5h-7a2.5 2.5 0 0 1 -2.5 -2.5v-15a2.5 2.5 0 0 1 2.5 -2.5z", fill = false, stroke = true)
            p("M10 18h4", fill = false, stroke = true)
        }
    }

    /** Œil du champ mot de passe (auth-ui.ts `EYE_SVG`). */
    val Eye: ImageVector by lazy {
        icon("eye", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z", fill = false, stroke = true)
            p("M9 12a3 3 0 1 0 6 0a3 3 0 1 0 -6 0z", fill = false, stroke = true)
        }
    }

    /** Œil barré (auth-ui.ts `EYE_OFF_SVG`). */
    val EyeOff: ImageVector by lazy {
        icon("eyeOff", strokeWidth = 2f, cap = StrokeCap.Round, join = StrokeJoin.Round) {
            p("M17.9 17.9A10.1 10.1 0 0 1 12 19C5.6 19 2 12 2 12a18 18 0 0 1 5.1-5.9M9.9 5.2A9.7 9.7 0 0 1 12 5c6.4 0 10 7 10 7a18 18 0 0 1-2.2 3.2M1 1l22 22", fill = false, stroke = true)
            p("M14.1 14.1a3 3 0 1 1-4.2-4.2", fill = false, stroke = true)
        }
    }

}

/** Constructeur des icônes : un ou plusieurs chemins SVG, tracés et/ou remplis. */
internal class IconPaths(private val builder: ImageVector.Builder, private val strokeWidth: Float, private val cap: StrokeCap, private val join: StrokeJoin) {
    fun p(d: String, fill: Boolean, stroke: Boolean) {
        builder.addPath(
            pathData = addPathNodes(d),
            fill = if (fill) SolidColor(Color.Black) else null,
            stroke = if (stroke) SolidColor(Color.Black) else null,
            strokeLineWidth = if (stroke) strokeWidth else 0f,
            strokeLineCap = cap,
            strokeLineJoin = join,
        )
    }
}

internal fun icon(name: String, strokeWidth: Float, cap: StrokeCap, join: StrokeJoin, block: IconPaths.() -> Unit): ImageVector {
    val b = ImageVector.Builder(name = "ls.$name", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f)
    IconPaths(b, strokeWidth, cap, join).block()
    return b.build()
}
