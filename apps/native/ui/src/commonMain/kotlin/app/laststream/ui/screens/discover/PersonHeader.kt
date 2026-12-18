package app.laststream.ui.screens.discover

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.ExploreText
import app.laststream.core.i18n.InsightsText
import app.laststream.core.model.PersonExternalIds
import app.laststream.core.model.PersonPage
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsPerf
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsText
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.mediaPlaceholder
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.browse.formatScore

private val ImdbGold = Color(0xFFF5C518)
private const val BIO_CLAMP_CHARS = 280
private const val ROLE_MIN_WRITING = 2
private const val ROLE_MIN_PRODUCTION = 2

/** Rôles d'une personnalité (web : `personRoles` dans `person.ts`), ex. « Acteur · Producteur ». */
fun personRoles(p: PersonPage, text: ExploreText): String {
    val out = ArrayList<String>(4)
    fun add(label: String) {
        if (label.isNotBlank() && label !in out) out.add(label)
    }
    if (!p.department.isNullOrBlank()) add(text.role(p.department, p.gender))
    val credits = p.filmography
    if (credits.count { "Réalisateur" in it.roles } >= 1) add(text.role("Directing", p.gender))
    if (credits.count { "Scénario" in it.roles } >= ROLE_MIN_WRITING) add(text.role("Writing", p.gender))
    if (credits.count { "Production" in it.roles } >= ROLE_MIN_PRODUCTION) add(text.role("Production", p.gender))
    if (out.isEmpty()) add(text.role(p.department, p.gender))
    return out.joinToString(" · ")
}

/** En-tête complet de la fiche personne (`.pp-head`) : fond flouté, voile, portrait, infos, réseaux, bio et carte IA. */
@Composable
internal fun PersonHeroHeader(p: PersonPage, whyText: String?, onFailed: (String) -> Unit) {
    val metrics = LocalLsMetrics.current
    Box(Modifier.fillMaxWidth().clipToBounds()) {
        PersonBackdrop(p.backdropUrl, Modifier.matchParentSize())
        val padTop = if (metrics.isMobile) 84.dp else 110.dp
        val padBottom = if (metrics.isMobile) 24.dp else 36.dp
        if (metrics.isMobile) {
            Column(
                Modifier.fillMaxWidth().padding(start = metrics.gutter, end = metrics.gutter, top = padTop, bottom = padBottom),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(18.dp),
            ) {
                PersonPortrait(p, mobile = true)
                PersonInfoColumn(p, whyText, onFailed, Modifier.fillMaxWidth())
            }
        } else {
            Row(
                Modifier.fillMaxWidth().padding(start = metrics.gutter, end = metrics.gutter, top = padTop, bottom = padBottom),
                horizontalArrangement = Arrangement.spacedBy(32.dp),
                verticalAlignment = Alignment.Bottom,
            ) {
                PersonPortrait(p, mobile = false)
                PersonInfoColumn(p, whyText, onFailed, Modifier.weight(1f).widthIn(max = 820.dp))
            }
        }
    }
}

@Composable
private fun PersonBackdrop(backdropUrl: String?, modifier: Modifier) {
    val colors = LocalLsColors.current
    val lite = LocalLsPerf.current.lite
    Box(modifier.mediaPlaceholder()) {
        if (!backdropUrl.isNullOrBlank()) {
            val imgMod = if (lite) {
                Modifier.matchParentSize().alpha(0.45f)
            } else {
                Modifier.matchParentSize().scale(1.1f).blur(26.dp)
            }
            LsImage(backdropUrl, null, imgMod)
        }
        Box(
            Modifier.matchParentSize().background(
                Brush.verticalGradient(
                    0f to colors.bg.copy(alpha = 0.82f),
                    0.55f to colors.bg.copy(alpha = 0.70f),
                    1f to colors.bg,
                ),
            ),
        )
        Box(
            Modifier.matchParentSize().background(
                Brush.horizontalGradient(
                    0f to colors.bg.copy(alpha = 0.70f),
                    1f to colors.bg.copy(alpha = 0.20f),
                ),
            ),
        )
    }
}

@Composable
private fun PersonPortrait(p: PersonPage, mobile: Boolean) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val radius = if (mobile) 16.dp else 20.dp
    val width = if (mobile) 150.dp else 196.dp
    LsImage(
        p.photoUrl,
        p.name,
        Modifier.width(width).aspectRatio(2f / 3f).clip(RoundedCornerShape(radius)),
        fallback = {
            LsText(
                p.name.take(1).ifEmpty { "?" },
                Modifier.align(Alignment.Center),
                style = type.heroTitle.copy(fontSize = if (mobile) 52.sp else 72.sp),
                color = colors.muted,
            )
        },
    )
}

