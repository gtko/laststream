package app.laststream.ui.design

import androidx.compose.runtime.Immutable
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** Appareil : change l'interaction (télécommande, souris, toucher) et quelques réglages de focus, pas la mise en page. */
enum class LsDevice { Phone, Tv, Desktop }

/**
 * Gabarit de mise en page, mêmes seuils que les media queries du web (styles.css) : bureau ≥ 1024 px, tablette 641-1023 px,
 * mobile ≤ 640 px. La TV est toujours en [Wide] (largeur logique 1280 à 1920, voir [LsDensity]).
 */
enum class LsLayout {
    Mobile, Tablet, Wide;

    companion object {
        fun forWidth(width: Dp): LsLayout = when {
            width <= 640.dp -> Mobile
            width < 1024.dp -> Tablet
            else -> Wide
        }
    }
}

/**
 * Dimensions du web (px CSS = dp) selon le gabarit et l'appareil. Les noms reprennent les classes du web :
 * `posterWidth` = `.card`, `landWidth` = `.card.tile-land`, `top10*` = `.top-item`…
 */
@Immutable
data class LsMetrics(
    val device: LsDevice,
    val layout: LsLayout,
    /** Marge de page (`--gutter`). */
    val gutter: Dp,
    /** Titre texte de la une (`--title-size`) et hauteur du logo (`--logo-h`). */
    val heroTitleSize: TextUnit,
    val heroLogoHeight: Dp,
    val heroBottomPadding: Dp,
    val topbarHeight: Dp,
    val posterWidth: Dp,
    val landWidth: Dp,
    val continueWidth: Dp,
    val top10Width: Dp,
    val top10Height: Dp,
    val top10RankSize: TextUnit,
    val top10MediaWidth: Dp,
    val top10MediaHeight: Dp,
    /** Écart entre rangées (`.rows { gap }`) et entre cartes (`.row { gap }`). */
    val rowsGap: Dp,
    val rowItemGap: Dp,
    val rowTitleGap: Dp = 14.dp,
    val cardRadius: Dp = 14.dp,
    /** Cadre de la une (`--frame`, `--r-frame`) : marge autour de l'image et arrondi. */
    val frameInset: Dp,
    val frameRadius: Dp,
    /** Anneau de focus (`--focus-ring`, `--focus-ring-offset`) et place réservée autour dans ce qui défile (`--ring-room`). */
    val ringWidth: Dp,
    val ringOffset: Dp,
    val ringRoom: Dp,
    /** Agrandissement au focus : affiches (`--grow`), vignettes larges (3 % hors TV), boutons et pastilles. */
    val cardGrow: Float,
    val landGrow: Float,
    val buttonGrow: Float,
    val pillGrow: Float,
    /** TV : écart des voisines visibles de la carte choisie (`--card-shift`). */
    val cardShift: Dp,
    /** Rail latéral (tvRail.css) : fermé, ouvert, hauteur d'une entrée, icône, police. */
    val railWidth: Dp,
    val railOpenWidth: Dp,
    val railItemHeight: Dp,
    val railIconSize: Dp,
    val railFontSize: TextUnit,
    val railPadding: Dp,
    /** Barre d'onglets flottante du téléphone (`.tabbar`), marge du bas comprise. */
    val tabBarHeight: Dp = 84.dp,
) {
    val isTv: Boolean get() = device == LsDevice.Tv
    val isMobile: Boolean get() = layout == LsLayout.Mobile

    /** Le rail est réservé à la TV (télécommande) ; un écran large de bureau a une barre du haut avec ses libellés. */
    val hasRail: Boolean get() = isTv
    val hasTopNav: Boolean get() = !isTv && layout == LsLayout.Wide

    companion object {
        /**
         * @param height hauteur logique de l'écran : le rail TV est dimensionné en vh (`min(52px, 5vh)`), une TV peut
         * n'avoir que 540 px de haut.
         */
        fun of(device: LsDevice, layout: LsLayout, height: Dp = 900.dp): LsMetrics {
            val tv = device == LsDevice.Tv
            val mobile = layout == LsLayout.Mobile
            val tablet = layout == LsLayout.Tablet
            val vh = height.value / 100f
            return LsMetrics(
                device = device,
                layout = layout,
                frameInset = if (mobile) 8.dp else 14.dp,
                frameRadius = if (mobile) 24.dp else 26.dp,
                gutter = if (mobile) 16.dp else if (tablet) 32.dp else 64.dp,
                heroTitleSize = if (mobile) 38.sp else if (tablet) 64.sp else 88.sp,
                heroLogoHeight = if (mobile) 40.dp else if (tablet) 110.dp else 150.dp,
                heroBottomPadding = if (mobile) 20.dp else if (tablet) 56.dp else 48.dp,
                topbarHeight = if (mobile) 60.dp else if (tablet) 68.dp else 76.dp,
                posterWidth = if (mobile) 150.dp else 200.dp,
                landWidth = if (mobile) 240.dp else 320.dp,
                continueWidth = if (mobile) 260.dp else 320.dp,
                top10Width = if (mobile) 200.dp else 250.dp,
                top10Height = if (mobile) 190.dp else 220.dp,
                top10RankSize = if (mobile) 150.sp else 190.sp,
                top10MediaWidth = if (mobile) 118.dp else 146.dp,
                top10MediaHeight = if (mobile) 176.dp else 218.dp,
                rowsGap = if (mobile) 32.dp else 40.dp,
                rowItemGap = 16.dp,
                ringWidth = if (tv) 4.dp else 2.dp,
                ringOffset = if (tv) 4.dp else 3.dp,
                ringRoom = if (tv) 16.dp else 12.dp,
                cardGrow = if (tv) 1.08f else 1.05f,
                landGrow = if (tv) 1.08f else 1.03f,
                buttonGrow = if (tv) 1.05f else 1f,
                pillGrow = if (tv) 1.08f else 1f,
                cardShift = 14.dp,
                railWidth = if (tv) 96.dp else 76.dp,
                railOpenWidth = if (tv) 320.dp else 260.dp,
                railItemHeight = (if (tv) minOf(52f, 5 * vh) else minOf(44f, 5 * vh)).dp,
                railIconSize = if (tv) minOf(26f, 3.6f * vh).dp else 22.dp,
                railFontSize = if (tv) minOf(19f, 3.4f * vh).sp else 15.sp,
                railPadding = if (tv) 22.dp else 12.dp,
            )
        }
    }
}
