package app.laststream.ui.screens.social

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.SocialStrings
import app.laststream.core.i18n.fill
import app.laststream.core.model.Evening
import app.laststream.core.model.EveningResponse
import app.laststream.core.model.Friend
import app.laststream.core.model.FriendReco
import app.laststream.core.model.FriendWatch
import app.laststream.core.model.MediaType
import app.laststream.ui.design.FocusableCard
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsScreen
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsProgressBar
import app.laststream.ui.design.LsText
import app.laststream.ui.shell.FocusMemory
import app.laststream.ui.shell.focusKey

/** Teintes des affiches absentes (homeSocialRows.ts `TINTS`), choisies d'après le titre. */
private val TINTS = listOf(0xFFA0552A, 0xFF2D5D73, 0xFF3C4A5C, 0xFF7A2E2E, 0xFF2F5A3E, 0xFF5B3A7A)

/** Teinte stable d'un titre (`tintOf`). */
internal fun tintOf(title: String): Long {
    var h = 0L
    title.forEach { h = (h * 31 + it.code) and 0xFFFFFFFFL }
    return TINTS[(h % TINTS.size).toInt()]
}

/** Largeur d'une carte « maintenant » : min(360, 78 % de l'écran), 400 en TV (`.hsn-card`). */
@Composable
private fun nowCardWidth(tv: Dp, desk: Dp, vwShare: Float): Dp {
    val metrics = LocalLsMetrics.current
    val vw = LocalLsScreen.current?.width ?: 1280.dp
    return if (metrics.isTv) tv else minOf(desk, vw * vwShare)
}

/** Carte 16:9 d'un ami qui regarde seul (`watchCard`) : pastille, visage et titre, barre d'avancement, deux boutons. */
@Composable
internal fun NowWatchCard(f: Friend, notice: String?, memory: FocusMemory, onJoin: () -> Unit, onAlone: () -> Unit) {
    val w = f.watching ?: return
    val s = SocialStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    Column(Modifier.width(nowCardWidth(400.dp, 360.dp, 0.78f)), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).clip(RoundedCornerShape(16.dp)).background(colors.surface2)) {
            LsImage(w.title.backdropUrl ?: w.title.posterUrl, null, Modifier.fillMaxSize(), alignment = Alignment.TopCenter)
            Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0.3f to Color.Transparent, 1f to colors.bg.copy(alpha = 0.94f))))
            NowBadge(if (w.paused) s.pausedBadge else s.watchingNow, Modifier.align(Alignment.TopStart).padding(start = 14.dp, top = 12.dp))
            Row(
                Modifier.align(Alignment.BottomStart).fillMaxWidth().padding(16.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically,
            ) {
                FriendAvatar(f.displayName, f.avatarColor, 46.dp, live = true, avatar = f.avatar)
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    LsText(f.displayName, style = type.cardTitle.copy(fontSize = 18.sp, fontWeight = FontWeight.ExtraBold), color = colors.textHi, maxLines = 1)
                    LsText(watchingSub(w), style = type.cardMeta.copy(fontSize = 14.sp), color = colors.soft, maxLines = 1)
                }
            }
            LsProgressBar(progressPct(w.positionSec, w.durationSec) / 100f, Modifier.align(Alignment.BottomStart), track = colors.line)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            LsButton(fill(s.joinName, "name" to f.displayName), onJoin, Modifier.focusKey(memory, "hsn:join:${f.pid}"))
            LsButton(
                s.watchAlone, onAlone, Modifier.focusKey(memory, "hsn:alone:${f.pid}"), kind = LsButtonKind.Ghost,
                contentDescription = fill(s.watchAloneA11y, "title" to w.title.title),
            )
        }
        if (notice != null) LsText(notice, style = type.cardMeta, color = colors.dim, maxLines = 2)
    }
}

