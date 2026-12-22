package app.laststream.ui.screens.detail

import app.laststream.ui.design.navLeaf
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.api.API_BASE
import app.laststream.core.i18n.Strings
import app.laststream.core.model.Friend
import app.laststream.core.model.MediaType
import app.laststream.core.model.PresenceStatus
import app.laststream.core.model.TitleSummary
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsDialog
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsText

/** Logique pure du partage de fiche (ui/shareDialog.ts). */
object DetailShareModel {
    /** Adresse de la fiche sur l'app web (`#/movie/550`, `#/tv/1399`), ouverte sur le serveur de l'app. */
    fun shareUrl(shareBase: String, type: MediaType, id: String): String {
        val base = shareBase.trimEnd('/').ifEmpty { API_BASE }
        val kind = if (type == MediaType.Series) "tv" else "movie"
        return "$base/#/$kind/$id"
    }

    /** Message envoyé à un ami : note optionnelle + titre + lien. */
    fun shareMessage(title: TitleSummary, url: String, note: String, french: Boolean): String {
        val kind = if (title.type == MediaType.Series) {
            if (french) "Série" else "Series"
        } else {
            if (french) "Film" else "Movie"
        }
        val head = listOfNotNull(title.title, title.year?.toString(), kind).joinToString(" · ")
        val cleanNote = note.trim()
        return if (cleanNote.isNotEmpty()) "$cleanNote\n$head\n$url" else "$head\n$url"
    }

    /** Filtre les amis non en sourdine selon la recherche. */
    fun filterFriends(friends: List<Friend>, query: String): List<Friend> {
        val q = query.trim().lowercase()
        val active = friends.filterNot { it.muted }
        if (q.isEmpty()) return active
        return active.filter {
            it.displayName.lowercase().contains(q) || it.handle.full.lowercase().contains(q)
        }
    }
}

/** Raison de mise en avant d'un ami dans « Regarder avec… » (ui/watchWith.ts). */
enum class WatchWithReason { WatchingSame, Online, Favorite, Offline }

data class WatchWithRow(val friend: Friend, val reason: WatchWithReason)

/** Classement et libellés pour « Regarder avec… » (Watch Party ou soirée planifiée). */
object DetailWatchWithModel {
    val EVENING_OFFSETS_HOURS: List<Int> = listOf(2, 24, 48)

    fun rankFriends(friends: List<Friend>, type: MediaType, id: String): List<WatchWithRow> =
        friends
            .filterNot { it.muted }
            .map { f ->
                val reason = when {
                    f.isWatching && f.watching?.title?.type == type && f.watching?.title?.id == id -> WatchWithReason.WatchingSame
                    f.status != PresenceStatus.Offline -> WatchWithReason.Online
                    f.favorite -> WatchWithReason.Favorite
                    else -> WatchWithReason.Offline
                }
                WatchWithRow(f, reason)
            }
            .sortedWith(compareBy<WatchWithRow>({ it.reason.ordinal }, { !it.friend.favorite }, { it.friend.displayName.lowercase() }))

    fun reasonLabel(reason: WatchWithReason, french: Boolean): String = when (reason) {
        WatchWithReason.WatchingSame -> if (french) "Le regarde en ce moment" else "Watching right now"
        WatchWithReason.Online -> if (french) "En ligne" else "Online"
        WatchWithReason.Favorite -> if (french) "Ami favori" else "Favorite friend"
        WatchWithReason.Offline -> if (french) "Hors ligne" else "Offline"
    }

    fun launchLabel(selectedNames: List<String>, french: Boolean): String = when (selectedNames.size) {
        0 -> if (french) "Lancer une Watch Party" else "Start Watch Party"
        1 -> if (french) "Lancer avec ${selectedNames.first()}" else "Start with ${selectedNames.first()}"
        else -> if (french) "Lancer avec ${selectedNames.first()} + ${selectedNames.size - 1}" else "Start with ${selectedNames.first()} + ${selectedNames.size - 1}"
    }

