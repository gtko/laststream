package app.laststream.ui.screens.detail

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import app.laststream.core.api.systemNowMillis
import app.laststream.core.i18n.Strings
import app.laststream.core.model.Friend
import app.laststream.core.model.MediaType
import app.laststream.core.model.NewEvening
import app.laststream.core.model.NewParty
import app.laststream.core.model.TitleDetail
import app.laststream.ui.design.LsToastState
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import kotlinx.coroutines.launch

/** État et dialogues enrichis de la fiche : notation/avis, partage, Regarder avec…, Pourquoi, Masquer et Rappel VF. */
internal class DetailOverlaysState(
    initialRating: DetailPersonalRating,
    initialVf: VfWatchEntry?,
) {
    var personalRating by mutableStateOf(initialRating)
    var hidden by mutableStateOf(false)
    var vfWatch by mutableStateOf(initialVf)
    var ratingOpen by mutableStateOf(false)
    var shareOpen by mutableStateOf(false)
    var watchWithOpen by mutableStateOf(false)
    var whyOpen by mutableStateOf(false)
    var vfWatchOpen by mutableStateOf(false)
    var hideOpen by mutableStateOf(false)
}

@Composable
internal fun rememberDetailOverlays(detail: TitleDetail): DetailOverlaysState {
    val graph = LocalAppGraph.current
    val t = detail.summary
    val state = remember(graph, t.type, t.id) {
        DetailOverlaysState(
            initialRating = DetailRatingStore.load(graph.settings, t.type, t.id),
            initialVf = if (t.type == MediaType.Series) VfWatchStore.load(graph.settings, t.id) else null,
        )
    }
    LaunchedEffect(state, t.type, t.id) {
        runCatching { DetailRatingStore.sync(graph.settings, graph.discovery, t) }.onSuccess { state.personalRating = it }
        state.hidden = runCatching {
            graph.watched.hidden().any { it.type == t.type && it.id == t.id }
        }.getOrDefault(false)
        runCatching { graph.social.refresh() }
    }
    return state
}

/** Héberge tous les dialogues enrichis de la fiche (notation, partage, Watch Party/soirée, pourquoi, VF, masquer). */
@Composable
internal fun DetailOverlaysHost(
    detail: TitleDetail,
    overlays: DetailOverlaysState,
    inList: Boolean,
    following: Boolean,
    target: PlayTarget,
    toast: LsToastState,
) {
    RatingOverlay(detail, overlays, toast)
    SocialOverlays(detail, overlays, target, toast)
    ExtrasOverlays(detail, overlays, inList, following, target, toast)
}

@Composable
private fun RatingOverlay(detail: TitleDetail, overlays: DetailOverlaysState, toast: LsToastState) {
    val graph = LocalAppGraph.current
    val scope = rememberCoroutineScope()
    val t = detail.summary
    DetailRatingDialog(
        visible = overlays.ratingOpen,
        title = t.title,
        initial = overlays.personalRating,
        onSave = { next ->
            DetailRatingStore.save(graph.settings, t.type, t.id, next)
            overlays.personalRating = next
            overlays.ratingOpen = false
            scope.launch {
                val sent = DetailRatingStore.send(graph.settings, graph.discovery, t, next.stars)
                val stars = next.stars
                toast.show(
                    when {
                        !sent -> tx("Note gardée sur cet appareil, envoyée plus tard.", "Rating kept on this device, sent later.")
                        stars == null -> tx("Avis mis à jour", "Review updated")
                        else -> tx("Note enregistrée : ${DetailRatingStore.starsText(stars)}", "Rating saved: ${DetailRatingStore.starsText(stars)}")
                    },
                )
            }
        },
        onDismiss = { overlays.ratingOpen = false },
    )
}

@Composable
private fun SocialOverlays(detail: TitleDetail, overlays: DetailOverlaysState, target: PlayTarget, toast: LsToastState) {
    val graph = LocalAppGraph.current
    val friendsSnap by graph.social.friends.collectAsState()
    val friends = friendsSnap.circle
    ShareOverlay(detail, overlays, friends, toast)
    WatchWithOverlay(detail, overlays, friends, target, toast)
}

@Composable
private fun ShareOverlay(detail: TitleDetail, overlays: DetailOverlaysState, friends: List<Friend>, toast: LsToastState) {
    val graph = LocalAppGraph.current
    val scope = rememberCoroutineScope()
    @Suppress("DEPRECATION")
    val clipboard = LocalClipboardManager.current
    val french = Strings.current.code != "en"
    val t = detail.summary
    val shareUrl = remember(graph.party.shareBase, t.type, t.id) {
        DetailShareModel.shareUrl(graph.party.shareBase, t.type, t.id)
    }
    DetailShareDialog(
        visible = overlays.shareOpen,
        title = t,
        friends = friends,
        shareUrl = shareUrl,
        onCopyLink = { url ->
            clipboard.setText(AnnotatedString(url))
            toast.show(tx("Lien copié", "Link copied"))
        },
        onSendToFriends = { chosen, note ->
            overlays.shareOpen = false
            val text = DetailShareModel.shareMessage(t, shareUrl, note, french)
            scope.launch {
                val sent = sendShareMessages(chosen, text) { conv, msg -> graph.social.messages.sendMessage(conv, msg).isSuccess }
                toast.show(shareSentToast(sent, french))
            }
        },
        onOpenWatchWith = {
            overlays.shareOpen = false
            overlays.watchWithOpen = true
        },
        onDismiss = { overlays.shareOpen = false },
    )
}

