package app.laststream.ui.screens.social

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.SocialStrings
import app.laststream.core.i18n.fill
import app.laststream.core.model.FriendNote
import app.laststream.core.model.FriendWatch
import app.laststream.core.model.SocialProfile
import app.laststream.core.model.dmConv
import app.laststream.core.repo.AppGraph
import app.laststream.ui.design.ContentRow
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsDialog
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsRoundButton
import app.laststream.ui.design.LsText
import app.laststream.ui.design.PosterCard
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.social.party.CreatePartyDialog
import app.laststream.ui.shell.FocusMemory
import app.laststream.ui.shell.LocalPageInsets
import app.laststream.ui.shell.RestoreFocus
import app.laststream.ui.shell.focusKey
import app.laststream.ui.shell.rememberFocusMemory
import kotlinx.coroutines.launch

/** Fiche d'un ami chargée : profil, notes partagées, lectures récentes. */
@Stable
class FriendPage {
    var profile by mutableStateOf<SocialProfile?>(null)
    var notes by mutableStateOf<List<FriendNote>>(emptyList())
    var history by mutableStateOf<List<FriendWatch>>(emptyList())
    var failed by mutableStateOf(false)

    suspend fun load(graph: AppGraph, pid: String) {
        val p = runCatching { graph.social.profileOf(pid) }
        failed = p.isFailure
        profile = p.getOrNull()
        notes = runCatching { graph.social.friendNotes(pid) }.getOrDefault(emptyList()).filter { !it.hidden }
        history = runCatching { graph.social.friendHistory(pid) }.getOrDefault(emptyList())
    }
}

/** Chiffres de la fiche (socialProfileModel.ts) : amis depuis, titres en commun, heures, notes, amis. */
fun profileStats(p: SocialProfile, s: SocialStrings, offsetMin: Int, now: Long): List<String> = listOfNotNull(
    p.friendSince?.let { fill(s.friendsSince, "v" to dayLabel(it, now, offsetMin, s)) },
    p.commonTitles?.takeIf { it > 0 }?.let { fill(s.commonTitles, "n" to it) },
    p.hoursWatched?.takeIf { it > 0 }?.let { fill(s.hoursWatched, "n" to it) },
    p.notes?.takeIf { it > 0 }?.let { fill(s.notesCount, "n" to it) },
    fill(s.friendsCount, "n" to p.friends),
)

/**
 * Fiche d'un ami (socialProfile.ts) : bandeau, avatar, Nom#TAG, statut et présentation, chiffres ; Message, favori,
 * Inviter dans ma watch party, Retirer des amis ; rangées « Ses favoris » et « Récemment », puis « Ses notes ».
 */
@Composable
fun FriendProfileScreen(pid: String) {
    val s = SocialStrings.current
    val graph = LocalAppGraph.current
    val metrics = LocalLsMetrics.current
    val insets = LocalPageInsets.current
    val memory = rememberFocusMemory()
    val page = remember(pid) { FriendPage() }
    LaunchedEffect(pid) { page.load(graph, pid) }
    RestoreFocus(memory, ready = page.profile != null || page.failed) { memory.requester("fp:message") }
    val p = page.profile
    val nav = LocalNavigator.current
    Box(Modifier.fillMaxSize()) {
        LazyColumn(
            Modifier.fillMaxSize(),
            state = rememberLazyListState(),
            contentPadding = PaddingValues(top = insets.top, bottom = insets.bottom + 96.dp),
            verticalArrangement = Arrangement.spacedBy(28.dp),
        ) {
            if (p == null) item(key = "wait") { ProfileWaiting(page.failed) } else profileContent(p, page, memory)
        }
        // Retour comme sur la fiche d'un titre : flèche en haut à gauche (souris, tactile) ; Retour / Échap / télécommande
        // passent par le shell.
        if (!metrics.isTv) {
            LsRoundButton(
                LsIcons.Back, { nav.back() }, app.laststream.core.i18n.Strings.current.back,
                Modifier.padding(start = metrics.gutter, top = insets.top + if (metrics.isMobile) 12.dp else 22.dp).focusKey(memory, "fp:back"),
            )
        }
    }
}

