package app.laststream.ui.screens.social.party

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.SocialStrings
import app.laststream.core.model.MediaType
import app.laststream.core.model.NewParty
import app.laststream.core.model.PartyVisibility
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.friendsOrder
import app.laststream.core.repo.AppGraph
import app.laststream.ui.design.FocusableCard
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsDialog
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.social.FormField
import app.laststream.ui.screens.social.SocialField
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch

/** Attente avant de chercher pendant la frappe (partyCreate.ts). */
private const val SEARCH_DEBOUNCE_MS = 300L

/** Résultats montrés au plus. */
private const val RESULTS_MAX = 8

/** Choix en cours de la feuille « Proposer une watch party ». */
@Stable
class PartyDraft {
    var title by mutableStateOf<TitleSummary?>(null)
    var season by mutableIntStateOf(1)
    var episode by mutableIntStateOf(1)
    var public by mutableStateOf(false)
    var invited by mutableStateOf(setOf<String>())
    var busy by mutableStateOf(false)
    var error by mutableStateOf<String?>(null)

    /** Salon à créer, null sans titre choisi. */
    fun toNewParty(): NewParty? = title?.let {
        val series = it.type == MediaType.Series
        NewParty(it, if (public) PartyVisibility.Public else PartyVisibility.Private, if (series) season else null, if (series) episode else null)
    }

    /** Crée le salon puis invite les amis choisis ; rend l'identifiant du salon. */
    suspend fun create(graph: AppGraph): Result<String> {
        val draft = toNewParty() ?: return Result.failure(IllegalStateException("no_title"))
        return graph.party.createRoom(draft).map { room ->
            invited.forEach { pid -> graph.party.inviteFriend(room.id, pid) }
            room.id
        }
    }
}

/**
 * « Proposer une watch party » (partyCreate.ts) : recherche d'un film ou d'une série, saison et épisode pour une série,
 * visibilité Privé / Public, amis invités, puis « Ouvrir le salon d'attente ».
 */
@Composable
fun CreatePartyDialog(visible: Boolean, onDismiss: () -> Unit, onCreated: (String) -> Unit) {
    val s = SocialStrings.current
    val graph = LocalAppGraph.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val scope = rememberCoroutineScope()
    val draft = remember(visible) { PartyDraft() }
    LsDialog(visible, onDismiss, title = s.proposeParty, maxWidth = 640.dp) {
        Column(Modifier.fillMaxWidth().heightIn(max = 640.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            LsText(s.createHint, style = type.bodySmall, color = colors.dim)
            val chosen = draft.title
            if (chosen == null) TitlePicker { draft.title = it } else ChosenTitle(chosen, draft)
            FormField(s.whoCanJoin) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    LsChip(s.privateLabel, !draft.public, { draft.public = false })
                    LsChip(s.publicLabel, draft.public, { draft.public = true })
                }
                if (draft.public) LsText(s.listedInParties, style = type.bodySmall, color = colors.dim)
            }
            InviteFriends(draft)
            draft.error?.let { LsText(it, style = type.bodySmall, color = colors.dangerText) }
            Row(Modifier.fillMaxWidth().padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.End)) {
                LsButton(s.cancel, onDismiss, kind = LsButtonKind.Ghost)
                LsButton(s.openWaitingRoom, {
                    if (draft.title == null) draft.error = s.chooseFirst
                    else if (!draft.busy) {
                        draft.busy = true
                        scope.launch {
                            draft.create(graph).onSuccess(onCreated).onFailure { draft.error = s.cannotJoin }
                            draft.busy = false
                        }
                    }
                }, enabled = !draft.busy)
            }
        }
    }
}