/** Pastille de la carte (`.hsn-badge`) : majuscules sur fond accent. */
@Composable
private fun NowBadge(text: String, modifier: Modifier) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    Box(modifier.height(26.dp).clip(CircleShape).background(colors.accent).padding(horizontal = 11.dp), contentAlignment = Alignment.Center) {
        LsText(text, style = type.chip.copy(fontSize = 12.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 0.48.sp), color = colors.onAccent, maxLines = 1, uppercase = true)
    }
}

/** Carte des amis en ligne (`.hsn-online`) : visages empilés, « Inès et Sam sont en ligne », Lancer une soirée. */
@Composable
internal fun NowOnlineCard(online: List<Friend>, nobody: Boolean, onPlan: () -> Unit, modifier: Modifier = Modifier) {
    val s = SocialStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val shape = RoundedCornerShape(16.dp)
    Column(
        Modifier.width(nowCardWidth(300.dp, 280.dp, 0.7f)).clip(shape).background(colors.surface).border(1.dp, colors.line, shape).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(Modifier.padding(start = 10.dp)) {
            online.take(ONLINE_FACES).forEach { f -> FriendAvatar(f.displayName, f.avatarColor, 46.dp, Modifier.offset(x = (-10).dp), avatar = f.avatar) }
        }
        LsText(onlineLine(online, s), style = type.cardTitle.copy(fontSize = 17.sp, fontWeight = FontWeight.Bold))
        LsText(if (nobody) s.nobodyWatching else s.freeToWatch, style = type.cardMeta.copy(fontSize = 14.sp), color = colors.dim)
        LsButton(s.launchEvening, onPlan, modifier.padding(top = 4.dp), kind = LsButtonKind.Ghost)
    }
}

/** Affiche « Ce que regardent tes amis » (`.hsr-wpo`) : l'ami en pastille, « En cours » s'il regarde, barre d'avancement. */
@Composable
internal fun FriendWatchPoster(w: FriendWatch, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val s = SocialStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val pct = watchPct(w)
    FocusableCard(onClick, modifier.width(160.dp), contentDescription = watchLabel(w, s)) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.fillMaxWidth().aspectRatio(2f / 3f).cardMedia(10.dp).background(Color(tintOf(w.title.title)))) {
                LsImage(w.title.posterUrl, null, Modifier.fillMaxSize(), fallback = {
                    LsText(w.title.title.take(14).uppercase(), Modifier.align(Alignment.Center).padding(4.dp), style = type.chip.copy(fontSize = 10.sp), color = colors.textHi)
                })
                FriendPill(w.friend, Modifier.align(Alignment.TopStart).padding(6.dp))
                if (w.live) {
                    Box(
                        Modifier.align(Alignment.BottomEnd).padding(end = 6.dp, bottom = 10.dp).height(22.dp).clip(RoundedCornerShape(6.dp))
                            .background(colors.accent).padding(horizontal = 8.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        LsText(s.liveTag, style = type.chip.copy(fontSize = 11.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.66.sp), color = colors.onAccent, uppercase = true, maxLines = 1)
                    }
                }
                if (pct > 0) LsProgressBar(pct / 100f, Modifier.align(Alignment.BottomStart), track = colors.line)
            }
            LsText(w.title.title, style = type.cardTitle.copy(fontWeight = FontWeight.Bold), maxLines = 2)
            val meta = watchMeta(w, s)
            if (meta.isNotEmpty()) LsText(meta, style = type.cardMeta, color = colors.dim, maxLines = 1)
        }
    }
}

/** Coup de cœur d'un ami (`.hsr-reco`) : affiche, titre, Film ou Série, puis « Hugo — « son mot » ». */
@Composable
internal fun FriendRecoPoster(r: FriendReco, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val s = SocialStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    Column(modifier.width(160.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        FocusableCard(onClick, Modifier.fillMaxWidth(), contentDescription = fill(s.recoA11y, "title" to r.title.title, "name" to r.friend.displayName)) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Box(Modifier.fillMaxWidth().aspectRatio(2f / 3f).cardMedia(8.dp).background(Color(tintOf(r.title.title)))) {
                    LsImage(r.title.posterUrl, null, Modifier.fillMaxSize())
                }
                LsText(r.title.title, style = type.cardTitle.copy(fontWeight = FontWeight.Bold), maxLines = 2)
                LsText(if (r.title.type == MediaType.Series) s.kindShow else s.kindMovie, style = type.cardMeta, color = colors.dim, maxLines = 1)
            }
        }
        LsText(recoQuote(r, colors.text), style = type.cardMeta.copy(lineHeight = 19.sp), color = colors.soft)
    }
}

