package app.laststream.ui.design

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.times

/** Entrée du rail : identifiant de page, libellé, icône ; [accent] pour « Ce soir ? », [trailing] (« 3 en ligne »). */
@Immutable
data class RailEntry(
    val id: String,
    val label: String,
    val icon: ImageVector,
    val accent: Boolean = false,
    val trailing: String? = null,
    /** Point vert sur l'icône (amis en ligne). */
    val dot: Boolean = false,
)

/** Entrées du rail du web, dans l'ordre (ui/tvRail.ts `railEntries`). Réglages va en bas, avec le profil. */
object RailEntries {
    fun main(streaming: Boolean = true, social: Boolean = true, downloads: Boolean = true, online: Int = 0): List<RailEntry> = buildList {
        add(RailEntry("search", "Rechercher", LsIcons.Search))
        add(RailEntry("home", "Accueil", LsIcons.Home))
        add(RailEntry("tonight", "Ce soir ?", LsIcons.Dice, accent = true))
        add(RailEntry("series", "Séries", LsIcons.Layers))
        add(RailEntry("films", "Films", LsIcons.Film))
        add(RailEntry("scenes", "Scènes cultes", LsIcons.Star))
        add(RailEntry("tv", "TV", LsIcons.Tv))
        if (streaming) add(RailEntry("streaming", "Streaming", LsIcons.Party))
        add(RailEntry("documentaires", "Documentaires", LsIcons.Compass))
        if (social) {
            add(RailEntry("ensemble", "Ensemble", LsIcons.Users, trailing = if (online > 0) "$online en ligne" else null, dot = online > 0))
            add(RailEntry("friends", "Amis", LsIcons.Forum))
        }
        add(RailEntry("library", "Ma liste", LsIcons.List))
        if (downloads) add(RailEntry("downloads", "Téléchargements", LsIcons.Download))
    }

    val footer: List<RailEntry> = listOf(RailEntry("settings", "Réglages", LsIcons.Gear))
}

/**
 * Page + rail : la page laisse la place du rail fermé (`padding-inline-start: --tv-rail-w`), le rail s'ouvre par-dessus.
 * Le rail n'existe qu'en TV et sur écran large ([LsMetrics.hasRail]) ; sinon seule la page est affichée (barre d'onglets).
 */
@Composable
fun RailScaffold(rail: @Composable () -> Unit, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val metrics = LocalLsMetrics.current
    Box(modifier.fillMaxSize()) {
        if (metrics.hasRail) {
            Box(Modifier.fillMaxSize().padding(start = metrics.railWidth)) { content() }
            rail()
        } else content()
    }
}

/**
 * Rail latéral (tvRail.css, maquette « A · Rail latéral ») : colonne d'icônes à gauche qui s'élargit avec les libellés
 * quand elle a le focus (télécommande) ou la souris (bureau). Panneau et voile composés au GPU (translation + opacité,
 * 220 ms), libellés en fondu (180 ms). Page courante : icône pleine et point accent ; entrée choisie : pastille blanche.
 * Retour referme le rail et rend la main à la page.
 */
