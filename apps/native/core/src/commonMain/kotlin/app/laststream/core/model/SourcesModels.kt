package app.laststream.core.model

import kotlinx.serialization.Serializable

// Page Sources unifiée (apps/web/src/ui/settings-sources.ts, mediaServers/types.ts) : la médiathèque de l'appareil
// (Plex, Jellyfin, Emby, dossiers, débrideur) et les extensions Stremio du compte, dans une seule liste ordonnée.

/** Genre de serveur de médias (mediaServers/types.ts `MediaServerKind`). */
@Serializable
enum class MediaServerKind(val label: String) {
    Plex("Plex"), Jellyfin("Jellyfin"), Emby("Emby"), Folder("Dossier"), WebDav("WebDAV"), Debrid("Débrideur"), Kodi("Kodi"), Ftp("FTP")
}

/**
 * Serveur de médias réglé sur cet appareil (jamais envoyé à Laststream : un jeton donne accès à toute la médiathèque).
 * [token] : jeton Plex, AccessToken Jellyfin/Emby ou clé d'API du débrideur ; [userId] : utilisateur Jellyfin/Emby ;
 * [uris] : adresses Plex dans l'ordre d'essai ; [debrid] : `realdebrid`, `alldebrid` ou `torbox`.
 */
@Serializable
data class MediaServer(
    val id: String,
    val kind: MediaServerKind,
    val name: String,
    val url: String = "",
    val token: String = "",
    val userId: String? = null,
    val uris: List<String> = emptyList(),
    val debrid: String? = null,
    val enabled: Boolean = true,
    val addedAt: Long = 0,
    /** Rangé sous une extension : ses fichiers passent après ceux des extensions. */
    val afterAddons: Boolean = false,
    /** Titres lus dans sa bibliothèque au dernier inventaire, null s'il n'a jamais été lu. */
    val titles: Int? = null,
)

/** Extension Stremio (ou ancienne source Torznab, [legacy]) de la configuration du compte. [key] : adresse du manifest. */
@Serializable
data class AddonSource(
    val key: String,
    val name: String,
    val url: String,
    val enabled: Boolean = true,
    val legacy: Boolean = false,
)

/** Où afficher un catalogue d'extension (addonCatalog.ts `CatalogDisplay`). */
@Serializable
enum class CatalogDisplay { Home, SearchOnly, Hidden }

@Serializable
data class AddonCatalog(val type: String, val id: String, val name: String, val display: CatalogDisplay = CatalogDisplay.Home)

/** Ce que dit le manifest d'une extension (settings-sources.ts `manifestInfo`). */
@Serializable
data class AddonManifest(
    val name: String = "",
    val version: String = "",
    val description: String = "",
    val logo: String = "",
    val types: List<String> = emptyList(),
    val hasStream: Boolean = false,
    val configurable: Boolean = false,
    val catalogs: List<AddonCatalog> = emptyList(),
    val idPrefixes: List<String> = emptyList(),
)

/** Pastille d'état d'une extension : `unk`, `load`, `ok`, `warn` (sans ressource « stream »), `ko`. */
@Serializable
enum class AddonStatus { Unknown, Loading, Ok, Warn, Error }

/** Essai d'une extension depuis l'appareil : son état et le temps de réponse de son manifest, null si elle ne répond pas. */
data class AddonProbe(val status: AddonStatus, val latencyMs: Int? = null)

/** Une ligne de la liste unique des sources. [key] : `m:<id>` (médiathèque) ou `a:<adresse>` (extension). */
sealed interface SourceEntry {
    val key: String
    val name: String
    val enabled: Boolean

    data class Media(val server: MediaServer) : SourceEntry {
        override val key: String get() = "m:" + server.id
        override val name: String get() = server.name
        override val enabled: Boolean get() = server.enabled
    }

    data class Addon(
        val addon: AddonSource,
        val manifest: AddonManifest? = null,
        val status: AddonStatus = AddonStatus.Unknown,
        val error: String? = null,
        /** Ses catalogues s'affichent sur l'accueil (registre local de l'appareil). */
        val onHome: Boolean = false,
    ) : SourceEntry {
        override val key: String get() = "a:" + addon.key
        override val name: String get() = addon.name.ifBlank { manifest?.name.orEmpty() }
        override val enabled: Boolean get() = addon.enabled
    }
}

/** Action sur une ligne de la liste des sources. */
sealed interface EntryAction {
    data object Remove : EntryAction
    data class Enable(val on: Boolean) : EntryAction
    /** Déplace la ligne à l'index [to] de la liste unique. */
    data class Move(val to: Int) : EntryAction
    data class HomeCatalogs(val on: Boolean) : EntryAction
    data class Rename(val name: String) : EntryAction
}

/**
 * Ce que l'appareil peut lire (mediaServers/presence.ts) : `Open` (au moins une extension), `Owned` (seulement la
 * médiathèque : on ne lit que ce qu'elle a), `None` (aucune source : « Lecture » laisse la place à la bande-annonce).
 */
@Serializable
enum class SourceMode { Open, Owned, None }

/** Code PIN plex.tv : l'utilisateur ouvre [authUrl] (ou saisit [code] sur plex.tv/link) pour autoriser Laststream. */
@Serializable
data class PlexPin(val id: Long, val code: String, val authUrl: String)

/** Box ou tuner du réseau local qui publie une playlist M3U (data/tvDetect.ts). */
@Serializable
enum class BoxModel { Freebox, HdHomeRun, FritzBox }

/** Box trouvée (ou non) sur le réseau : [channels] chaînes lues, 0 si rien n'a répondu. */
@Serializable
data class DetectedBox(val model: BoxModel, val url: String, val channels: Int)

/** Playlist TV (box détectée ou liste IPTV collée), gardée sur l'appareil. */
@Serializable
data class TvList(val id: String, val name: String, val url: String, val enabled: Boolean = true, val channels: Int = 0, val box: BoxModel? = null)
