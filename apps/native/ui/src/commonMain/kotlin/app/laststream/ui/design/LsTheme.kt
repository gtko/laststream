package app.laststream.ui.design

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.text.selection.LocalTextSelectionColors
import androidx.compose.foundation.text.selection.TextSelectionColors
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusTarget
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.text.TextStyle

/**
 * Réglages de performance :
 * - [lite] : mode économie (`data-lite` / `data-tv-lite` du web) pour les box Android TV de 2 Go et les petits appareils :
 *   pas d'ombres portées, pas de flou, pas de reflet animé des squelettes, pas d'effet Ken Burns ni d'ombre de logo ;
 * - [reducedMotion] : mouvement réduit, toutes les animations deviennent instantanées.
 */
@Immutable
data class LsPerf(val lite: Boolean = false, val reducedMotion: Boolean = false)

val LocalLsColors = staticCompositionLocalOf { LsColors.Default }
val LocalLsMetrics = staticCompositionLocalOf { LsMetrics.of(LsDevice.Desktop, LsLayout.Wide) }
val LocalLsType = staticCompositionLocalOf<LsType> { error("LsTheme absent : envelopper l'interface dans LsTheme { }") }
val LocalLsPerf = staticCompositionLocalOf { LsPerf() }
val LocalLsScreen = staticCompositionLocalOf<LsScreen?> { null }

/** Style de texte courant (le web hérite de `body` : Plus Jakarta Sans, couleur --text). Utilisé par [LsText]. */
val LocalLsTextStyle = staticCompositionLocalOf { TextStyle.Default }

/** Accès court aux jetons : `Ls.colors.accent`, `Ls.metrics.gutter`, `Ls.type.rowTitle`. */
object Ls {
    val colors: LsColors @Composable @ReadOnlyComposable get() = LocalLsColors.current
    val metrics: LsMetrics @Composable @ReadOnlyComposable get() = LocalLsMetrics.current
    val type: LsType @Composable @ReadOnlyComposable get() = LocalLsType.current
    val perf: LsPerf @Composable @ReadOnlyComposable get() = LocalLsPerf.current
    val input: InputModeState @Composable @ReadOnlyComposable get() = LocalInputMode.current
}

/**
 * Thème Laststream : échelle ([LsDensity]), jetons de l'ambiance du profil, polices, dimensions du gabarit, mode d'entrée
 * suivi automatiquement. À poser une seule fois à la racine de l'app.
 *
 * @param palette ambiance du profil (Réglages › Apparence), [LsPalettes.all].
 * @param accent accent choisi (null : celui de l'ambiance, « Du thème »).
 * @param lite mode économie ; par défaut actif en TV, comme `data-tv-lite` sur les box Android TV.
 * @param tvWidth largeur logique de l'interface TV ([LsTvWidth]).
 */
@Composable
fun LsTheme(
    device: LsDevice,
    palette: LsPalette = LsPalettes.byId(LsPalettes.DEFAULT_ID),
    accent: Long? = null,
    lite: Boolean = device == LsDevice.Tv,
    reducedMotion: Boolean = false,
    tvWidth: Int = LsTvWidth.DEFAULT,
    inputMode: InputModeState? = null,
    content: @Composable () -> Unit,
) {
    LsDensity(device, tvWidth) { screen ->
        val metrics = remember(device, screen.layout, screen.height) { LsMetrics.of(device, screen.layout, screen.height) }
        val fonts = rememberLsFonts()
        val type = remember(fonts, metrics) { LsType(fonts.first, fonts.second, metrics) }
        val colors = remember(palette, accent) { LsPalettes.colors(palette, accent) }
        val perf = remember(lite, reducedMotion) { LsPerf(lite, reducedMotion) }
        val input = inputMode ?: remember(device) { InputModeState(InputModeState.initialFor(device)) }
        val selection = remember(colors) { TextSelectionColors(colors.accent, colors.accent.copy(alpha = 0.35f)) }
        val textStyle = remember(type, colors) { type.body15.copy(color = colors.text) }
        CompositionLocalProvider(
            LocalLsColors provides colors,
            LocalLsMetrics provides metrics,
            LocalLsType provides type,
            LocalLsPerf provides perf,
            LocalLsScreen provides screen,
            LocalInputMode provides input,
            LocalTextSelectionColors provides selection,
            LocalLsTextStyle provides textStyle,
        ) {
            val focusManager = LocalFocusManager.current
            val recovery = remember { FocusRecovery() }
            Box(
                Modifier.fillMaxSize().background(colors.bg).trackInputMode(input).dpadFocusNavigation(focusManager) { recovery.self }
                    .focusRecovery(recovery),
            ) { content() }
            RecoverFocus(recovery)
        }
    }
}

/**
 * Filet du focus perdu (`keepFocus` de tvNav.ts) : quand plus rien n'a le focus (élément retiré, clic dans le vide,
 * champ fermé), la racine le reprend, pour que flèches, OK et Retour arrivent toujours. La flèche suivante entre alors
 * dans la page (premier élément dans cette direction), comme `focusFirstOnScreen` du web.
 */
internal class FocusRecovery {
    val requester = FocusRequester()
    var lost by mutableStateOf(false)

    /** La racine elle-même a le focus (rien d'autre) : la prochaine flèche entre dans la page. */
    var self = false
}

private fun Modifier.focusRecovery(r: FocusRecovery): Modifier =
    focusRequester(r.requester).onFocusChanged { r.lost = !it.hasFocus; r.self = it.isFocused }.focusTarget()

/** Rend le focus à la racine une image après sa perte, si personne ne l'a repris entre-temps. */
@Composable
private fun RecoverFocus(r: FocusRecovery) {
    val lost = r.lost
    LaunchedEffect(lost) {
        if (!lost) return@LaunchedEffect
        withFrameNanos { }
        if (r.lost) runCatching { r.requester.requestFocus() }
    }
}