    fun offsetLabel(hours: Int, french: Boolean): String = when (hours) {
        2 -> if (french) "Dans 2 h" else "In 2 h"
        24 -> if (french) "Demain" else "Tomorrow"
        48 -> if (french) "Dans 2 jours" else "In 2 days"
        else -> if (french) "Dans $hours h" else "In $hours h"
    }

    fun eveningStartsAt(nowMs: Long, offsetHours: Int): Long = nowMs + offsetHours.coerceAtLeast(1) * 3_600_000L
}

/** Dialogue « Partager » : copie du lien, envoi rapide à des amis, ou lancement d'une Watch Party. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun DetailShareDialog(
    visible: Boolean,
    title: TitleSummary,
    friends: List<Friend>,
    shareUrl: String,
    onCopyLink: (String) -> Unit,
    onSendToFriends: (List<Friend>, String) -> Unit,
    onOpenWatchWith: () -> Unit,
    onDismiss: () -> Unit,
) {
    var picked by remember(visible) { mutableStateOf(emptySet<String>()) }
    var note by remember(visible) { mutableStateOf("") }
    val activeFriends = remember(friends) { DetailShareModel.filterFriends(friends, "") }

    LsDialog(
        visible = visible,
        onDismiss = onDismiss,
        title = tx("Partager ${title.title}", "Share ${title.title}"),
        maxWidth = 600.dp,
    ) {
        ShareLinkBlock(shareUrl = shareUrl, onCopy = { onCopyLink(shareUrl) })
        ShareFriendsBlock(
            friends = activeFriends,
            picked = picked,
            onToggle = { pid -> picked = if (pid in picked) picked - pid else picked + pid },
        )
        if (activeFriends.isNotEmpty()) {
            ShareNoteField(note = note, onChange = { note = it.take(200) })
        }
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.End),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            LsButton(
                tx("Regarder avec…", "Watch with…"),
                onOpenWatchWith,
                kind = LsButtonKind.Ghost,
                icon = LsIcons.Party,
                size = LsButtonSize.Small,
            )
            val chosen = activeFriends.filter { it.pid in picked }
            LsButton(
                if (chosen.isEmpty()) tx("Envoyer", "Send") else tx("Envoyer (${chosen.size})", "Send (${chosen.size})"),
                onClick = { onSendToFriends(chosen, note) },
                enabled = chosen.isNotEmpty(),
                kind = LsButtonKind.Primary,
                size = LsButtonSize.Small,
            )
        }
    }
}

@Composable
private fun ShareLinkBlock(shareUrl: String, onCopy: () -> Unit) {
    val colors = Ls.colors
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(colors.bg.copy(alpha = 0.7f))
            .border(1.dp, colors.line2, RoundedCornerShape(12.dp))
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        LsText(shareUrl, Modifier.weight(1f), style = Ls.type.cardMeta.copy(fontSize = 13.sp), color = colors.soft, maxLines = 1)
        LsButton(tx("Copier le lien", "Copy link"), onCopy, icon = LsIcons.Link, size = LsButtonSize.Small)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ShareFriendsBlock(friends: List<Friend>, picked: Set<String>, onToggle: (String) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        LsText(tx("Envoyer à un ami", "Send to a friend"), style = Ls.type.cardMeta, color = Ls.colors.dim)
        if (friends.isEmpty()) {
            LsText(
                tx("Aucun ami connecté pour le moment. Copie le lien pour partager.", "No friends added yet. Copy the link to share."),
                style = Ls.type.body15,
                color = Ls.colors.muted,
            )
        } else {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                for (f in friends) {
                    LsChip(text = f.displayName, selected = f.pid in picked, onClick = { onToggle(f.pid) })
                }
            }
        }
    }
}

@Composable
private fun ShareNoteField(note: String, onChange: (String) -> Unit) {
    val colors = Ls.colors
    Box(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(colors.bg.copy(alpha = 0.7f))
            .border(1.dp, colors.line2, RoundedCornerShape(10.dp))
            .padding(10.dp),
    ) {
        if (note.isEmpty()) {
            LsText(tx("Ajouter un mot…", "Add a note…"), style = Ls.type.body15, color = colors.dim)
        }
        BasicTextField(
            value = note,
            onValueChange = onChange,
            modifier = Modifier.navLeaf().fillMaxWidth(),
            textStyle = Ls.type.body15.copy(color = colors.text),
            cursorBrush = SolidColor(colors.accent),
            maxLines = 2,
        )
    }
}

/** Dialogue « Regarder avec… » : proposer une Watch Party ou planifier une soirée directement depuis la fiche. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun DetailWatchWithDialog(
    visible: Boolean,
    title: TitleSummary,
    friends: List<Friend>,
    onStartParty: (List<Friend>) -> Unit,
    onPlanEvening: (List<Friend>, Int) -> Unit,
    onDismiss: () -> Unit,
) {
    val french = Strings.current.code != "en"
    val rows = remember(friends, title.type, title.id) { DetailWatchWithModel.rankFriends(friends, title.type, title.id) }
    var picked by remember(visible) { mutableStateOf(emptySet<String>()) }
    var offsetHours by remember(visible) { mutableIntStateOf(2) }

    LsDialog(
        visible = visible,
        onDismiss = onDismiss,
        title = tx("Avec qui regarder ${title.title} ?", "Watch ${title.title} with…"),
        maxWidth = 600.dp,
    ) {
        LsText(
            tx("Chacun lit avec son propre compte, au même moment.", "Everyone watches with their own account, in sync."),
            style = Ls.type.cardMeta,
            color = Ls.colors.muted,
        )
        WatchWithFriendsList(
            rows = rows,
            picked = picked,
            french = french,
            onToggle = { pid -> picked = if (pid in picked) picked - pid else picked + pid },
        )
        EveningTimeSelector(offsetHours = offsetHours, french = french, onPick = { offsetHours = it })
        val chosen = rows.filter { it.friend.pid in picked }.map { it.friend }
        val launchText = DetailWatchWithModel.launchLabel(chosen.map { it.displayName }, french)
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.End),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            LsButton(
                tx("Planifier une soirée", "Plan an evening"),
                onClick = { onPlanEvening(chosen, offsetHours) },
                kind = LsButtonKind.Ghost,
                icon = LsIcons.Calendar,
                size = LsButtonSize.Small,
            )
            LsButton(
                launchText,
                onClick = { onStartParty(chosen) },
                kind = LsButtonKind.Primary,
                icon = LsIcons.Party,
                size = LsButtonSize.Small,
            )
        }
    }
}

@Composable
private fun WatchWithFriendsList(
    rows: List<WatchWithRow>,
    picked: Set<String>,
    french: Boolean,
    onToggle: (String) -> Unit,
) {
    val colors = Ls.colors
    if (rows.isEmpty()) {
        LsText(
            tx("Tu n’as pas encore d’amis ici. Tu peux quand même lancer un salon ou planifier une soirée.", "No friends here yet. You can still start a room or plan an evening."),
            style = Ls.type.body15,
            color = colors.muted,
        )
        return
    }
    Column(Modifier.heightIn(max = 220.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (r in rows) {
            val selected = r.friend.pid in picked
            Row(
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(if (selected) colors.accent.copy(alpha = 0.14f) else colors.ink.copy(alpha = 0.06f))
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    LsText(r.friend.displayName, style = Ls.type.body15.copy(fontWeight = FontWeight.Bold), color = colors.text, maxLines = 1)
                    LsText(DetailWatchWithModel.reasonLabel(r.reason, french), style = Ls.type.cardMeta, color = colors.muted, maxLines = 1)
                }
                LsChip(
                    text = if (selected) tx("Invité", "Invited") else tx("Inviter", "Invite"),
                    selected = selected,
                    onClick = { onToggle(r.friend.pid) },
                )
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun EveningTimeSelector(offsetHours: Int, french: Boolean, onPick: (Int) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        LsText(tx("Créneau pour la soirée", "Time slot for evening"), style = Ls.type.cardMeta, color = Ls.colors.dim)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            for (h in DetailWatchWithModel.EVENING_OFFSETS_HOURS) {
                LsChip(
                    text = DetailWatchWithModel.offsetLabel(h, french),
                    selected = offsetHours == h,
                    onClick = { onPick(h) },
                )
            }
        }
    }
}