/** Recherche du titre : champ, puis résultats (affiche, titre, année, Film / Série). */
@Composable
private fun TitlePicker(onPick: (TitleSummary) -> Unit) {
    val s = SocialStrings.current
    val graph = LocalAppGraph.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val query = rememberTextFieldState()
    var results by remember { mutableStateOf<List<TitleSummary>?>(null) }
    var failed by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        snapshotFlow { query.text.toString().trim() }.collectLatest { q ->
            if (q.length < 2) { results = null; return@collectLatest }
            delay(SEARCH_DEBOUNCE_MS)
            val r = runCatching { graph.catalog.search(q) }
            failed = r.isFailure
            results = r.getOrNull()?.take(RESULTS_MAX)
        }
    }
    SocialField(query, s.searchTitle, Modifier.fillMaxWidth())
    val list = results
    when {
        failed -> LsText(s.searchUnavailable, style = type.bodySmall, color = colors.dangerText)
        list == null -> LsText(s.typeTwo, style = type.bodySmall, color = colors.dim)
        list.isEmpty() -> LsText(s.noResult, style = type.bodySmall, color = colors.dim)
        else -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { list.forEach { TitleRowItem(it) { onPick(it) } } }
    }
}

@Composable
private fun TitleRowItem(t: TitleSummary, onClick: () -> Unit) {
    val s = SocialStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    FocusableCard(onClick, Modifier.fillMaxWidth(), grow = 1.02f, contentDescription = t.title) {
        Row(
            Modifier.fillMaxWidth().cardMedia(12.dp).background(if (active) colors.surface2 else colors.surface).padding(8.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically,
        ) {
            LsImage(t.posterUrl, null, Modifier.width(44.dp).aspectRatio(2f / 3f))
            Column(Modifier.weight(1f)) {
                LsText(t.title, style = type.cardTitle.copy(fontSize = 15.sp), maxLines = 1)
                LsText(
                    listOfNotNull(t.year?.toString(), if (t.type == MediaType.Series) s.seriesLabel else s.filmLabel).joinToString(" · "),
                    style = type.cardMeta, color = colors.dim, maxLines = 1,
                )
            }
        }
    }
}

/** Titre choisi, « Changer », et pour une série la saison et l'épisode. */
@Composable
private fun ChosenTitle(t: TitleSummary, draft: PartyDraft) {
    val s = SocialStrings.current
    val type = LocalLsType.current
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        LsImage(t.posterUrl, null, Modifier.width(56.dp).aspectRatio(2f / 3f))
        LsText(t.title, Modifier.weight(1f), style = type.rowTitle.copy(fontSize = 18.sp), maxLines = 2)
        LsButton(s.change, { draft.title = null }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
    }
    if (t.type == MediaType.Series) {
        Row(horizontalArrangement = Arrangement.spacedBy(24.dp)) {
            Stepper(s.seasonLabel, draft.season) { draft.season = it.coerceAtLeast(1) }
            Stepper(s.episodeLabel, draft.episode) { draft.episode = it.coerceAtLeast(1) }
        }
    }
}

@Composable
private fun Stepper(label: String, value: Int, onChange: (Int) -> Unit) {
    FormField(label, Modifier.width(180.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            LsButton("−", { onChange(value - 1) }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small, contentDescription = "$label −1")
            LsText(value.toString(), style = LocalLsType.current.rowTitle)
            LsButton("+", { onChange(value + 1) }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small, contentDescription = "$label +1")
        }
    }
}

/** Amis à inviter (pastilles à cocher). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun InviteFriends(draft: PartyDraft) {
    val s = SocialStrings.current
    val graph = LocalAppGraph.current
    val snapshot by graph.social.friends.collectAsState()
    val friends = friendsOrder(snapshot)
    FormField(s.invitedFriends + if (draft.invited.isNotEmpty()) " · ${draft.invited.size}" else "") {
        if (draft.invited.isEmpty()) LsText(s.noFriendInvited, style = LocalLsType.current.bodySmall, color = LocalLsColors.current.dim)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            friends.forEach { f ->
                val on = f.pid in draft.invited
                LsChip(f.displayName, on, { draft.invited = if (on) draft.invited - f.pid else draft.invited + f.pid })
            }
        }
    }
}