@Composable
private fun ProfileWaiting(failed: Boolean) {
    val s = SocialStrings.current
    val metrics = LocalLsMetrics.current
    SocialNote(if (failed) s.friendsUnavailable else s.loading, Modifier.padding(start = metrics.gutter, end = metrics.gutter, top = metrics.topbarHeight + 40.dp))
}

/** En-tête, rangées et notes de la fiche chargée. */
private fun androidx.compose.foundation.lazy.LazyListScope.profileContent(p: SocialProfile, page: FriendPage, memory: FocusMemory) {
    item(key = "head") { ProfileHead(p, memory) }
    if (p.favorites.isNotEmpty()) item(key = "fav") { TitlesRow(SocialStrings.current.favorites, p.favorites.map { it to null }, memory, "fav") }
    item(key = "recent") {
        val s = SocialStrings.current
        if (page.history.isEmpty()) SectionWithNote(s.recently, s.nothingRecent)
        else TitlesRow(s.recently, page.history.map { it.title to historyLine(it, s) }, memory, "hist")
    }
    item(key = "notes-head") { SectionHead(SocialStrings.current.hisNotes, Modifier.padding(horizontal = LocalLsMetrics.current.gutter)) }
    if (page.notes.isEmpty()) {
        item(key = "notes-empty") { SocialNote(fill(SocialStrings.current.notesEmpty, "v" to p.handle.name), Modifier.padding(horizontal = LocalLsMetrics.current.gutter)) }
    }
    items(page.notes, key = { "note:" + it.id }) { NoteCard(it, Modifier.padding(horizontal = LocalLsMetrics.current.gutter)) }
}

/** « En cours · 34:12 » ou « Terminé ». */
fun historyLine(w: FriendWatch, s: SocialStrings): String =
    if (w.finished) s.finished else fill(s.inProgressAt, "pos" to listOf(episodeCode(w.season, w.episode), clockOf(w.positionSec)).filter { it.isNotEmpty() }.joinToString(" · "))

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ProfileHead(p: SocialProfile, memory: FocusMemory) {
    val s = SocialStrings.current
    val colors = LocalLsColors.current
    val metrics = LocalLsMetrics.current
    val type = LocalLsType.current
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Box(Modifier.fillMaxWidth().height(if (metrics.isMobile) 160.dp else 240.dp).background(Brush.linearGradient(listOf(hexColor(p.avatarColor).copy(alpha = 0.55f), colors.bg)))) {
            p.bannerUrl?.let { LsImage(it, null, Modifier.matchParentSize()) }
            Box(Modifier.matchParentSize().background(Brush.verticalGradient(0.4f to colors.bg.copy(alpha = 0f), 1f to colors.bg)))
        }
        Row(Modifier.padding(horizontal = metrics.gutter), horizontalArrangement = Arrangement.spacedBy(18.dp), verticalAlignment = Alignment.CenterVertically) {
            FriendAvatar(p.handle.name, p.avatarColor, 96.dp, avatar = p.avatar)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                LsText(p.handle.name, style = type.pageTitle, maxLines = 1)
                LsText("#" + p.handle.tag, style = type.meta, color = colors.dim)
                listOfNotNull(p.statusEmoji, p.statusText).joinToString(" ").takeIf { it.isNotBlank() }?.let { LsText(it, style = type.body15, color = colors.soft) }
            }
        }
        Column(Modifier.padding(horizontal = metrics.gutter).widthIn(max = 900.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            p.bio?.takeIf { it.isNotBlank() }?.let { LsText(it, style = type.body15, color = colors.soft) }
            LsText(profileStats(p, s, offsetAt(nowMs()), nowMs()).joinToString(" · "), style = type.bodySmall, color = colors.dim)
            ProfileActions(p, memory)
        }
    }
}

