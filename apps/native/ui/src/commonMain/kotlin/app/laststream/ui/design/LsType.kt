package app.laststream.ui.design

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.laststream.ui.resources.Res
import app.laststream.ui.resources.jakarta_400
import app.laststream.ui.resources.jakarta_500
import app.laststream.ui.resources.jakarta_600
import app.laststream.ui.resources.jakarta_700
import app.laststream.ui.resources.sora_700
import app.laststream.ui.resources.sora_800
import org.jetbrains.compose.resources.Font

/**
 * Polices de l'app web : Sora pour les titres (`--ff-title`), Plus Jakarta Sans pour le texte (`--ff-body`). Fichiers
 * .ttf convertis des .woff2 auto-hébergés du site (apps/site/public/assets/fonts, sous-ensembles latins, licence OFL).
 * Sora n'existe qu'en 700 et 800 : 600 tombe sur 700, comme le ferait le navigateur.
 */
@Composable
internal fun rememberLsFonts(): Pair<FontFamily, FontFamily> {
    val sora = FontFamily(
        Font(Res.font.sora_700, FontWeight.SemiBold),
        Font(Res.font.sora_700, FontWeight.Bold),
        Font(Res.font.sora_800, FontWeight.ExtraBold),
        Font(Res.font.sora_800, FontWeight.Black),
    )
    val jakarta = FontFamily(
        Font(Res.font.jakarta_400, FontWeight.Normal),
        Font(Res.font.jakarta_500, FontWeight.Medium),
        Font(Res.font.jakarta_600, FontWeight.SemiBold),
        Font(Res.font.jakarta_700, FontWeight.Bold),
        Font(Res.font.jakarta_700, FontWeight.ExtraBold),
        Font(Res.font.jakarta_700, FontWeight.Black),
    )
    return sora to jakarta
}

/** Lignes serrées comme le CSS (pas de marge de police ajoutée en haut et en bas). */
private val Tight = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None)

/**
 * Styles de texte du web, sans couleur (la couleur vient des jetons au point d'usage). Tailles des classes CSS :
 * `rowTitle` = `.row-title`, `cardTitle` = `.card-title`, `eyebrow` = `.eyebrow`…
 */
@Immutable
class LsType(val title: FontFamily, val body: FontFamily, metrics: LsMetrics) {
    private val mobile = metrics.isMobile

    /** Texte courant (`body`). */
    val body15 = TextStyle(fontFamily = body, fontSize = 15.sp, fontWeight = FontWeight.Medium)
    val bodySmall = TextStyle(fontFamily = body, fontSize = 13.sp, fontWeight = FontWeight.Medium, lineHeight = 1.5.em)

    /** Titre texte de la une (`.hero-title`) : Sora 800, interligne 0,95, approche -0,03 em. */
    val heroTitle = TextStyle(
        fontFamily = title, fontWeight = FontWeight.ExtraBold, fontSize = metrics.heroTitleSize,
        lineHeight = if (mobile) 1.em else 0.95.em, letterSpacing = (-0.03).em, lineHeightStyle = Tight,
    )
    val heroDesc = TextStyle(fontFamily = body, fontSize = if (mobile) 13.sp else 17.sp, lineHeight = if (mobile) 1.45.em else 1.55.em, fontWeight = FontWeight.Medium)
    val meta = TextStyle(fontFamily = body, fontSize = if (mobile) 13.sp else 15.sp, fontWeight = FontWeight.Medium)

    /** Titre de page (`.hub-title`). */
    val pageTitle = TextStyle(fontFamily = title, fontWeight = FontWeight.ExtraBold, fontSize = if (mobile) 28.sp else 44.sp, letterSpacing = (-0.02).em, lineHeightStyle = Tight)

    /** Titre de section de fiche (`.f-sec-title`). */
    val sectionTitle = TextStyle(fontFamily = title, fontWeight = FontWeight.Bold, fontSize = 22.sp)
    val rowTitle = TextStyle(fontFamily = title, fontWeight = FontWeight.Bold, fontSize = 20.sp)
    val cardTitle = TextStyle(fontFamily = body, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
    val cardMeta = TextStyle(fontFamily = body, fontSize = 13.sp, fontWeight = FontWeight.Medium)
    val tileOverlay = TextStyle(fontFamily = body, fontWeight = FontWeight.SemiBold, fontSize = 12.sp)

    /** Nom sur une vignette paysage (`.cont-name`, `.t-title`) et repli d'affiche (`.card-fallback`). */
    val tileName = TextStyle(fontFamily = title, fontWeight = FontWeight.ExtraBold, fontSize = 18.sp, lineHeight = 1.1.em, lineHeightStyle = Tight)
    val fallback = TextStyle(fontFamily = title, fontWeight = FontWeight.Bold, fontSize = 16.sp, lineHeight = 1.15.em)
    val contCode = TextStyle(fontFamily = body, fontWeight = FontWeight.Bold, fontSize = 14.sp)
    val contLeft = TextStyle(fontFamily = body, fontWeight = FontWeight.SemiBold, fontSize = 12.sp)

    /** Boutons (`.btn`), pastilles (`.pill`), puces (`.chip`), sur-titre (`.eyebrow`). */
    val button = TextStyle(fontFamily = body, fontWeight = FontWeight.Bold, fontSize = if (mobile) 14.sp else 16.sp)
    val buttonPill = TextStyle(fontFamily = body, fontWeight = FontWeight.Bold, fontSize = 18.sp)
    val pill = TextStyle(fontFamily = body, fontWeight = FontWeight.Bold, fontSize = 15.sp)
    val chip = TextStyle(fontFamily = body, fontWeight = FontWeight.Bold, fontSize = if (mobile) 12.sp else 13.sp)
    val eyebrow = TextStyle(fontFamily = body, fontWeight = FontWeight.Bold, fontSize = if (mobile) 11.sp else 13.sp, letterSpacing = 0.06.em)
    val tab = TextStyle(fontFamily = title, fontWeight = FontWeight.Bold, fontSize = if (metrics.isTv) 22.sp else 17.sp)
    val toast = TextStyle(fontFamily = body, fontWeight = FontWeight.Bold, fontSize = 14.sp)
    val wordmark = TextStyle(fontFamily = title, fontWeight = FontWeight.Bold, fontSize = 20.sp, letterSpacing = (-0.01).em)
    val railLabel = TextStyle(fontFamily = body, fontWeight = FontWeight.SemiBold, fontSize = metrics.railFontSize)
    val tabBar = TextStyle(fontFamily = body, fontWeight = FontWeight.Medium, fontSize = 11.sp)
    val rank = TextStyle(fontFamily = title, fontWeight = FontWeight.ExtraBold, fontSize = metrics.top10RankSize, lineHeight = 0.8.em, lineHeightStyle = Tight)
    val key = TextStyle(fontFamily = title, fontWeight = FontWeight.Bold, fontSize = if (metrics.isTv) 24.sp else 20.sp)
    val dialogTitle = TextStyle(fontFamily = title, fontWeight = FontWeight.ExtraBold, fontSize = 26.sp)
}
