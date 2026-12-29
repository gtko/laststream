package app.laststream.ui.design

import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt

/**
 * Ambiances (thèmes complets) de l'app web, port de apps/web/src/data/palettes.ts : 4 couleurs (fond, surface, texte,
 * accent) suffisent, le reste se déduit avec les mêmes formules (contrastes AA garantis). Choix par profil, comme le web.
 */
@Immutable
data class LsPalette(
    val id: String,
    val name: String,
    val light: Boolean,
    val bg: Long,
    val surface: Long,
    val text: Long,
    val accent: Long,
    val line: Long? = null,
    val muted: Long? = null,
    val dim: Long? = null,
    /** Police des titres propre à l'ambiance (le web la charge depuis Google Fonts) ; null : Host Grotesk. */
    val fontTitle: String? = null,
    val credit: String? = null,
)

/** Accents proposés dans Réglages › Apparence (apps/web/src/data/theme.ts, PRESETS). « Du thème » : null. */
object LsAccents {
    const val THEME = "laststream"
    val presets: List<Pair<String, Long?>> = listOf(
        "laststream" to null,
        "stremio" to 0xFF7B5BF5,
        "teal" to 0xFF19C3A6,
        "amber" to 0xFFF5B700,
    )
}

object LsPalettes {
    const val DEFAULT_ID = "laststream"

    val all: List<LsPalette> = listOf(
        LsPalette("laststream", "Laststream", false, 0xFF0B0B0C, 0xFF161617, 0xFFF3F1EC, 0xFFFF5A36, 0xFF252528, 0xFFC6C3BB, 0xFFA09D95),
        LsPalette("salle", "Salle", false, 0xFF110D09, 0xFF1D1711, 0xFFF5EDE2, 0xFFF0A830, muted = 0xFFCFC2B0, dim = 0xFFAC9D8A, fontTitle = "Fraunces"),
        LsPalette("regie", "Régie", false, 0xFF0E1113, 0xFF171C1F, 0xFFE8EEF0, 0xFF3DDC84, muted = 0xFFBFCACF, dim = 0xFF95A3A9, fontTitle = "Space Grotesk"),
        LsPalette("affiche", "Affiche", true, 0xFFF6F0E6, 0xFFFFFAF2, 0xFF1D1A16, 0xFFC8291B, 0xFFE4D9C7, 0xFF4F483F, 0xFF6B6258),
        LsPalette("contraste", "Contraste élevé", false, 0xFF000000, 0xFF111111, 0xFFFFFFFF, 0xFFFFE14D, 0xFF5C5C5C, 0xFFECECEC, 0xFFD6D6D6),
        LsPalette("catppuccin-mocha", "Catppuccin Mocha", false, 0xFF1E1E2E, 0xFF313244, 0xFFCDD6F4, 0xFFCBA6F7, 0xFF45475A, 0xFFBAC2DE, 0xFFA6ADC8, credit = "Catppuccin · github.com/catppuccin/catppuccin"),
        LsPalette("catppuccin-latte", "Catppuccin Latte", true, 0xFFEFF1F5, 0xFFE6E9EF, 0xFF4C4F69, 0xFF8839EF, 0xFFCCD0DA, 0xFF4C4F69, 0xFF5C5F77, credit = "Catppuccin · github.com/catppuccin/catppuccin"),
        LsPalette("dracula", "Dracula", false, 0xFF282A36, 0xFF343746, 0xFFF8F8F2, 0xFFBD93F9, 0xFF44475A, 0xFFD6D8E5, 0xFFB2B6CC, credit = "Dracula Theme · draculatheme.com"),
        LsPalette("nord", "Nord", false, 0xFF2E3440, 0xFF3B4252, 0xFFECEFF4, 0xFF88C0D0, 0xFF4C566A, 0xFFE5E9F0, 0xFFD8DEE9, credit = "Nord · nordtheme.com"),
        LsPalette("rose-pine", "Rosé Pine", false, 0xFF191724, 0xFF1F1D2E, 0xFFE0DEF4, 0xFFEBBCBA, 0xFF26233A, 0xFFC4C1DC, 0xFF908CAA, credit = "Rosé Pine · rosepinetheme.com"),
        LsPalette("rose-pine-dawn", "Rosé Pine Dawn", true, 0xFFFAF4ED, 0xFFFFFAF3, 0xFF575279, 0xFF286983, 0xFFDFDAD9, 0xFF575279, 0xFF6E6A86, credit = "Rosé Pine · rosepinetheme.com"),
        LsPalette("gruvbox", "Gruvbox", false, 0xFF282828, 0xFF3C3836, 0xFFEBDBB2, 0xFFFE8019, 0xFF504945, 0xFFD5C4A1, 0xFFBDAE93, credit = "Gruvbox · github.com/morhetz/gruvbox"),
    )

    fun byId(id: String?): LsPalette = all.firstOrNull { it.id == id } ?: all.first()