@Composable
private fun PersonInfoColumn(p: PersonPage, whyText: String?, onFailed: (String) -> Unit, modifier: Modifier) {
    val text = ExploreText.current
    val insights = InsightsText.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val metrics = LocalLsMetrics.current
    val roles = remember(p, text.en) { personRoles(p, text) }
    val life = listOfNotNull(lifeLine(p, localToday(), text, insights), p.birthPlace).joinToString(" · ")
    Column(modifier, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        LsText(
            p.name,
            style = type.heroTitle.copy(fontSize = if (metrics.isMobile) 34.sp else 48.sp, lineHeight = 1.02.em),
            maxLines = 2,
        )
        if (roles.isNotBlank()) {
            LsText(roles, style = type.body15.copy(fontSize = 16.sp, fontWeight = FontWeight.Bold), color = colors.accent, maxLines = 2)
        }
        if (life.isNotEmpty()) LsText(life, style = type.meta, color = colors.muted)
        Row(
            Modifier.padding(top = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            PersonFollowButton(p.id, p.name, LocalAppGraph.current.follows, onFailed)
            if (!metrics.isTv) PersonSocialLinks(p.externalIds)
        }
        p.biography?.trim()?.takeIf { it.isNotEmpty() }?.let { PersonBiography(p.id, it, text) }
        whyText?.trim()?.takeIf { it.isNotEmpty() }?.let { PersonWhyCard(it, text) }
    }
}

private fun String?.cleanId(): String? = this?.trim()?.takeIf { it.isNotEmpty() }

private fun socialLabel(name: String, en: Boolean): String = if (en) name else "$name (nouvel onglet)"

@Composable
private fun PersonSocialLinks(ids: PersonExternalIds) {
    val imdb = ids.imdbId.cleanId()
    val insta = ids.instagramId.cleanId()
    val twitter = ids.twitterId.cleanId()
    if (listOfNotNull(imdb, insta, twitter).isEmpty()) return
    val uriHandler = LocalUriHandler.current
    val open: (String) -> Unit = { url -> runCatching { uriHandler.openUri(url) } }
    val en = ExploreText.current.en
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
        imdb?.let { ImdbSocialLink(it, en, open) }
        insta?.let { IconSocialLink(InstagramIcon, 20.dp, socialLabel("Instagram", en)) { open("https://www.instagram.com/$it") } }
        twitter?.let { IconSocialLink(XIcon, 18.dp, socialLabel("X", en)) { open("https://x.com/$it") } }
    }
}

@Composable
private fun ImdbSocialLink(imdb: String, en: Boolean, onOpen: (String) -> Unit) {
    SocialLinkBox(socialLabel("IMDb", en), { onOpen("https://www.imdb.com/name/$imdb") }) {
        Box(Modifier.clip(RoundedCornerShape(5.dp)).background(ImdbGold).padding(horizontal = 7.dp, vertical = 2.dp)) {
            LsText("IMDb", style = LocalLsType.current.chip.copy(fontSize = 12.sp, fontWeight = FontWeight.ExtraBold), color = LocalLsColors.current.shade, maxLines = 1)
        }
    }
}

@Composable
private fun IconSocialLink(icon: ImageVector, size: androidx.compose.ui.unit.Dp, label: String, onClick: () -> Unit) {
    SocialLinkBox(label, onClick) { LsIcon(icon, tint = LocalLsColors.current.text, size = size) }
}

@Composable
private fun SocialLinkBox(label: String, onClick: () -> Unit, content: @Composable () -> Unit) {
    val colors = LocalLsColors.current
    val interaction = rememberLsInteraction()
    val shape = RoundedCornerShape(10.dp)
    val bg = colors.surface.copy(alpha = if (interaction.state.hoverVisible) 0.9f else 0.7f)
    Box(
        Modifier
            .height(36.dp)
            .defaultMinSize(minWidth = 36.dp)
            .clip(shape)
            .background(bg)
            .border(1.dp, colors.ink.copy(alpha = if (interaction.state.hoverVisible) 0.30f else 0.16f), shape)
            .lsClickable(interaction, onClick, label = label)
            .padding(horizontal = 8.dp),
        contentAlignment = Alignment.Center,
    ) {
        content()
    }
}

@Composable
private fun PersonBiography(id: String, bio: String, text: ExploreText) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    var expanded by remember(id) { mutableStateOf(false) }
    val overflows = remember(id, bio) { bio.length > BIO_CLAMP_CHARS || bio.count { it == '\n' } >= 4 }
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        LsText(bio, style = type.body15.copy(fontSize = 15.sp, lineHeight = 1.6.em), color = colors.soft, maxLines = if (expanded) Int.MAX_VALUE else 4)
        if (overflows) BiographyToggleLink(expanded, text) { expanded = !expanded }
    }
}

