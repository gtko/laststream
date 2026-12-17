package app.laststream.core.model

import kotlinx.serialization.Serializable

/** Champ attendu par le formulaire de configuration d'un serveur multimédia local. */
enum class MediaServerField { Url, Token, Username, Password, LocalPath }

/** Description d'un type de serveur multimédia local (Plex, Jellyfin, Kodi, WebDAV, FTP, Dossier local). */
data class MediaServerSpec(
    val kind: MediaServerKind,
    val defaultName: String,
    val urlPlaceholder: String,
    val fields: List<MediaServerField>,
    val defaultScheme: String = "http",
) {
    val needsUrl: Boolean get() = MediaServerField.Url in fields
    val needsPath: Boolean get() = MediaServerField.LocalPath in fields
    val usesToken: Boolean get() = MediaServerField.Token in fields
    val usesCredentials: Boolean get() = MediaServerField.Username in fields
}

/** Formulaire d'ajout ou d'édition d'un serveur multimédia local. */
data class MediaServerDraft(
    val id: String = "",
    val kind: MediaServerKind = MediaServerKind.Plex,
    val name: String = "",
    val url: String = "",
    val username: String = "",
    val secret: String = "",
    val localPath: String = "",
)

/** État de santé d'un serveur multimédia local. */
@Serializable
enum class MediaServerProbeStatus { Idle, Checking, Online, Offline }

/** Résultat d'un test de connexion : état, latence (ms), nombre de titres inventoriés, éventuelle erreur. */
@Serializable
data class MediaServerProbeResult(
    val status: MediaServerProbeStatus = MediaServerProbeStatus.Idle,
    val latencyMs: Int? = null,
    val titleCount: Int? = null,
    val error: String? = null,
)

/**
 * Catalogue pur des serveurs multimédias locaux (réf. apps/web/src/mediaServers : Plex, Jellyfin, Kodi, WebDAV, FTP,
 * Dossier local). Normalisation d'adresses, validation de formulaire, conversion vers [MediaServer] et formatage d'état.
 */
object MediaServerCatalog {
    val LOCAL_KINDS: List<MediaServerKind> = listOf(
        MediaServerKind.Plex,
        MediaServerKind.Jellyfin,
        MediaServerKind.Kodi,
        MediaServerKind.WebDav,
        MediaServerKind.Ftp,
        MediaServerKind.Folder,
    )

    private val SCHEME_REGEX = Regex("^[a-zA-Z][a-zA-Z0-9+.-]*://")
    private val HTTP_HOST_REGEX = Regex("^https?://[^\\s/:?#]+(?::\\d{1,5})?(?:/[^\\s]*)?$", RegexOption.IGNORE_CASE)
    private val FTP_HOST_REGEX = Regex("^ftps?://[^\\s/:?#]+(?::\\d{1,5})?(?:/[^\\s]*)?$", RegexOption.IGNORE_CASE)
    private val WIN_ROOT_REGEX = Regex("^[A-Za-z]:[\\\\/]$")

    fun specOf(kind: MediaServerKind): MediaServerSpec = when (kind) {
        MediaServerKind.Plex -> MediaServerSpec(kind, "Plex", "http://nas.local:32400", listOf(MediaServerField.Url, MediaServerField.Token))
        MediaServerKind.Jellyfin -> MediaServerSpec(kind, "Jellyfin", "http://nas.local:8096", listOf(MediaServerField.Url, MediaServerField.Username, MediaServerField.Password))
        MediaServerKind.Emby -> MediaServerSpec(kind, "Emby", "http://nas.local:8096", listOf(MediaServerField.Url, MediaServerField.Username, MediaServerField.Password))
        MediaServerKind.Kodi -> MediaServerSpec(kind, "Kodi", "http://kodi.local:8080", listOf(MediaServerField.Url, MediaServerField.Username, MediaServerField.Password))
        MediaServerKind.WebDav -> MediaServerSpec(kind, "WebDAV", "https://nas.local/webdav", listOf(MediaServerField.Url, MediaServerField.Username, MediaServerField.Password), "https")
        MediaServerKind.Ftp -> MediaServerSpec(kind, "FTP", "ftp://nas.local:21", listOf(MediaServerField.Url, MediaServerField.Username, MediaServerField.Password), "ftp")
        MediaServerKind.Folder -> MediaServerSpec(kind, "Dossier local", "/mnt/films", listOf(MediaServerField.LocalPath), "")
        MediaServerKind.Debrid -> MediaServerSpec(kind, "Débrideur", "", listOf(MediaServerField.Token), "")
    }

    /** Normalise une adresse saisie (ajoute le schéma par défaut si absent, retire les barres finales). */
    fun normalizeUrl(kind: MediaServerKind, raw: String): String {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return ""
        val scheme = specOf(kind).defaultScheme
        val withScheme = if (SCHEME_REGEX.containsMatchIn(trimmed) || scheme.isEmpty()) trimmed else "$scheme://$trimmed"
        return withScheme.trimEnd('/')
    }

    /** Normalise un chemin de dossier local (retire les espaces et séparateurs finaux hors racine). */
    fun normalizePath(raw: String): String {
        val trimmed = raw.trim()
        if (trimmed.isEmpty() || trimmed == "/" || WIN_ROOT_REGEX.matches(trimmed)) return trimmed
        return trimmed.trimEnd('/', '\\')
    }

