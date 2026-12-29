package app.laststream.ui.screens.social

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.SocialStrings
import app.laststream.core.i18n.fill
import app.laststream.core.model.ActivityEntry
import app.laststream.core.model.EveningResponse
import app.laststream.core.model.Friend
import app.laststream.core.model.PartyVisibility
import app.laststream.ui.design.CardFallbackTitle
import app.laststream.ui.design.ContentRow
import app.laststream.ui.design.FocusableCard
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsScreen
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.shell.FocusMemory
import app.laststream.ui.shell.focusKey
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch

/** Rangée « Tes amis » (ensembleHome.ts `friendsRowHTML`) : une tuile par ami, puis « Ajouter un ami ». */
@Composable
fun FriendsRow(friends: List<Friend>, memory: FocusMemory, onFriend: (Friend) -> Unit, onAdd: () -> Unit, onAll: () -> Unit, modifier: Modifier = Modifier) {
    val s = SocialStrings.current
    val metrics = LocalLsMetrics.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val count = friendsCountLine(friends, s)
    val tiles: List<Friend?> = friends + listOf(null)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(metrics.rowTitleGap)) {
        SectionHead(s.yourFriends, Modifier.padding(horizontal = metrics.gutter)) {
            if (count.isNotEmpty()) LsText(count, style = type.cardMeta.copy(fontSize = 14.sp), color = colors.dim, maxLines = 1)
            app.laststream.ui.design.LsButton(s.allFriends, onAll, kind = app.laststream.ui.design.LsButtonKind.Ghost, size = app.laststream.ui.design.LsButtonSize.Small, modifier = Modifier.focusKey(memory, "friends:all"))
        }
        ContentRow(tiles, key = { it?.pid ?: "add" }) { _, f ->
            if (f == null) AddFriendTile(onAdd, Modifier.focusKey(memory, "friends:add"))
            else FriendTile(f, if (f.isWatching) f.watching?.title?.title.orEmpty() else presenceLabel(f.status, s), { onFriend(f) }, Modifier.focusKey(memory, "friend:${f.pid}"))
        }
    }
}

/** Tuile « Ajouter un ami » (`.ensh-add`) : pointillés, ✚ et libellé. */
@Composable
private fun AddFriendTile(onClick: () -> Unit, modifier: Modifier) {
    val metrics = LocalLsMetrics.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val s = SocialStrings.current
    FocusableCard(onClick, modifier.width(if (metrics.isTv) 156.dp else 140.dp), contentDescription = s.addFriend) {
        Column(
            Modifier.fillMaxWidth().height(if (metrics.isTv) 166.dp else 158.dp).cardMedia(16.dp)
                .dashedBorder(if (active) colors.accent else colors.line2, 16.dp).padding(10.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterVertically),
        ) {
            LsIcon(LsIcons.Plus, tint = colors.soft, size = 24.dp)
            LsText(s.addFriend, style = type.cardTitle.copy(fontSize = 16.sp), color = colors.soft, align = TextAlign.Center)
        }
    }
}

/**
 * Rangée « Salons et soirées » (`sessionsRowHTML`) : cartes 16:9, puis les deux grandes tuiles « Créer un salon » et
 * « Proposer une soirée ».
 */
@Composable
fun SessionsRow(
    items: List<SessionItem>,
    loading: Boolean,
    memory: FocusMemory,
    onItem: (SessionItem) -> Unit,
    onCreate: () -> Unit,
    onPlan: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val s = SocialStrings.current
    val metrics = LocalLsMetrics.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val all: List<SessionItem?> = items + listOf(null, null)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(metrics.rowTitleGap)) {
        SectionHead(s.roomsAndEvenings, Modifier.padding(horizontal = metrics.gutter)) {
            if (loading) LsText(s.loading, style = type.cardMeta.copy(fontSize = 14.sp), color = colors.dim)
        }
        ContentRow(all, key = null) { i, item ->
            when {
                item != null -> SessionCard(item, { onItem(item) }, Modifier.focusKey(memory, item.key))
                i == items.size -> ActionTile(LsIcons.Plus, s.createRoom, s.createRoomHint, onCreate, Modifier.focusKey(memory, "act:create"))
                else -> ActionTile(LsIcons.Calendar, s.proposeEvening, s.proposeEveningHint, onPlan, Modifier.focusKey(memory, "act:plan"), accent = false)
            }
        }
    }
}