@Composable
fun Rail(
    entries: List<RailEntry>,
    current: String?,
    onSelect: (String) -> Unit,
    profileName: String,
    profileColor: Color,
    onProfile: () -> Unit,
    modifier: Modifier = Modifier,
    footer: List<RailEntry> = RailEntries.footer,
    profileSub: String = "Profil et compte",
    profileAvatarUrl: String? = null,
    forceOpen: Boolean = false,
    /** Retour dans le rail : par défaut il se referme et rend la main à la page ; la coque peut le remplacer (quitter l'app). */
    onBack: (() -> Unit)? = null,
    /** Posé sur l'entrée de la page courante : la coque y ramène le focus (Retour depuis la page). */
    currentFocus: androidx.compose.ui.focus.FocusRequester? = null,
    /** Entrées du sous-menu profil ouvert en place (`tvRailProfile.ts`). */
    profileActions: List<RailEntry> = emptyList(),
    profileBackLabel: String = "Retour au menu",
) {
    val metrics = LocalLsMetrics.current
    val colors = LocalLsColors.current
    val perf = LocalLsPerf.current
    val screen = LocalLsScreen.current
    val input = LocalInputMode.current
    val focusManager = LocalFocusManager.current
    var focusInside by remember { mutableStateOf(false) }
    var profileOpen by remember { mutableStateOf(false) }
    val hoverSource = remember { MutableInteractionSource() }
    val hovered by hoverSource.collectHovered()
    val open = forceOpen || (focusInside && input.isRemote) || (hovered && input.isPointer)
    LaunchedEffect(open) { if (!open && profileOpen) profileOpen = false }
    val showingProfile = profileOpen && profileActions.isNotEmpty()
    val firstProfileFocus = remember { FocusRequester() }
    val k by animateFloatAsState(if (open) 1f else 0f, LsMotion.tween(LsDurations.RAIL, LsEasing.Out, reduced = perf.reducedMotion), label = "railOpen")
    val veil by animateFloatAsState(if (open) 1f else 0f, LsMotion.tween(LsDurations.RAIL, LsEasing.Ease, reduced = perf.reducedMotion), label = "railVeil")
    val labels by animateFloatAsState(if (open) 1f else 0f, LsMotion.tween(LsDurations.RAIL_LABEL, LsEasing.Ease, reduced = perf.reducedMotion), label = "railLabels")
    val vh = (screen?.height ?: 900.dp) / 100f
    val closedShift = metrics.railWidth - metrics.railOpenWidth
    val itemWidth = if (open) metrics.railOpenWidth - metrics.railPadding * 2 else 52.dp
    val gap = maxOf(6.dp, 0.6f * vh)
    val line = colors.line

    Box(modifier.fillMaxSize()) {
        if (veil > 0f) Box(Modifier.fillMaxSize().graphicsLayer { alpha = veil }.background(colors.shade.copy(alpha = 0.55f)))
        RailDrawerBackdrop(closedShift, k, line)
        Column(
            Modifier.width(if (open) metrics.railOpenWidth else metrics.railWidth).fillMaxHeight()
                .hoverable(hoverSource).onFocusChanged { focusInside = it.hasFocus }
                .onBackKey(enabled = focusInside) {
                    if (showingProfile) profileOpen = false else onBack?.invoke() ?: focusManager.moveFocus(FocusDirection.Right)
                }
                .padding(horizontal = metrics.railPadding, vertical = 3 * vh),
            verticalArrangement = Arrangement.spacedBy(1 * vh),
        ) {
            RailBrandHeader(labels, vh)
            Spacer(Modifier.height(1 * vh))
            if (showingProfile) {
                RailProfileSubmenu(
                    name = profileName, backLabel = profileBackLabel, actions = profileActions,
                    open = open, labels = labels, width = itemWidth, backHeight = minOf(60.dp, 7 * vh),
                    gap = gap, line = line, firstFocus = firstProfileFocus,
                    onBack = { profileOpen = false }, onPick = { id -> profileOpen = false; onSelect(id) },
                )
            } else {
                RailDefaultMenu(
                    entries = entries, footer = footer, current = current, open = open, labels = labels,
                    width = itemWidth, currentFocus = currentFocus, profileName = profileName,
                    profileSub = profileSub, profileColor = profileColor, profileAvatarUrl = profileAvatarUrl,
                    vh = vh, gap = gap, line = line, onSelect = onSelect,
                    onProfileClick = { if (profileActions.isNotEmpty()) profileOpen = true else onProfile() },
                )
            }
        }
    }
}

@Composable
private fun RailDrawerBackdrop(closedShift: Dp, k: Float, line: Color) {
    val metrics = LocalLsMetrics.current
    val colors = LocalLsColors.current
    Box(
        Modifier.width(metrics.railOpenWidth).fillMaxHeight()
            .graphicsLayer { translationX = closedShift.toPx() * (1f - k) }
            .background(colors.bg.copy(alpha = 0.94f))
            .drawBehind { drawRect(line, Offset(size.width - 1.dp.toPx(), 0f), androidx.compose.ui.geometry.Size(1.dp.toPx(), size.height)) },
    )
}