@Composable
private fun BiographyToggleLink(expanded: Boolean, text: ExploreText, onToggle: () -> Unit) {
    val interaction = rememberLsInteraction()
    val label = when {
        !expanded -> text.readMore
        text.en -> "Show less"
        else -> "Réduire"
    }
    val deco = if (interaction.state.hoverVisible) TextDecoration.Underline else TextDecoration.None
    LsText(
        label,
        Modifier.lsClickable(interaction, onToggle, label = label).padding(vertical = 2.dp),
        style = LocalLsType.current.body15.copy(fontSize = 14.sp, fontWeight = FontWeight.Bold, textDecoration = deco),
        color = LocalLsColors.current.accent,
        maxLines = 1,
    )
}

@Composable
private fun PersonWhyCard(why: String, text: ExploreText) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val shape = RoundedCornerShape(14.dp)
    Column(
        Modifier
            .fillMaxWidth()
            .widthIn(max = 640.dp)
            .clip(shape)
            .background(colors.surface.copy(alpha = 0.55f))
            .border(1.dp, colors.ink.copy(alpha = 0.12f), shape)
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            LsText(
                text.inShort,
                style = type.eyebrow.copy(fontSize = 12.sp, letterSpacing = 0.06.em),
                color = colors.dim,
                uppercase = true,
            )
            Box(Modifier.clip(RoundedCornerShape(5.dp)).background(colors.line2).padding(horizontal = 6.dp, vertical = 2.dp)) {
                LsText(
                    if (text.en) "AI" else "IA",
                    style = type.chip.copy(fontSize = 10.sp, letterSpacing = 0.08.em),
                    color = colors.dim,
                    maxLines = 1,
                )
            }
        }
        LsText(why, style = type.bodySmall.copy(fontSize = 14.sp, lineHeight = 1.5.em), color = colors.muted, maxLines = 4)
    }
}

private fun personStatsItems(p: PersonPage, text: ExploreText): List<Pair<String, String>> = buildList {
    val moviesLabel = when {
        text.en && p.movies > 1 -> "movies"
        text.en -> "movie"
        p.movies > 1 -> "films"
        else -> "film"
    }
    val seriesLabel = when {
        text.en -> "series"
        p.series > 1 -> "séries"
        else -> "série"
    }
    add(p.movies.toString() to moviesLabel)
    add(p.series.toString() to seriesLabel)
    if (p.firstYear != null && p.lastYear != null) add("${p.firstYear} – ${p.lastYear}" to text.yearsActive)
    p.averageRating?.takeIf { it > 0.0 }?.let { add("★ ${formatScore(it)}" to text.avgRating) }
}

/** Bande de statistiques (`.pp-stats`) : films, séries, années d'activité, note moyenne des plus connus. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun PersonStatsRow(p: PersonPage) {
    val metrics = LocalLsMetrics.current
    val stats = personStatsItems(p, ExploreText.current)
    Column(Modifier.fillMaxWidth()) {
        FlowRow(
            Modifier.fillMaxWidth().padding(horizontal = metrics.gutter, vertical = 20.dp),
            horizontalArrangement = Arrangement.spacedBy(if (metrics.isMobile) 26.dp else 40.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            for ((value, label) in stats) PersonStatCell(value, label)
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(LocalLsColors.current.line))
    }
}

@Composable
private fun PersonStatCell(value: String, label: String) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        LsText(value, style = type.pageTitle.copy(fontSize = 26.sp, fontWeight = FontWeight.ExtraBold), color = colors.text, maxLines = 1)
        LsText(label, style = type.eyebrow.copy(fontSize = 12.sp, letterSpacing = 0.06.em), color = colors.dim, uppercase = true, maxLines = 1)
    }
}

private val InstagramIcon: ImageVector by lazy {
    ImageVector.Builder("ls.instagram", 24.dp, 24.dp, 24f, 24f).apply {
        addPath(
            addPathNodes("M8.5 3.5h7a5 5 0 0 1 5 5v7a5 5 0 0 1 -5 5h-7a5 5 0 0 1 -5 -5v-7a5 5 0 0 1 5 -5z"),
            stroke = SolidColor(Color.Black),
            strokeLineWidth = 2f,
            strokeLineCap = StrokeCap.Round,
            strokeLineJoin = StrokeJoin.Round,
        )
        addPath(
            addPathNodes("M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0 -8z"),
            stroke = SolidColor(Color.Black),
            strokeLineWidth = 2f,
        )
        addPath(
            addPathNodes("M17.2 5.8a1 1 0 1 0 0 2a1 1 0 1 0 0 -2z"),
            fill = SolidColor(Color.Black),
        )
    }.build()
}

private val XIcon: ImageVector by lazy {
    ImageVector.Builder("ls.x", 24.dp, 24.dp, 24f, 24f).apply {
        addPath(
            addPathNodes("M17.8 3h3l-6.6 7.6L22 21h-6.1l-4.8-6.3L5.6 21h-3l7-8.1L2 3h6.2l4.3 5.7zm-1.1 16.2h1.7L7.4 4.7H5.6z"),
            fill = SolidColor(Color.Black),
        )
    }.build()
}
