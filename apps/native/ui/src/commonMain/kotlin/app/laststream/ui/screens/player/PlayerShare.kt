package app.laststream.ui.screens.player

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.model.NewParty
import app.laststream.core.repo.AppGraph
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.Navigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.detail.EndTime
import app.laststream.ui.screens.detail.tx
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** « Titre · S1 É2 à 12:34 » : le moment partagé à un ami (fenêtre de partage du web, `pos`). */
internal fun momentText(title: String, season: Int?, episode: Int?, posSec: Double): String {
    val ep = if (season != null && episode != null) " · S$season " + tx("É", "E") + episode else ""
    return title + ep + tx(" à ", " at ") + EndTime.clock(posSec)
}

/**
 * Watch party depuis le lecteur (bouton `party` de la barre haute) : salon privé créé sur le titre en cours, puis le salon
 * s'ouvre. Null pour un titre sans identifiant TMDB (titre d'addon), comme le web (ODY-252).
 */
internal fun partyStarter(graph: AppGraph, session: PlayerSession, nav: Navigator, scope: CoroutineScope, toast: (String) -> Unit): (() -> Unit)? {
    val req = session.request
    if (noteTargetOf(req) == null) return null
    return {
        scope.launch {
            graph.party.createRoom(NewParty(req.title, season = req.season, episode = req.episode))
                .onSuccess { session.saveProgress(); nav.go(Route.Party(it.id)) }
                .onFailure { toast(tx("La watch party n’a pas pu être créée.", "Couldn’t create the watch party.")) }
        }
    }
}

/**
 * Panneau Partager (sessionClip.ts + clipView.ts + fenêtre de partage du web) : clip des 15 dernières secondes (fichier
 * MKV avec les pistes de sous-titres du fichier), puis feuille de partage, dossier, chemin copié ; envoi du moment à un
 * ami en message ; watch party.
 */
@Composable
internal fun SharePanel(ctx: PanelContext, onParty: (() -> Unit)?) {
    val req = ctx.session.request
    val moment = momentText(req.title.title, req.season, req.episode, ctx.state.value.positionSec)
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(start = 22.dp, end = 18.dp, bottom = 18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        ClipSection(ctx, moment)
        FriendsSection(ctx, moment)
        if (onParty != null) {
            PanelHeading(tx("Watch party", "Watch party"))
            LsButton(tx("Regarder ensemble", "Watch together"), onParty, kind = LsButtonKind.Ghost)
        }
    }
}

/** Clip de 15 s, puis Partager…, Ouvrir le dossier, Copier le chemin. */
@Composable
private fun ClipSection(ctx: PanelContext, moment: String) {
    val sharer = rememberClipSharer()
    var clip by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    PanelHeading(tx("Clip de 15 s", "15 s clip"))
    LsText(tx("Les 15 dernières secondes, avec les sous-titres du fichier.", "The last 15 seconds, with the file’s subtitles."), style = Ls.type.body15.copy(fontSize = 14.sp), color = Ls.colors.muted)
    val path = clip
    if (path == null) {
        val make = {
            if (!busy) {
                busy = true
                ctx.extras.clip { r -> busy = false; r.onSuccess { clip = it }.onFailure { ctx.toast(app.laststream.core.i18n.PlayerTexts.current.clipFailed) } }
            }
        }
        LsButton(if (busy) tx("Création du clip…", "Creating the clip…") else tx("Créer le clip", "Create the clip"), make, kind = LsButtonKind.Primary)
        return
    }
    LsText(path, style = Ls.type.contLeft.copy(fontSize = 12.sp), color = Ls.colors.dim, maxLines = 2)
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        LsButton(tx("Partager…", "Share…"), { shareOrReveal(sharer, path, moment, ctx.toast) }, kind = LsButtonKind.Primary)
        LsButton(tx("Ouvrir le dossier", "Open folder"), { sharer.reveal(path) }, kind = LsButtonKind.Ghost)
        LsButton(tx("Copier le chemin", "Copy path"), { if (sharer.copy(path)) ctx.toast(tx("Chemin copié", "Path copied")) }, kind = LsButtonKind.Ghost)
    }
}

/** Feuille de partage du système ; sans elle (bureau), le dossier du clip s'ouvre. */
internal fun shareOrReveal(sharer: ClipSharer, path: String, text: String, toast: (String) -> Unit) {
    if (sharer.share(path, text)) return
    toast(tx("Partage indisponible ici : dossier ouvert.", "Sharing unavailable here: folder opened."))
    sharer.reveal(path)
}

/** Envoi du moment en message à un ami du cercle. */
@Composable
private fun FriendsSection(ctx: PanelContext, moment: String) {
    val graph = LocalAppGraph.current
    val scope = rememberCoroutineScope()
    val friends by graph.social.friends.collectAsState()
    if (friends.circle.isEmpty()) return
    PanelHeading(tx("Envoyer à un ami", "Send to a friend"))
    friends.circle.take(12).forEach { f ->
        PanelOption(f.displayName, moment, false, {
            scope.launch {
                graph.social.messages.sendMessage("dm:${f.pid}", moment)
                    .onSuccess { ctx.toast(tx("Envoyé à ${f.displayName}", "Sent to ${f.displayName}")) }
                    .onFailure { ctx.toast(tx("Message non envoyé", "Message not sent")) }
            }
        })
    }
}