@Composable
private fun RailBrandHeader(labels: Float, vh: Dp) {
    Row(
        Modifier.height(6 * vh).padding(start = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        LogoMark(size = minOf(44.dp, 6 * vh))
        Wordmark(Modifier.graphicsLayer { alpha = labels }, style = LocalLsType.current.wordmark.copy(fontSize = LocalLsType.current.rowTitle.fontSize * 1.1f, fontWeight = FontWeight.ExtraBold))
    }
}

@Composable
private fun RailDefaultMenu(
    entries: List<RailEntry>,
    footer: List<RailEntry>,
    current: String?,
    open: Boolean,
    labels: Float,
    width: Dp,
    currentFocus: FocusRequester?,
    profileName: String,
    profileSub: String,
    profileColor: Color,
    profileAvatarUrl: String?,
    vh: Dp,
    gap: Dp,
    line: Color,
    onSelect: (String) -> Unit,
    onProfileClick: () -> Unit,
) {
    Column(Modifier.fillMaxSize()) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(gap)) {
            entries.forEach { e -> RailItem(e, e.id == current, open, labels, width, if (e.id == current) currentFocus else null) { onSelect(e.id) } }
        }
        Column(
            Modifier.drawBehind { drawRect(line, Offset.Zero, androidx.compose.ui.geometry.Size(size.width, 1.dp.toPx())) }.padding(top = 1 * vh),
            verticalArrangement = Arrangement.spacedBy(gap),
        ) {
            footer.forEach { e -> RailItem(e, e.id == current, open, labels, width, if (e.id == current) currentFocus else null) { onSelect(e.id) } }
            RailProfile(profileName, profileSub, profileColor, profileAvatarUrl, current == "profile", labels, width, minOf(60.dp, 7 * vh), onProfileClick)
        }
    }
}

@Composable
private fun RailProfileSubmenu(
    name: String,
    backLabel: String,
    actions: List<RailEntry>,
    open: Boolean,
    labels: Float,
    width: Dp,
    backHeight: Dp,
    gap: Dp,
    line: Color,
    firstFocus: FocusRequester,
    onBack: () -> Unit,
    onPick: (String) -> Unit,
) {
    val input = LocalInputMode.current
    LaunchedEffect(Unit) { if (!input.isPointer) runCatching { firstFocus.requestFocus() } }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(gap)) {
        RailProfileBack(name, backLabel, width, backHeight, labels, onBack)
        Column(
            Modifier.drawBehind { drawRect(line, Offset.Zero, androidx.compose.ui.geometry.Size(size.width, 1.dp.toPx())) }
                .padding(top = gap)
                .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(gap),
        ) {
            actions.forEachIndexed { idx, e ->
                RailItem(e, current = false, open = open, labels = labels, width = width, focusRequester = if (idx == 0) firstFocus else null) { onPick(e.id) }
            }
        }
    }
}

@Composable
private fun RailProfileBack(name: String, backLabel: String, width: Dp, height: Dp, labels: Float, onBack: () -> Unit) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val i = rememberLsInteraction()
    val (bg, fg) = railItemColors(i, current = false, accent = false)
    val focused = i.state.focused && !LocalInputMode.current.isPointer
    Row(
        Modifier.width(width).height(height).clip(RoundedCornerShape(14.dp)).background(bg).lsClickable(i, onBack, label = backLabel),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Box(Modifier.width(52.dp).fillMaxHeight(), contentAlignment = Alignment.Center) {
            LsIcon(LsIcons.Back, tint = fg, size = LocalLsMetrics.current.railIconSize, contentDescription = backLabel)
        }
        Column(Modifier.graphicsLayer { alpha = labels }, verticalArrangement = Arrangement.spacedBy(2.dp)) {
            LsText(name, style = type.railLabel, color = if (focused) colors.bg else colors.text, maxLines = 1)
            LsText(backLabel, style = type.railLabel.copy(fontSize = type.railLabel.fontSize * (14f / 19f), fontWeight = FontWeight.Medium), color = if (focused) colors.bg else colors.dim, maxLines = 1)
        }
    }
}