/** Largeur d'une carte de salon (`.hsn-card`) : min(360 dp, 78 % de l'écran), 400 dp en TV. */
@Composable
private fun sessionWidth(): androidx.compose.ui.unit.Dp {
    val metrics = LocalLsMetrics.current
    val vw = LocalLsScreen.current?.width ?: 1280.dp
    return if (metrics.isTv) 400.dp else minOf(360.dp, vw * 0.78f)
}

/** Identité affichée dans le cartouche d'une carte de salon. */
private data class SessionWho(val name: String, val color: String, val avatar: String? = null)

/** Ce qu'affiche une carte de salon : image, pastille, titre et sous-titre, action. */
private data class SessionView(val image: String?, val badge: String, val title: String, val sub: String, val action: String?, val who: SessionWho?)

private fun viewOf(item: SessionItem, s: SocialStrings, now: Long): SessionView = when (item) {
    is SessionItem.Room -> roomView(item, s)
    is SessionItem.Watch -> watchView(item, s)
    is SessionItem.Night -> nightView(item, s, now)
}

private fun roomView(item: SessionItem.Room, s: SocialStrings): SessionView {
    val r = item.room
    val badge = if (item.public || r.visibility == PartyVisibility.Public) s.publicRoom else s.watchParty
    val count = "${r.participants} / ${r.maxParticipants}"
    return SessionView(
        r.posterUrl, badge, r.title, fill(s.hostIs, "host" to r.host) + " · " + count,
        if (r.hasRoom) s.joinRoomShort else s.roomFullTag, item.host?.let { SessionWho(it.displayName, it.avatarColor, it.avatar) },
    )
}

private fun watchView(item: SessionItem.Watch, s: SocialStrings): SessionView {
    val f = item.friend
    val t = f.watching?.title
    return SessionView(t?.backdropUrl ?: t?.posterUrl, s.watchingNow, f.displayName, friendLine(f, s), null, SessionWho(f.displayName, f.avatarColor, f.avatar))
}

private fun nightAction(e: app.laststream.core.model.Evening, s: SocialStrings): String = when {
    e.partyId != null -> s.joinRoomShort
    e.myResponse == EveningResponse.Yes || e.isHost -> s.youreGoing
    else -> s.imComing
}

private fun nightView(item: SessionItem.Night, s: SocialStrings, now: Long): SessionView {
    val e = item.evening
    val off = offsetAt(e.startsAt)
    val going = if (e.going > 1) fill(s.confirmedOther, "n" to e.going) else if (e.going == 1) fill(s.confirmedOne, "n" to 1) else ""
    val title = if (e.isHost) s.eveningLabel else fill(s.eveningOf, "host" to e.hostName)
    return SessionView(
        null, dayLabel(e.startsAt, now, off, s) + " · " + timeLabel(e.startsAt, off, s.isEnglish), title,
        listOf(e.title, going).filter { it.isNotEmpty() }.joinToString(" · "), nightAction(e, s), SessionWho(e.hostName, e.hostColor, e.hostAvatar),
    )
}

/** Carte 16:9 d'un salon, d'un ami qui regarde ou d'une soirée (`.hsn-card`) : pastille, avatar, titre, action. */
@Composable
fun SessionCard(item: SessionItem, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val s = SocialStrings.current
    val metrics = LocalLsMetrics.current
    val v = viewOf(item, s, nowMs())
    val live = item is SessionItem.Watch
    val primary = v.action != s.youreGoing && v.action != s.roomFullTag
    FocusableCard(onClick, modifier.width(sessionWidth()), grow = metrics.landGrow, contentDescription = v.title) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            SessionArt(v, live, Modifier.fillMaxWidth().aspectRatio(16f / 9f).cardMedia(metrics.cardRadius))
            v.action?.let { SessionAction(it, primary) }
        }
    }
}