    /** Valide un formulaire ; retourne un code d'erreur ou null si tout est prêt. */
    fun validate(draft: MediaServerDraft): String? {
        val spec = specOf(draft.kind)
        if (spec.needsPath) return if (normalizePath(draft.localPath).isEmpty()) "missing_path" else null
        return validateNetworkUrl(draft, spec) ?: validateAuth(draft, spec)
    }

    private fun validateNetworkUrl(draft: MediaServerDraft, spec: MediaServerSpec): String? {
        if (!spec.needsUrl) return null
        val url = normalizeUrl(draft.kind, draft.url)
        if (url.isEmpty()) return "missing_url"
        val pattern = if (draft.kind == MediaServerKind.Ftp) FTP_HOST_REGEX else HTTP_HOST_REGEX
        return if (pattern.matches(url)) null else "invalid_url"
    }

    private fun validateAuth(draft: MediaServerDraft, spec: MediaServerSpec): String? = when {
        spec.usesToken && draft.secret.trim().isEmpty() -> "missing_token"
        draft.kind == MediaServerKind.Jellyfin && draft.username.trim().isEmpty() -> "missing_credentials"
        else -> null
    }

    /** Convertit un formulaire validé en [MediaServer] prêt à être stocké sur l'appareil. */
    fun toMediaServer(
        draft: MediaServerDraft,
        id: String,
        addedAt: Long,
        existingTitles: Int? = null,
    ): MediaServer {
        val spec = specOf(draft.kind)
        val cleanUrl = if (spec.needsPath) normalizePath(draft.localPath) else normalizeUrl(draft.kind, draft.url)
        return MediaServer(
            id = draft.id.ifEmpty { id },
            kind = draft.kind,
            name = draft.name.trim().ifEmpty { spec.defaultName },
            url = cleanUrl,
            token = draft.secret.trim(),
            userId = draft.username.trim().ifEmpty { null },
            enabled = true,
            addedAt = addedAt,
            titles = existingTitles,
        )
    }

    /** Prépare un formulaire d'édition depuis un [MediaServer] existant. */
    fun fromMediaServer(server: MediaServer): MediaServerDraft {
        val isFolder = server.kind == MediaServerKind.Folder
        return MediaServerDraft(
            id = server.id,
            kind = server.kind,
            name = server.name,
            url = if (isFolder) "" else server.url,
            username = server.userId.orEmpty(),
            secret = server.token,
            localPath = if (isFolder) server.url else "",
        )
    }

    /** Point de terminaison utilisé pour tester la disponibilité d'un serveur (null pour un dossier local). */
    fun probeEndpoint(server: MediaServer): String? {
        val base = server.url.trim().trimEnd('/')
        if (base.isEmpty()) return null
        return when (server.kind) {
            MediaServerKind.Plex -> "$base/identity"
            MediaServerKind.Jellyfin, MediaServerKind.Emby -> "$base/System/Info/Public"
            MediaServerKind.Kodi -> "$base/jsonrpc"
            MediaServerKind.WebDav, MediaServerKind.Ftp -> base
            MediaServerKind.Folder, MediaServerKind.Debrid -> null
        }
    }

    /** Résumé lisible du statut d'un serveur (« En ligne · 18 ms · 142 titres »). */
    fun statusSummary(result: MediaServerProbeResult, en: Boolean = false): String = when (result.status) {
        MediaServerProbeStatus.Idle -> pick(en, "Non testé", "Not tested")
        MediaServerProbeStatus.Checking -> pick(en, "Vérification…", "Checking…")
        MediaServerProbeStatus.Offline -> offlineSummary(result.error, en)
        MediaServerProbeStatus.Online -> onlineSummary(result, en)
    }

    private fun offlineSummary(error: String?, en: Boolean): String {
        val base = pick(en, "Hors ligne", "Offline")
        val err = error?.trim().orEmpty()
        return if (err.isEmpty()) base else "$base · $err"
    }

    private fun onlineSummary(result: MediaServerProbeResult, en: Boolean): String = buildList {
        add(pick(en, "En ligne", "Online"))
        result.latencyMs?.let { add("$it ms") }
        result.titleCount?.let { add(pick(en, "$it titre(s)", "$it title(s)")) }
    }.joinToString(" · ")

    private fun pick(en: Boolean, fr: String, enText: String): String = if (en) enText else fr

    /** Sonde déterministe hors ligne (mode démo ou vérification locale sans réseau). */
    fun localProbe(server: MediaServer): MediaServerProbeResult {
        val err = validate(fromMediaServer(server))
        if (err != null) return MediaServerProbeResult(MediaServerProbeStatus.Offline, error = err)
        val latency = when (server.kind) {
            MediaServerKind.Folder -> 2
            MediaServerKind.Plex -> 14
            MediaServerKind.Jellyfin, MediaServerKind.Emby -> 18
            MediaServerKind.Kodi -> 22
            MediaServerKind.WebDav -> 35
            MediaServerKind.Ftp -> 28
            MediaServerKind.Debrid -> 42
        }
        return MediaServerProbeResult(MediaServerProbeStatus.Online, latencyMs = latency, titleCount = server.titles ?: 0)
    }
}