/** Couleurs d'une entrée du rail selon son état (pastille blanche au focus, survol souris, page courante, accent). */
@Composable
private fun railItemColors(i: LsInteraction, current: Boolean, accent: Boolean): Pair<Color, Color> {
    val colors = LocalLsColors.current
    val perf = LocalLsPerf.current
    val focused = i.state.focused && !LocalInputMode.current.isPointer
    val bg = when {
        focused -> colors.textHi
        i.state.hoverVisible -> colors.surface2
        else -> Color.Transparent
    }
    val fg = when {
        focused -> colors.bg
        i.state.hoverVisible || current -> colors.textHi
        accent -> colors.accentHover
        else -> colors.text.copy(alpha = 0.62f)
    }
    val spec = LsMotion.tween<Color>(LsDurations.FAST, LsEasing.Standard, reduced = perf.reducedMotion)
    val b by animateColorAsState(bg, spec, label = "railBg")
    val f by animateColorAsState(fg, spec, label = "railFg")
    return b to f
}

@Composable
private fun RailItem(e: RailEntry, current: Boolean, open: Boolean, labels: Float, width: Dp, focusRequester: androidx.compose.ui.focus.FocusRequester?, onClick: () -> Unit) {
    val metrics = LocalLsMetrics.current
    val colors = LocalLsColors.current
    val perf = LocalLsPerf.current
    val type = LocalLsType.current
    val i = rememberLsInteraction()
    val (bg, fg) = railItemColors(i, current, e.accent)
    val focused = i.state.focused && !LocalInputMode.current.isPointer
    val shape = RoundedCornerShape(14.dp)
    val elevation = if (focused && open && !perf.lite) 12.dp else 0.dp
    Row(
        Modifier
            .width(width)
            .height(metrics.railItemHeight)
            .shadow(elevation, shape, ambientColor = colors.shade, spotColor = colors.shade)
            .clip(shape)
            .background(bg)
            .lsClickable(i, onClick, label = e.label, focusRequester = focusRequester),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Box(Modifier.width(52.dp).fillMaxHeight(), contentAlignment = Alignment.Center) {
            LsIcon(e.icon, tint = fg, size = metrics.railIconSize, contentDescription = e.label)
            if (current) {
                val accent = colors.accent
                Box(Modifier.align(Alignment.BottomCenter).padding(bottom = metrics.railItemHeight * 0.08f).size(5.dp).clip(CircleShape).background(accent))
            }
            if (e.dot) {
                Box(Modifier.align(Alignment.TopEnd).offset(x = (-12).dp, y = metrics.railItemHeight * 0.22f).size(10.dp).clip(CircleShape).background(colors.bg).padding(2.dp).clip(CircleShape).background(colors.success))
            }
        }
        LsText(
            e.label,
            Modifier.weight(1f, fill = e.trailing != null).graphicsLayer { alpha = labels },
            style = type.railLabel.copy(fontWeight = if (current) FontWeight.Bold else FontWeight.SemiBold),
            color = fg,
            maxLines = 1,
        )
        if (e.trailing != null) {
            LsText(
                e.trailing,
                Modifier.padding(end = 14.dp).graphicsLayer { alpha = labels },
                style = type.railLabel.copy(fontSize = type.railLabel.fontSize * (14f / 19f), fontWeight = FontWeight.Bold),
                color = if (focused) colors.bg else colors.success,
                maxLines = 1,
            )
        }
    }
}

@Composable
private fun RailProfile(name: String, sub: String, color: Color, avatarUrl: String?, current: Boolean, labels: Float, width: Dp, height: Dp, onClick: () -> Unit) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val i = rememberLsInteraction()
    val bg = railItemColors(i, current, false).first
    val focused = i.state.focused && !LocalInputMode.current.isPointer
    Row(
        Modifier.width(width).height(height).clip(RoundedCornerShape(14.dp)).background(bg).lsClickable(i, onClick, label = "Profil $name, menu"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Box(Modifier.width(52.dp).fillMaxHeight(), contentAlignment = Alignment.Center) {
            LsAvatar(name, color, size = minOf(42.dp, height * 0.8f), round = true, avatarUrl = avatarUrl)
        }
        Column(Modifier.graphicsLayer { alpha = labels }, verticalArrangement = Arrangement.spacedBy(2.dp)) {
            LsText(name, style = type.railLabel, color = if (focused) colors.bg else colors.text, maxLines = 1)
            LsText(sub, style = type.railLabel.copy(fontSize = type.railLabel.fontSize * (14f / 19f), fontWeight = FontWeight.Medium), color = if (focused) colors.bg else colors.dim, maxLines = 1)
        }
    }
}
