package app.laststream.ui.screens.sources

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.SourcesText
import app.laststream.core.model.MediaServer
import app.laststream.core.model.MediaServerCatalog
import app.laststream.core.model.MediaServerDraft
import app.laststream.core.model.MediaServerKind
import app.laststream.core.model.MediaServerProbeResult
import app.laststream.core.model.MediaServerProbeStatus
import app.laststream.core.model.MediaServerSpec
import app.laststream.core.repo.Settings
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsDialog
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.settings.SettingsCard
import kotlinx.coroutines.launch
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json

private const val MEDIA_SERVERS_KEY = "ls.mediaServers.v1"
private const val MEDIA_INDEX_PREFIX = "ls.mediaIndex."
private val MEDIA_JSON = Json { ignoreUnknownKeys = true; encodeDefaults = false }

private fun l10n(en: Boolean, fr: String, enText: String): String = if (en) enText else fr

internal fun readStoredServers(settings: Settings): List<MediaServer> =
    runCatching { settings.get(MEDIA_SERVERS_KEY)?.let { MEDIA_JSON.decodeFromString(ListSerializer(MediaServer.serializer()), it) } }
        .getOrNull().orEmpty()

internal fun writeStoredServers(settings: Settings, servers: List<MediaServer>) {
    settings.set(MEDIA_SERVERS_KEY, MEDIA_JSON.encodeToString(ListSerializer(MediaServer.serializer()), servers))
}

/** Traduit un code d'erreur de validation de serveur multimédia local. */
internal fun mediaServerErrorLabel(code: String, en: Boolean): String = when (code) {
    "missing_url" -> l10n(en, "L’adresse du serveur est requise.", "Server address is required.")
    "invalid_url" -> l10n(en, "Adresse du serveur invalide.", "Invalid server address.")
    "missing_path" -> l10n(en, "Le chemin du dossier local est requis.", "Local folder path is required.")
    "missing_token" -> l10n(en, "Le jeton d’accès est requis.", "Access token is required.")
    "missing_credentials" -> l10n(en, "L’identifiant est requis.", "Username is required.")
    else -> code
}

/**
 * Section « Serveurs multimédias locaux » (réf. apps/web/src/mediaServers) : Plex, Jellyfin, Kodi, WebDAV, FTP et
 * Dossier local. Ajout, édition, test de connexion avec latence et nombre de titres, suppression.
 */