/** Message, favori, inviter dans un salon, retirer (avec confirmation). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ProfileActions(p: SocialProfile, memory: FocusMemory) {
    val s = SocialStrings.current
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val scope = rememberCoroutineScope()
    val snapshot by graph.social.friends.collectAsState()
    val friend = snapshot.circle.firstOrNull { it.pid == p.pid }
    var confirm by remember { mutableStateOf(false) }
    var party by remember { mutableStateOf(false) }
    FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        LsButton(s.message, { nav.go(Route.Conversation(dmConv(p.pid), p.handle.name)) }, Modifier.focusKey(memory, "fp:message"), icon = LsIcons.Forum)
        if (friend != null) {
            LsButton(
                if (friend.favorite) s.unfavorite else s.favorite, { scope.launch { graph.social.setFavorite(p.pid, !friend.favorite) } },
                Modifier.focusKey(memory, "fp:fav"), kind = LsButtonKind.Ghost, icon = LsIcons.Star,
            )
        }
        LsButton(s.inviteToParty, { party = true }, Modifier.focusKey(memory, "fp:party"), kind = LsButtonKind.Ghost, icon = LsIcons.Party)
        if (friend != null) LsButton(s.removeFriend, { confirm = true }, Modifier.focusKey(memory, "fp:remove"), kind = LsButtonKind.Ghost)
    }
    LsDialog(confirm, { confirm = false }, title = fill(s.removeConfirm, "f" to p.handle.name), maxWidth = 460.dp) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.End)) {
            LsButton(s.cancel, { confirm = false }, kind = LsButtonKind.Ghost)
            LsButton(s.removeFriend, { confirm = false; scope.launch { graph.social.removeFriend(p.pid).onSuccess { nav.back() } } })
        }
    }
    CreatePartyDialog(party, onDismiss = { party = false }, onCreated = { id ->
        party = false
        scope.launch { graph.party.inviteFriend(id, p.pid) }
        nav.go(Route.Party(id))
    })
}

/** Rangée d'affiches de la fiche (favoris, lectures récentes). */
@Composable
private fun TitlesRow(title: String, items: List<Pair<app.laststream.core.model.TitleSummary, String?>>, memory: FocusMemory, prefix: String) {
    val nav = LocalNavigator.current
    val metrics = LocalLsMetrics.current
    Column(verticalArrangement = Arrangement.spacedBy(metrics.rowTitleGap)) {
        SectionHead(title, Modifier.padding(horizontal = metrics.gutter))
        ContentRow(items, key = { "${it.first.type}:${it.first.id}" }) { _, (t, sub) ->
            PosterCard(t.title, t.posterUrl, { nav.go(Route.Detail(t.type, t.id)) }, Modifier.focusKey(memory, "$prefix:${t.type}:${t.id}"), subtitle = sub)
        }
    }
}

@Composable
private fun SectionWithNote(title: String, note: String) {
    val metrics = LocalLsMetrics.current
    Column(Modifier.padding(horizontal = metrics.gutter), verticalArrangement = Arrangement.spacedBy(metrics.rowTitleGap)) {
        SectionHead(title)
        SocialNote(note)
    }
}

/** Note partagée d'un ami (friendNotes.ts) : titre et position, texte ou réaction. */
@Composable
private fun NoteCard(n: FriendNote, modifier: Modifier = Modifier) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val shape = RoundedCornerShape(14.dp)
    Column(
        modifier.fillMaxWidth().widthIn(max = 900.dp).clip(shape).background(colors.surface).border(1.dp, colors.line, shape).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        val where = listOfNotNull(n.title?.title, episodeCode(n.season, n.episode).ifEmpty { null }, clockOf(n.positionSec)).joinToString(" · ")
        LsText(where, style = type.cardMeta, color = colors.dim, maxLines = 1)
        LsText(n.body, style = if (n.emoji) type.body15.copy(fontSize = type.sectionTitle.fontSize) else type.body15)
    }
}
