package app.laststream.ui.screens.sources

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.SourcesText
import app.laststream.core.model.MediaServerKind
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.PlexPin
import app.laststream.core.model.StreamSource
import app.laststream.core.model.TitleSummary
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.player.SourceHandoff
import kotlinx.coroutines.launch

/** Formulaire de connexion : champs, message d'erreur, bouton (désactivé pendant l'envoi). */
@Composable
private fun ConnectForm(lead: String, label: String, busy: Boolean, error: String?, submit: () -> Unit, fields: @Composable ColumnScope.() -> Unit) {
    val t = SourcesText.current
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Lead(lead)
        fields()
        if (error != null) LsText(error, style = Ls.type.bodySmall.copy(fontSize = 14.sp), color = Ls.colors.dangerText)
        LsButton(if (busy) t.connecting else label, submit, Modifier.fillMaxWidth(), enabled = !busy)
    }
}

/** Envoi d'un formulaire : occupé pendant l'appel, message d'erreur traduit, fermeture et confirmation au succès. */
private class Submit(private val reorder: ReorderState, private val close: () -> Unit) {
    var busy by mutableStateOf(false)
    var error by mutableStateOf<String?>(null)

    fun send(done: String, action: suspend () -> Result<Unit>) {
        if (busy) return
        busy = true
        error = null
        reorder.scope.launch {
            action().onSuccess { reorder.toast.show(done); close() }.onFailure { error = SourcesText.current.error(it.message) }
            busy = false
        }
    }
}

@Composable
internal fun AddonConnect(reorder: ReorderState, close: () -> Unit) {
    val t = SourcesText.current
    val repo = LocalAppGraph.current.sourceList
    val url = rememberTextFieldState()
    val s = remember { Submit(reorder, close) }
    val go = { s.send(t.saved) { repo.addAddon(url.text.toString()) } }
    ConnectForm(t.addonUrlLead, t.addList, s.busy, s.error, go) {
        SourceField(t.addonUrl, url, placeholder = t.addonUrlHint, onDone = go)
    }
}

@Composable
internal fun ServerConnect(id: String, reorder: ReorderState, close: () -> Unit) {
    val t = SourcesText.current
    val repo = LocalAppGraph.current.sourceList
    val url = rememberTextFieldState()
    val user = rememberTextFieldState()
    val password = rememberTextFieldState()
    val s = remember { Submit(reorder, close) }
    val kind = if (id == "emby") MediaServerKind.Emby else MediaServerKind.Jellyfin
    val go = { s.send(t.connected) { repo.connectServer(kind, url.text.toString(), user.text.toString(), password.text.toString()) } }
    ConnectForm(t.passwordLead, t.connect, s.busy, s.error, go) {
        SourceField(t.serverUrl, url, placeholder = t.serverUrlHint)
        SourceField(t.username, user)
        SourceField(t.password, password, secret = true, onDone = go)
    }
}

@Composable
internal fun DebridConnect(id: String, reorder: ReorderState, close: () -> Unit) {
    val t = SourcesText.current
    val repo = LocalAppGraph.current.sourceList
    val key = rememberTextFieldState()
    val s = remember { Submit(reorder, close) }
    val go = { s.send(t.connected) { repo.addDebrid(id, key.text.toString()) } }
    ConnectForm(t.apiKeyLead, t.connect, s.busy, s.error, go) {
        SourceField(t.apiKey, key, secret = true, onDone = go)
    }
}

@Composable
internal fun IptvConnect(reorder: ReorderState, close: () -> Unit) {
    val t = SourcesText.current
    val repo = LocalAppGraph.current.sourceList
    val name = rememberTextFieldState()
    val url = rememberTextFieldState()
    val s = remember { Submit(reorder, close) }
    val go = { s.send(t.saved) { repo.addTvList(name.text.toString(), url.text.toString()) } }
    ConnectForm(t.onYourNetworkLead, t.addList, s.busy, s.error, go) {
        SourceField(t.name, name)
        SourceField(t.iptvUrl, url, placeholder = "http://…/playlist.m3u", onDone = go)
    }
}

/** Lien direct : la vidéo part tout de suite dans le lecteur natif, sans rien enregistrer. */
@Composable
internal fun LinkConnect(close: () -> Unit) {
    val t = SourcesText.current
    val nav = LocalNavigator.current
    val url = rememberTextFieldState()
    var error by remember { mutableStateOf<String?>(null) }
    val go = {
        val link = url.text.toString().trim()
        if (!Regex("^https?://\\S+$", RegexOption.IGNORE_CASE).matches(link)) error = t.error("invalid_url") else {
            val request = linkRequest(link)
            SourceHandoff.put(request, listOf(StreamSource("link", request.title.title, link, t.linkOrigin)), "link")
            close()
            nav.go(Route.Player(request))
        }
    }
    ConnectForm(t.directLinkLead, t.play, false, error, go) {
        SourceField(t.linkOrigin, url, placeholder = "https://…/video.mp4", onDone = go)
    }
}

/** Demande de lecture d'un lien : le nom du fichier sert de titre. */
internal fun linkRequest(link: String): PlayRequest {
    val name = link.substringBefore('?').substringAfterLast('/').ifBlank { link }
    return PlayRequest(TitleSummary("link:$link", MediaType.Movie, name))
}

/** Plex : code PIN plex.tv, page d'autorisation, puis attente de l'accord (jusqu'à 5 minutes). */
@Composable
internal fun PlexConnect(reorder: ReorderState, close: () -> Unit) {
    val t = SourcesText.current
    val repo = LocalAppGraph.current.sourceList
    val uri = LocalUriHandler.current
    var pin by remember { mutableStateOf<PlexPin?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableStateOf(0) }
    LaunchedEffect(attempt) {
        error = null
        val p = repo.startPlexLogin().getOrElse { error = t.error(it.message); return@LaunchedEffect }
        pin = p
        repo.awaitPlexLogin(p)
            .onSuccess { ok -> if (ok) { reorder.toast.show(t.connected); close() } else error = t.plexExpired }
            .onFailure { error = t.error(it.message) }
    }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Lead(t.plexLead)
        val p = pin
        if (p != null) {
            LsText(p.code, style = Ls.type.pageTitle.copy(fontSize = 40.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 6.sp), color = Ls.colors.text)
            LsText(t.plexCode(p.code), style = Ls.type.bodySmall.copy(fontSize = 14.sp), color = Ls.colors.muted)
            LsButton(t.plexOpen, { runCatching { uri.openUri(p.authUrl) } }, Modifier.fillMaxWidth())
        }
        if (error != null) {
            LsText(error!!, style = Ls.type.bodySmall.copy(fontSize = 14.sp), color = Ls.colors.dangerText)
            LsButton(t.retry, { attempt++ }, Modifier.fillMaxWidth(), kind = LsButtonKind.Ghost)
        } else LsText(t.plexWaiting, style = Ls.type.meta.copy(fontSize = 13.sp), color = Ls.colors.dim)
    }
}
