package app.laststream.ui.design

import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color

/**
 * Jetons de couleur de l'app web (apps/web/src/styles/styles.css, `:root`). Mêmes noms, en camelCase :
 * `--surface-2` → [surface2], `--text-hi` → [textHi]. Les `*-rgb` du web servent aux transparences :
 * ici on écrit `colors.ink.copy(alpha = 0.08f)` à la place de `rgba(var(--ink-rgb), 0.08)`.
 */
@Immutable
data class LsColors(
    val bg: Color,
    val surface: Color,
    val surface2: Color,
    val surfaceLow: Color,
    val surface3: Color,
    val raise: Color,
    val line: Color,
    val line2: Color,
    val line3: Color,
    val text: Color,
    val soft: Color,
    val muted: Color,
    val dim: Color,
    val accent: Color,
    val accentHover: Color,
    val onAccent: Color,
    /** Texte le plus fort sur les fonds de l'app. */
    val textHi: Color,
    /** Encre des voiles et contours clairs (`--ink-rgb`). */
    val ink: Color,
    /** Ombres et voiles sombres (`--shade`). */
    val shade: Color,
    /** Sur image ou vidéo : reste clair quel que soit le thème (`--on-media`). */
    val onMedia: Color,
    val inputBorder: Color,
    val danger: Color,
    val dangerText: Color,
    val dangerBg: Color,
    val success: Color,
    val warning: Color,
    val error: Color,
    val teal: Color,
    val gold: Color,
    /** Base claire (ambiances « Affiche », « Latte »…) : quelques réglages changent (logos sombres, ombres de texte). */
    val isLight: Boolean,
) {
    /** Contour du survol souris d'une carte (`outline: 2px solid var(--dim)`). */
    val hoverOutline: Color get() = dim

    /** Fond des boutons ronds au survol (`rgba(58, 58, 63, 0.75)`). */
    val roundHover: Color get() = Color(0xBF3A3A3F)

    /** Contour du numéro du Top 10 (`-webkit-text-stroke: 6px #57565a`). */
    val rankStroke: Color get() = Color(0xFF57565A)

    /** Voile des modales (`rgba(5, 5, 6, 0.78)`). */
    val backdrop: Color get() = Color(0xC7050506)

    /** Bouton principal : couleur du texte (clair sur sombre), l'accent restant à la progression et à la page courante. */
    val primary: Color get() = text
    val onPrimary: Color get() = bg

    companion object {
        /** Ambiance par défaut, valeurs exactes de styles.css (le web n'applique alors aucun jeton calculé). */
        val Default = LsColors(
            bg = Color(0xFF0B0B0C),
            surface = Color(0xFF161617),
            surface2 = Color(0xFF1D1B1B),
            surfaceLow = Color(0xFF111112),
            surface3 = Color(0xFF29292C),
            raise = Color(0xFF2E2E32),
            line = Color(0xFF252528),
            line2 = Color(0xFF2D2D31),
            line3 = Color(0xFF3D3D42),
            text = Color(0xFFF3F1EC),
            soft = Color(0xFFE3E0D9),
            muted = Color(0xFFC6C3BB),
            dim = Color(0xFFA09D95),
            accent = Color(0xFFFF5A36),
            accentHover = Color(0xFFFF6D4D),
            onAccent = Color(0xFF0B0B0C),
            textHi = Color.White,
            ink = Color.White,
            shade = Color.Black,
            onMedia = Color.White,
            inputBorder = Color(0xFF6E6C69),
            danger = Color(0xFFFF8F80),
            dangerText = Color(0xFFFFC2B8),
            dangerBg = Color(0x1FFF5A36),
            success = Color(0xFF4ADE80),
            warning = Color(0xFFFBBF24),
            error = Color(0xFFE5484D),
            teal = Color(0xFF19C3A6),
            gold = Color(0xFFF5B700),
            isLight = false,
        )
    }
}
