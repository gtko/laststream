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

    /** Fond des boutons ronds au survol (`rgba(60, 56, 78, 0.75)` en dur dans le web). */
    val roundHover: Color get() = Color(0xBF3C384E)

    /** Contour du numéro du Top 10 (`-webkit-text-stroke: 6px #5b566a`). */
    val rankStroke: Color get() = Color(0xFF5B566A)

    /** Voile des modales (`rgba(6, 5, 9, 0.78)`). */
    val backdrop: Color get() = Color(0xC7060509)

    companion object {
        /** Ambiance par défaut, valeurs exactes de styles.css (le web n'applique alors aucun jeton calculé). */
        val Default = LsColors(
            bg = Color(0xFF0C0B11),
            surface = Color(0xFF17151F),
            surface2 = Color(0xFF1D1520),
            surfaceLow = Color(0xFF15121D),
            surface3 = Color(0xFF2B2440),
            raise = Color(0xFF2F2B3B),
            line = Color(0xFF24212E),
            line2 = Color(0xFF2A2735),
            line3 = Color(0xFF3A3647),
            text = Color(0xFFF4F2F7),
            soft = Color(0xFFE4E0EC),
            muted = Color(0xFFC9C4D6),
            dim = Color(0xFFA19DAE),
            accent = Color(0xFFFF5A36),
            accentHover = Color(0xFFFF6D4D),
            onAccent = Color(0xFF0C0B11),
            textHi = Color.White,
            ink = Color.White,
            shade = Color.Black,
            onMedia = Color.White,
            inputBorder = Color(0xFF6B6680),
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