    /**
     * Jetons de l'ambiance avec l'accent donné (null : celui de l'ambiance). Ambiance et accent par défaut : valeurs exactes
     * de styles.css, comme le web qui ne pose alors aucun jeton calculé.
     */
    fun colors(palette: LsPalette = all.first(), accent: Long? = null): LsColors {
        val acc = accent ?: palette.accent
        if (palette.id == DEFAULT_ID && acc == palette.accent) return LsColors.Default
        val bg = palette.bg
        val surface = palette.surface
        val text = palette.text
        val light = palette.light
        val line = palette.line ?: mix(surface, text, 0.08f)
        val strong = ensureContrast(text, bg, 7.0, if (light) BLACK else WHITE)
        val status = if (light) LightStatus else DarkStatus
        return LsColors(
            bg = c(bg),
            surface = c(surface),
            surface2 = c(mix(surface, acc, 0.04f)),
            surfaceLow = c(mix(bg, surface, 0.45f)),
            surface3 = c(mix(surface, acc, 0.16f)),
            raise = c(mix(surface, text, if (light) 0.07f else 0.1f)),
            line = c(line),
            line2 = c(mix(line, text, 0.05f)),
            line3 = c(mix(line, text, 0.15f)),
            text = c(strong),
            soft = c(ensureContrast(mix(text, bg, 0.07f), bg, 7.0, text)),
            muted = c(ensureContrast(palette.muted ?: mix(text, bg, 0.2f), bg, 4.5, text)),
            dim = c(ensureContrast(palette.dim ?: mix(text, bg, 0.38f), bg, 4.5, text)),
            accent = c(acc),
            accentHover = c(mix(acc, if (light) BLACK else WHITE, if (light) 0.12f else 0.11f)),
            onAccent = c(onAccent(acc, if (light) 0xFF14110D else bg)),
            textHi = if (light) c(mix(strong, BLACK, 0.4f)) else Color.White,
            ink = if (light) c(text) else Color.White,
            shade = Color.Black,
            onMedia = Color.White,
            inputBorder = c(ensureContrast(mix(bg, text, 0.35f), bg, 3.0, text)),
            danger = status[0], dangerText = status[1], dangerBg = status[2],
            success = status[3], warning = status[4], error = status[5],
            teal = Color(0xFF19C3A6),
            gold = Color(0xFFF5B700),
            isLight = light,
        )
    }

    private const val BLACK = 0xFF000000
    private const val WHITE = 0xFFFFFFFF
    private val DarkStatus = listOf(Color(0xFFFF8F80), Color(0xFFFFC2B8), Color(0x1FFF5A36), Color(0xFF4ADE80), Color(0xFFFBBF24), Color(0xFFE5484D))
    private val LightStatus = listOf(Color(0xFFB42318), Color(0xFF8A1C12), Color(0x1AB42318), Color(0xFF15803D), Color(0xFFA15C07), Color(0xFFC4262D))

    private fun c(argb: Long) = Color(argb)
}

// ---------- Calculs de couleur (mêmes formules que palettes.ts, sur des entiers 0xAARRGGBB) ----------

private fun ch(v: Long, shift: Int) = ((v shr shift) and 0xFF).toInt()

/** Mélange linéaire de deux couleurs (t = 0 : a, t = 1 : b), arrondi à l'entier comme le web. */
internal fun mix(a: Long, b: Long, t: Float): Long {
    fun m(s: Int): Long {
        val x = ch(a, s)
        val y = ch(b, s)
        return (x + (y - x) * t).roundToInt().coerceIn(0, 255).toLong()
    }
    return (0xFFL shl 24) or (m(16) shl 16) or (m(8) shl 8) or m(0)
}

private fun luminance(v: Long): Double {
    fun lin(c: Int): Double {
        val x = c / 255.0
        return if (x <= 0.03928) x / 12.92 else ((x + 0.055) / 1.055).pow(2.4)
    }
    return 0.2126 * lin(ch(v, 16)) + 0.7152 * lin(ch(v, 8)) + 0.0722 * lin(ch(v, 0))
}

/** Rapport de contraste WCAG (1 à 21). */
fun contrastRatio(a: Long, b: Long): Double {
    val la = luminance(a)
    val lb = luminance(b)
    return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)
}

/** Rapproche `fg` de `toward` jusqu'à atteindre `minRatio` de contraste sur `bg` (au pire : `toward`). */
internal fun ensureContrast(fg: Long, bg: Long, minRatio: Double, toward: Long): Long {
    var c = fg
    var k = 1
    while (k <= 20 && contrastRatio(c, bg) < minRatio) {
        c = mix(fg, toward, k / 20f)
        k++
    }
    return c
}

/** Texte sur l'accent : le fond sombre donné tant qu'il tient 4,5:1, sinon blanc. */
internal fun onAccent(accent: Long, dark: Long = 0xFF0B0B0C): Long = if (contrastRatio(accent, dark) >= 4.5) dark else 0xFFFFFFFF

/** Écart absolu maximal entre deux couleurs, par canal (tests). */
internal fun channelDistance(a: Long, b: Long): Int = listOf(16, 8, 0).maxOf { abs(ch(a, it) - ch(b, it)) }
