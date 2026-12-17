package app.laststream.ui.screens.social

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.ForumStrings
import app.laststream.core.i18n.SocialStrings
import app.laststream.core.i18n.fill
import app.laststream.core.model.ActivityEntry
import app.laststream.core.model.ActivityKind
import app.laststream.core.model.Friend
import app.laststream.core.model.FriendsSnapshot
import app.laststream.core.model.RailGroup
import app.laststream.core.model.friendCounts
import app.laststream.core.model.railGroups
import app.laststream.ui.design.FocusableCard
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsText

/** Réactions rapides sur le fil d'activité en direct des amis. */
val QUICK_ACTIVITY_REACTIONS: List<String> = listOf("❤️", "🔥", "👏", "😂", "🎬")

/** Sous-titre compact de la barre sociale : « 3 en ligne · 1 regarde », ou « Amis ». */
fun liveStripSubtitle(snapshot: FriendsSnapshot, s: SocialStrings): String {
    val line = friendsCountLine(snapshot.circle, s)
    return line.ifEmpty { fill(s.friendsCount, "n" to snapshot.circle.size) }
}

/** Ordre à plat du rail social (en train de regarder, en ligne, hors ligne) limité à [limit] avatars. */
fun liveRailFriends(snapshot: FriendsSnapshot, limit: Int = 24): List<Friend> {
    val groups = railGroups(snapshot)
    return (groups[RailGroup.Watching].orEmpty() + groups[RailGroup.Online].orEmpty() + groups[RailGroup.Offline].orEmpty())
        .take(limit)
}

/** Bascule une réaction rapide sur une entrée d'activité (fonction pure). */
fun toggleActivityReaction(current: Map<String, Set<String>>, entryId: String, emoji: String): Map<String, Set<String>> {
    val existing = current[entryId].orEmpty()
    val next = if (emoji in existing) existing - emoji else existing + emoji
    return if (next.isEmpty()) current - entryId else current + (entryId to next)
}

/** Libellé d'action d'une carte d'activité : « Rejoindre » si en cours, sinon « Voir la fiche ». */
fun activityActionLabel(entry: ActivityEntry, fs: ForumStrings, s: SocialStrings): String =
    if (entry.kind == ActivityKind.Started) s.joinRoomShort else fs.viewDetail

/**
 * Bandeau social compact en direct (`friendRail.ts` / `socialSidebar.ts`), réutilisable dans l'onglet Ensemble et sur
 * l'accueil : avatars groupés avec pastille de présence, compteur en direct, bouton « Mur d'amis » et « + ».
 */
@Composable
fun SocialLiveStrip(
    snapshot: FriendsSnapshot,
    onFriend: (Friend) -> Unit,
    onAddFriend: () -> Unit,
    onOpenWall: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val s = SocialStrings.current
    val fs = ForumStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val metrics = LocalLsMetrics.current
    val friends = liveRailFriends(snapshot)
    val counts = friendCounts(snapshot.circle)
    val shape = RoundedCornerShape(16.dp)
    Column(
        modifier.fillMaxWidth().padding(horizontal = metrics.gutter)
            .clip(shape).background(colors.surface).border(1.dp, colors.line, shape).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                LsText(fs.liveFeed, style = type.cardTitle.copy(fontSize = 15.sp), maxLines = 1)
                LsText(liveStripSubtitle(snapshot, s), style = type.cardMeta, color = if (counts.watching > 0) colors.accent else colors.dim, maxLines = 1)
            }
            LsButton(fs.friendsWall, onOpenWall, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
            LsButton(s.add, onAddFriend, kind = LsButtonKind.Ghost, size = LsButtonSize.Small, icon = LsIcons.Plus)
        }
        if (friends.isEmpty()) {
            LsText(s.noFriends, style = type.bodySmall, color = colors.dim)
        } else {
            LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                items(friends, key = { it.pid }) { friend ->
                    LiveFriendPill(friend, onClick = { onFriend(friend) })
                }
            }
        }
    }
}

@Composable
private fun LiveFriendPill(friend: Friend, onClick: () -> Unit) {
    val s = SocialStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    FocusableCard(onClick, contentDescription = friend.displayName) {
        Row(
            Modifier.clip(RoundedCornerShape(999.dp))
                .background(if (active) colors.surface2 else colors.bg)
                .border(1.dp, if (friend.isWatching) colors.accent else colors.line, RoundedCornerShape(999.dp))
                .padding(start = 6.dp, end = 12.dp, top = 5.dp, bottom = 5.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            FriendAvatar(friend.displayName, friend.avatarColor, 32.dp, status = friend.status, live = friend.isWatching, avatar = friend.avatar)
            Column(Modifier.widthIn(max = 160.dp)) {
                LsText(friend.displayName, style = type.cardTitle.copy(fontSize = 13.sp), maxLines = 1)
                LsText(friendLine(friend, s), style = type.cardMeta.copy(fontSize = 11.sp), color = if (friend.isWatching) colors.accent else colors.dim, maxLines = 1)
            }
        }
    }
}

/**
 * Carte d'activité en direct d'un ami (ce qu'il regarde, notes, coups de cœur) avec réactions rapides et bouton
 * « Rejoindre / Voir la fiche ».
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun LiveActivityCard(
    entry: ActivityEntry,
    selectedReactions: Set<String>,
    onReact: (String) -> Unit,
    onAction: () -> Unit,
    onFriend: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val s = SocialStrings.current
    val fs = ForumStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val shape = RoundedCornerShape(16.dp)
    val badge = if (entry.kind == ActivityKind.Rated && entry.rating != null) "★ ${entry.rating}" else activityBadge(entry.kind, s)
    Column(
        modifier.fillMaxWidth().widthIn(max = 760.dp).clip(shape).background(colors.surface).border(1.dp, colors.line, shape).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            FocusableCard(onFriend, contentDescription = entry.name) {
                FriendAvatar(entry.name, entry.avatarColor, 40.dp, live = entry.kind == ActivityKind.Started, avatar = entry.avatar)
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                LsText("${entry.name} · $badge", style = type.cardTitle.copy(fontSize = 15.sp), maxLines = 1)
                val sub = listOf(entry.title.title, episodeCode(entry.season, entry.episode), agoLabel(entry.at, nowMs(), s))
                    .filter { it.isNotEmpty() }.joinToString(" · ")
                LsText(sub, style = type.cardMeta, color = colors.dim, maxLines = 1)
            }
            LsButton(activityActionLabel(entry, fs, s), onAction, kind = if (entry.kind == ActivityKind.Started) LsButtonKind.Primary else LsButtonKind.Ghost, size = LsButtonSize.Small)
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            QUICK_ACTIVITY_REACTIONS.forEach { emoji ->
                val active = emoji in selectedReactions
                LsChip(if (active) "$emoji 1" else emoji, active, { onReact(emoji) })
            }
        }
    }
}