@Composable
fun MediaServersSection(
    settings: Settings = LocalAppGraph.current.settings,
    onProbe: suspend (MediaServer) -> MediaServerProbeResult = { MediaServerCatalog.localProbe(it) },
    onChanged: () -> Unit = {},
) {
    val en = SourcesText.current.en
    val scope = rememberCoroutineScope()
    var servers by remember(settings) { mutableStateOf(readStoredServers(settings).filter { it.kind != MediaServerKind.Debrid }) }
    val probes = remember { mutableStateMapOf<String, MediaServerProbeResult>() }
    var editing by remember { mutableStateOf<MediaServerDraft?>(null) }

    fun persist(next: List<MediaServer>) {
        val debrids = readStoredServers(settings).filter { it.kind == MediaServerKind.Debrid }
        writeStoredServers(settings, next + debrids)
        servers = next
        onChanged()
    }

    SettingsCard(
        l10n(en, "Serveurs multimédias locaux", "Local media servers"),
        l10n(en, "Plex, Jellyfin, Kodi, WebDAV, FTP ou dossier local — tout reste sur cet appareil.", "Plex, Jellyfin, Kodi, WebDAV, FTP or local folder — stays on this device."),
    ) {
        MediaServerAddBar { kind -> editing = MediaServerDraft(kind = kind) }
        MediaServersList(
            en = en,
            servers = servers,
            probes = probes,
            onTest = { srv ->
                probes[srv.id] = MediaServerProbeResult(MediaServerProbeStatus.Checking)
                scope.launch { probes[srv.id] = onProbe(srv) }
            },
            onEdit = { editing = MediaServerCatalog.fromMediaServer(it) },
            onRemove = { srv ->
                settings.set(MEDIA_INDEX_PREFIX + srv.id, null)
                probes.remove(srv.id)
                persist(servers.filterNot { it.id == srv.id })
            },
        )
    }

    MediaServerEditorDialog(
        draft = editing,
        en = en,
        onProbe = onProbe,
        onSave = { validDraft ->
            val existing = servers.firstOrNull { it.id == validDraft.id }
            val srv = MediaServerCatalog.toMediaServer(validDraft, "srv-${servers.size + 1}", existing?.addedAt ?: 0L, existing?.titles)
            val updated = if (existing != null) servers.map { if (it.id == srv.id) srv else it } else servers + srv
            persist(updated)
            editing = null
        },
        onDismiss = { editing = null },
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MediaServerAddBar(onAdd: (MediaServerKind) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (kind in MediaServerCatalog.LOCAL_KINDS) {
            LsButton("+ ${MediaServerCatalog.specOf(kind).defaultName}", { onAdd(kind) }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        }
    }
}

@Composable
private fun MediaServersList(
    en: Boolean,
    servers: List<MediaServer>,
    probes: Map<String, MediaServerProbeResult>,
    onTest: (MediaServer) -> Unit,
    onEdit: (MediaServer) -> Unit,
    onRemove: (MediaServer) -> Unit,
) {
    if (servers.isEmpty()) {
        LsText(l10n(en, "Aucun serveur multimédia local configuré.", "No local media server configured yet."), style = Ls.type.meta.copy(fontSize = 13.sp), color = Ls.colors.dim)
        return
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (srv in servers) {
            MediaServerCardRow(en, srv, probes[srv.id] ?: MediaServerProbeResult(), { onTest(srv) }, { onEdit(srv) }, { onRemove(srv) })
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MediaServerCardRow(
    en: Boolean,
    server: MediaServer,
    probe: MediaServerProbeResult,
    onTest: () -> Unit,
    onEdit: () -> Unit,
    onRemove: () -> Unit,
) {
    val colors = Ls.colors
    val shape = RoundedCornerShape(10.dp)
    val statusColor = when (probe.status) {
        MediaServerProbeStatus.Online -> colors.accent
        MediaServerProbeStatus.Offline -> colors.dangerText
        else -> colors.dim
    }
    Column(
        Modifier.fillMaxWidth().clip(shape).background(colors.surface2).border(1.dp, colors.line2, shape).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
            Column(Modifier.weight(1f)) {
                LsText(server.name, style = Ls.type.body15.copy(fontWeight = FontWeight.Bold))
                LsText("${server.kind.label} · ${server.url}", style = Ls.type.meta.copy(fontSize = 12.sp), color = colors.muted, maxLines = 1)
            }
            LsText(MediaServerCatalog.statusSummary(probe, en), style = Ls.type.meta.copy(fontSize = 12.sp, fontWeight = FontWeight.SemiBold), color = statusColor)
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            LsButton(l10n(en, "Tester", "Test"), onTest, kind = LsButtonKind.Ghost, size = LsButtonSize.Small, enabled = probe.status != MediaServerProbeStatus.Checking)
            LsButton(l10n(en, "Modifier", "Edit"), onEdit, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
            LsButton(l10n(en, "Retirer", "Remove"), onRemove, kind = LsButtonKind.Outline, size = LsButtonSize.Small)
        }
    }
}

@Composable
private fun MediaServerEditorDialog(
    draft: MediaServerDraft?,
    en: Boolean,
    onProbe: suspend (MediaServer) -> MediaServerProbeResult,
    onSave: (MediaServerDraft) -> Unit,
    onDismiss: () -> Unit,
) {
    val isEdit = !draft?.id.isNullOrEmpty()
    val title = if (isEdit) l10n(en, "Modifier le serveur", "Edit media server") else l10n(en, "Ajouter un serveur multimédia", "Add media server")
    LsDialog(draft != null, onDismiss, title = title, maxWidth = 520.dp) {
        if (draft != null) MediaServerEditorBody(draft, en, onProbe, onSave, onDismiss)
    }
}

private class EditorFields(
    val name: TextFieldState,
    val url: TextFieldState,
    val user: TextFieldState,
    val secret: TextFieldState,
    val localPath: TextFieldState,
) {
    fun toDraft(id: String, kind: MediaServerKind) = MediaServerDraft(
        id = id,
        kind = kind,
        name = name.text.toString(),
        url = url.text.toString(),
        username = user.text.toString(),
        secret = secret.text.toString(),
        localPath = localPath.text.toString(),
    )
}

@Composable
private fun MediaServerEditorBody(
    initial: MediaServerDraft,
    en: Boolean,
    onProbe: suspend (MediaServer) -> MediaServerProbeResult,
    onSave: (MediaServerDraft) -> Unit,
    onDismiss: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var kind by remember(initial) { mutableStateOf(initial.kind) }
    val fields = EditorFields(
        rememberTextFieldState(initial.name),
        rememberTextFieldState(initial.url),
        rememberTextFieldState(initial.username),
        rememberTextFieldState(initial.secret),
        rememberTextFieldState(initial.localPath),
    )
    var error by remember(initial) { mutableStateOf<String?>(null) }
    var probe by remember(initial) { mutableStateOf(MediaServerProbeResult()) }
    val spec = MediaServerCatalog.specOf(kind)

    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (initial.id.isEmpty()) ServerKindChips(kind) { kind = it; error = null }
        ServerFormInputs(en, spec, fields)
        if (probe.status != MediaServerProbeStatus.Idle) {
            LsText(MediaServerCatalog.statusSummary(probe, en), style = Ls.type.meta.copy(fontSize = 13.sp), color = Ls.colors.accent)
        }
        error?.let { LsText(it, style = Ls.type.bodySmall.copy(fontSize = 13.sp), color = Ls.colors.dangerText) }
        EditorFooterRow(
            en = en,
            onTest = {
                val d = fields.toDraft(initial.id, kind)
                val v = MediaServerCatalog.validate(d)
                if (v != null) { error = mediaServerErrorLabel(v, en); return@EditorFooterRow }
                error = null
                probe = MediaServerProbeResult(MediaServerProbeStatus.Checking)
                scope.launch { probe = onProbe(MediaServerCatalog.toMediaServer(d, "probe", 0L)) }
            },
            onCancel = onDismiss,
            onSave = {
                val d = fields.toDraft(initial.id, kind)
                val v = MediaServerCatalog.validate(d)
                if (v != null) { error = mediaServerErrorLabel(v, en); return@EditorFooterRow }
                onSave(d)
            },
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ServerKindChips(selected: MediaServerKind, onSelect: (MediaServerKind) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        for (k in MediaServerCatalog.LOCAL_KINDS) {
            LsButton(MediaServerCatalog.specOf(k).defaultName, { onSelect(k) }, kind = if (k == selected) LsButtonKind.Primary else LsButtonKind.Ghost, size = LsButtonSize.Small)
        }
    }
}

@Composable
private fun ServerFormInputs(en: Boolean, spec: MediaServerSpec, fields: EditorFields) {
    SourceField(l10n(en, "Nom affiché", "Display name"), fields.name, placeholder = spec.defaultName)
    if (spec.needsUrl) SourceField(l10n(en, "Adresse du serveur", "Server URL"), fields.url, placeholder = spec.urlPlaceholder)
    if (spec.needsPath) SourceField(l10n(en, "Chemin du dossier local", "Local folder path"), fields.localPath, placeholder = spec.urlPlaceholder)
    if (spec.usesToken) SourceField(l10n(en, "Jeton d’accès", "Access token"), fields.secret, secret = true)
    if (spec.usesCredentials) {
        SourceField(l10n(en, "Identifiant", "Username"), fields.user)
        SourceField(l10n(en, "Mot de passe / Jeton", "Password / Token"), fields.secret, secret = true)
    }
}

@Composable
private fun EditorFooterRow(en: Boolean, onTest: () -> Unit, onCancel: () -> Unit, onSave: () -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
        LsButton(l10n(en, "Tester la connexion", "Test connection"), onTest, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        LsButton(l10n(en, "Annuler", "Cancel"), onCancel, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        LsButton(l10n(en, "Enregistrer", "Save"), onSave, size = LsButtonSize.Small)
    }
}