@Composable
private fun WatchWithOverlay(
    detail: TitleDetail,
    overlays: DetailOverlaysState,
    friends: List<Friend>,
    target: PlayTarget,
    toast: LsToastState,
) {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val scope = rememberCoroutineScope()
    val t = detail.summary
    DetailWatchWithDialog(
        visible = overlays.watchWithOpen,
        title = t,
        friends = friends,
        onStartParty = { chosen ->
            overlays.watchWithOpen = false
            scope.launch {
                graph.party.createRoom(NewParty(t, season = target.season, episode = target.episode))
                    .onSuccess { room ->
                        for (f in chosen) runCatching { graph.party.inviteFriend(room.id, f.pid) }
                        toast.show(tx("Watch Party créée", "Watch Party created"))
                        nav.go(Route.Party(room.id))
                    }
                    .onFailure { toast.show(DetailStrings.saveFailed) }
            }
        },
        onPlanEvening = { chosen, hours ->
            overlays.watchWithOpen = false
            scope.launch {
                val starts = DetailWatchWithModel.eveningStartsAt(systemNowMillis(), hours)
                val res = graph.social.evenings.createEvening(NewEvening(t.title, starts, "Europe/Paris", chosen.map { it.pid }))
                toast.show(if (res.isSuccess) tx("Soirée planifiée", "Evening planned") else DetailStrings.saveFailed)
            }
        },
        onDismiss = { overlays.watchWithOpen = false },
    )
}

@Composable
private fun ExtrasOverlays(
    detail: TitleDetail,
    overlays: DetailOverlaysState,
    inList: Boolean,
    following: Boolean,
    target: PlayTarget,
    toast: LsToastState,
) {
    val graph = LocalAppGraph.current
    val scope = rememberCoroutineScope()
    val french = Strings.current.code != "en"
    val t = detail.summary
    val reasons = remember(detail, inList, following, overlays.personalRating, french) {
        DetailWhyModel.reasons(detail, inList, following, overlays.personalRating, french)
    }

    WhyThisTitleDialog(overlays.whyOpen, detail, reasons, onDismiss = { overlays.whyOpen = false })

    VfWatchDialog(
        visible = overlays.vfWatchOpen,
        title = t,
        season = target.season ?: 1,
        episode = target.episode ?: 1,
        current = overlays.vfWatch,
        onSave = { entry ->
            VfWatchStore.save(graph.settings, entry)
            overlays.vfWatch = entry
            overlays.vfWatchOpen = false
            toast.show(tx("Rappel activé : ${VfWatchStore.summaryLabel(entry, true)}", "Alert enabled: ${VfWatchStore.summaryLabel(entry, false)}"))
        },
        onRemove = {
            VfWatchStore.remove(graph.settings, t.id)
            overlays.vfWatch = null
            overlays.vfWatchOpen = false
            toast.show(tx("Rappel VF désactivé", "Dub alert disabled"))
        },
        onDismiss = { overlays.vfWatchOpen = false },
    )

    HideTitleConfirmDialog(
        visible = overlays.hideOpen,
        title = t.title,
        hidden = overlays.hidden,
        onConfirm = {
            val next = !overlays.hidden
            overlays.hideOpen = false
            scope.launch {
                val ok = runCatching { graph.watched.setHidden(t, next) }.isSuccess
                if (ok) {
                    overlays.hidden = next
                    toast.show(if (next) tx("Titre masqué de l’accueil", "Title hidden from Home") else tx("Titre réaffiché", "Title unhidden"))
                } else {
                    toast.show(DetailStrings.saveFailed)
                }
            }
        },
        onDismiss = { overlays.hideOpen = false },
    )
}

private suspend fun sendShareMessages(friends: List<Friend>, text: String, send: suspend (String, String) -> Boolean): Int {
    var count = 0
    for (f in friends) {
        if (runCatching { send("dm:${f.pid}", text) }.getOrDefault(false)) count++
    }
    return count
}

private fun shareSentToast(count: Int, french: Boolean): String = when {
    count <= 0 -> if (french) "Envoi impossible, réessaie." else "Could not send, try again."
    count == 1 -> if (french) "Envoyé à 1 ami" else "Sent to 1 friend"
    else -> if (french) "Envoyé à $count amis" else "Sent to $count friends"
}