/** Image, voile, pastille et ligne « qui » de la carte. */
@Composable
private fun SessionArt(v: SessionView, live: Boolean, modifier: Modifier) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val badgeBg = if (live) colors.textHi else colors.accent
    val badgeFg = if (live) colors.bg else colors.onAccent
    Box(modifier.background(colors.surface2)) {
        LsImage(v.image, null, Modifier.matchParentSize(), fallback = { CardFallbackTitle(v.title) })
        Box(Modifier.matchParentSize().background(Brush.verticalGradient(0.35f to colors.bg.copy(alpha = 0f), 1f to colors.bg.copy(alpha = 0.92f))))
        LsText(
            v.badge, Modifier.align(Alignment.TopStart).padding(start = 14.dp, top = 12.dp).clip(RoundedCornerShape(999.dp)).background(badgeBg).padding(horizontal = 11.dp, vertical = 5.dp),
            style = type.chip.copy(fontSize = 12.sp), color = badgeFg, uppercase = true, maxLines = 1,
        )
        Row(Modifier.align(Alignment.BottomStart).padding(14.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            v.who?.let { FriendAvatar(it.name, it.color, 36.dp, avatar = it.avatar) }
            Column(Modifier.weight(1f)) {
                LsText(v.title, style = type.cardTitle.copy(fontSize = 16.sp), color = colors.onMedia, maxLines = 1)
                LsText(v.sub, style = type.cardMeta, color = colors.onMedia.copy(alpha = 0.8f), maxLines = 1)
            }
        }
    }
}

/** Action de la carte (`.hsn-btn`) : pleine si on peut agir, discrète sinon (« Tu y vas », « Complet »). */
@Composable
private fun SessionAction(text: String, primary: Boolean) {
    val colors = LocalLsColors.current
    val bg = if (primary) colors.primary else colors.ink.copy(alpha = 0.14f)
    val fg = if (primary) colors.onPrimary else colors.dim
    LsText(
        text, Modifier.clip(RoundedCornerShape(999.dp)).background(bg).padding(horizontal = 18.dp, vertical = 10.dp),
        style = LocalLsType.current.button.copy(fontSize = 14.sp), color = fg, maxLines = 1,
    )
}

/** Rangée « Activité de tes amis » : affiches, l'ami en pastille, ce qu'il a fait en badge. Vide : rien. */
@Composable
fun ActivityRow(items: List<ActivityEntry>, memory: FocusMemory, onOpen: (ActivityEntry) -> Unit, modifier: Modifier = Modifier) {
    if (items.isEmpty()) return
    val s = SocialStrings.current
    val metrics = LocalLsMetrics.current
    val resolvedPosters = rememberResolvedActivityPosters(items)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(metrics.rowTitleGap)) {
        SectionHead(s.friendsActivity, Modifier.padding(horizontal = metrics.gutter))
        ContentRow(items, key = { it.id }) { _, it ->
            val poster = activityPosterUrl(it, resolvedPosters)
            ActivityCard(it, poster, { onOpen(it) }, Modifier.focusKey(memory, "act:${it.id}"))
        }
    }
}

private fun activityPosterKey(entry: ActivityEntry): String = "${entry.title.type}:${entry.title.id}"

private fun activityPosterUrl(entry: ActivityEntry, resolved: Map<String, String>): String? =
    entry.title.posterUrl?.takeIf { it.isNotBlank() } ?: resolved[activityPosterKey(entry)]?.takeIf { it.isNotBlank() }