/** Pastille de l'ami sur l'affiche (`.hsr-fpill`) : visage 24 dp et prénom sur fond de page. */
@Composable
private fun FriendPill(f: Friend, modifier: Modifier) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    Row(
        modifier.widthIn(max = 148.dp).height(28.dp).clip(CircleShape).background(colors.bg).padding(start = 2.dp, end = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        FriendAvatar(f.displayName, f.avatarColor, 24.dp, avatar = f.avatar)
        LsText(f.displayName, style = type.chip.copy(fontSize = 12.sp, fontWeight = FontWeight.Bold), color = colors.textHi, maxLines = 1)
    }
}

/** Carte d'une soirée à venir (`.hsr-card`) : affiche, jour · heure, titre, hôte et confirmés, visages, Je viens. */
@Composable
internal fun TonightCard(e: Evening, memory: FocusMemory, onJoin: () -> Unit) {
    val s = SocialStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val now = nowMs()
    val off = offsetAt(e.startsAt)
    val shape = RoundedCornerShape(14.dp)
    Column(
        Modifier.width(300.dp).clip(shape).background(colors.surface).border(1.dp, colors.line, shape).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            Box(Modifier.width(64.dp).aspectRatio(2f / 3f).clip(RoundedCornerShape(8.dp)).background(Color(tintOf(e.title))), contentAlignment = Alignment.Center) {
                LsText(e.title.take(14).uppercase(), Modifier.padding(4.dp), style = type.chip.copy(fontSize = 10.sp), color = colors.textHi)
            }
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                LsText(
                    dayLabel(e.startsAt, now, off, s) + " · " + timeLabel(e.startsAt, off, s.isEnglish),
                    style = type.chip.copy(fontSize = 12.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.72.sp), color = colors.dim, uppercase = true, maxLines = 1,
                )
                LsText(e.title.ifBlank { s.proposeEvening }, style = type.cardTitle.copy(fontFamily = type.title, fontSize = 17.sp, fontWeight = FontWeight.Bold))
                LsText(eveningSub(e, s), style = type.cardMeta.copy(fontSize = 14.sp), color = colors.dim)
            }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Row(Modifier.padding(start = 8.dp)) {
                e.guests.filter { it.response == EveningResponse.Yes }.take(3).forEach { g ->
                    FriendAvatar(g.name, g.avatarColor, 28.dp, Modifier.offset(x = (-8).dp), avatar = g.avatar)
                }
            }
            if (canAnswer(e, now) && e.myResponse != EveningResponse.Yes) {
                LsButton(s.imComing, onJoin, Modifier.focusKey(memory, "hsr:ev:${e.id}"), kind = LsButtonKind.Ghost)
            }
        }
    }
}

/** Carte « Rien de prévu ? » (`.hsr-card-add`) : pointillés, invitation à proposer une soirée. */
@Composable
internal fun ProposeCard(onPlan: () -> Unit, modifier: Modifier = Modifier) {
    val s = SocialStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    Column(
        Modifier.width(300.dp).dashedBorder(colors.inputBorder, 14.dp).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        LsText(s.nothingPlanned, style = type.cardTitle.copy(fontFamily = type.title, fontSize = 17.sp, fontWeight = FontWeight.Bold))
        LsText(s.nothingPlannedSub, style = type.cardMeta.copy(fontSize = 14.sp), color = colors.dim)
        LsButton(s.proposeEvening, onPlan, modifier, kind = LsButtonKind.Ghost)
    }
}