@Composable
private fun rememberResolvedActivityPosters(items: List<ActivityEntry>): Map<String, String> {
    val catalog = LocalAppGraph.current.catalog
    val resolved = remember { mutableStateMapOf<String, String>() }
    LaunchedEffect(items) {
        val missing = items.filter { entry ->
            entry.title.posterUrl.isNullOrBlank() && entry.title.id.isNotBlank() && activityPosterKey(entry) !in resolved
        }.distinctBy(::activityPosterKey)
        if (missing.isEmpty()) return@LaunchedEffect
        coroutineScope {
            missing.forEach { entry ->
                val key = activityPosterKey(entry)
                launch {
                    resolved[key] = runCatching { catalog.detail(entry.title.type, entry.title.id).summary.posterUrl }.getOrNull().orEmpty()
                }
            }
        }
    }
    return resolved
}

@Composable
private fun ActivityCard(it: ActivityEntry, posterUrl: String?, onClick: () -> Unit, modifier: Modifier) {
    val s = SocialStrings.current
    val colors = LocalLsColors.current
    val metrics = LocalLsMetrics.current
    val type = LocalLsType.current
    val rated = it.kind == app.laststream.core.model.ActivityKind.Rated && it.rating != null
    val badge = if (rated) "★ " + it.rating.toString().replace('.', ',') else activityBadge(it.kind, s)
    val posterShape = RoundedCornerShape(metrics.cardRadius)
    FocusableCard(onClick, modifier.width(if (metrics.isTv) 190.dp else 168.dp), contentDescription = "${it.name} · $badge · ${it.title.title}") {
        Column {
            Box(Modifier.fillMaxWidth().aspectRatio(2f / 3f).clip(posterShape).cardMedia(metrics.cardRadius).background(colors.surface2)) {
                LsImage(posterUrl, it.title.title, Modifier.matchParentSize(), fallback = { CardFallbackTitle(it.title.title) })
                Box(Modifier.matchParentSize().background(Brush.verticalGradient(0.55f to colors.bg.copy(alpha = 0f), 1f to colors.bg.copy(alpha = 0.88f))))
                ActivityFriendPill(it, Modifier.align(Alignment.TopStart).padding(8.dp))
                if (badge.isNotEmpty()) ActivityPosterBadge(badge, rated, Modifier.align(Alignment.BottomEnd).padding(8.dp))
            }
            LsText(it.title.title, Modifier.padding(top = 10.dp), style = type.cardTitle, maxLines = 1)
            LsText(
                listOf(episodeCode(it.season, it.episode), agoLabel(it.at, nowMs(), s)).filter { x -> x.isNotEmpty() }.joinToString(" · "),
                Modifier.padding(top = 2.dp), style = type.cardMeta, color = colors.dim, maxLines = 1,
            )
        }
    }
}

@Composable
private fun ActivityFriendPill(it: ActivityEntry, modifier: Modifier) {
    val colors = LocalLsColors.current
    Row(
        modifier.clip(RoundedCornerShape(999.dp)).background(colors.bg.copy(alpha = 0.84f))
            .border(1.dp, colors.line, RoundedCornerShape(999.dp)).padding(start = 3.dp, end = 10.dp, top = 3.dp, bottom = 3.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        FriendAvatar(it.name, it.avatarColor, 24.dp, avatar = it.avatar)
        LsText(it.name, style = LocalLsType.current.tileOverlay, color = colors.onMedia, maxLines = 1)
    }
}

@Composable
private fun ActivityPosterBadge(badge: String, rated: Boolean, modifier: Modifier) {
    val colors = LocalLsColors.current
    val badgeBg = if (rated) colors.accent else colors.bg.copy(alpha = 0.88f)
    val badgeFg = if (rated) colors.onAccent else colors.onMedia
    val border = if (rated) colors.accent else colors.line
    LsText(
        badge,
        modifier.clip(RoundedCornerShape(6.dp)).background(badgeBg).border(1.dp, border, RoundedCornerShape(6.dp)).padding(horizontal = 8.dp, vertical = 3.dp),
        style = LocalLsType.current.tileOverlay,
        color = badgeFg,
        maxLines = 1,
    )
}
