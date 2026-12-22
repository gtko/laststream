package app.laststream.core.repo

import app.laststream.core.model.AddonProbe
import app.laststream.core.model.AddonRef
import app.laststream.core.model.AddonTitle
import app.laststream.core.model.DetectedBox
import app.laststream.core.model.DownloadAction
import app.laststream.core.model.DownloadItem
import app.laststream.core.model.EntryAction
import app.laststream.core.model.HomeRow
import app.laststream.core.model.MediaServerKind
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.PlexPin
import app.laststream.core.model.SourceEntry
import app.laststream.core.model.SourceMode
import app.laststream.core.model.StorageSpace
import app.laststream.core.model.StreamSource
import app.laststream.core.model.TvList
import kotlinx.coroutines.flow.StateFlow

/** Extensions interrogées directement par l'appareil, jamais par un relais serveur. */
interface AddonReader {
    /** Interroge l'extension depuis l'appareil, sans l'ajouter : répond-elle, et en combien de temps. */
    suspend fun probeAddon(url: String): AddonProbe
    /** Fiche d'un titre d'extension sans TMDB (addonFiche.ts), lue depuis l'appareil ; null si l'extension ne la donne pas. */
    suspend fun addonTitle(ref: AddonRef): AddonTitle?
    /** Flux de l'extension pour une vidéo de ce titre, lus depuis l'appareil (jamais par un relais serveur). */
    suspend fun addonStreams(ref: AddonRef, videoId: String): List<StreamSource>
}

/**
 * Page Sources unifiée (apps/web/src/ui/settings-sources.ts) : une seule liste ordonnée, la médiathèque de l'appareil
 * (Plex, Jellyfin, Emby, débrideur) et les extensions Stremio du compte. Les jetons et clés de la médiathèque restent sur
 * l'appareil ; les extensions sont dans la configuration chiffrée du compte. Aucun flux ne passe par le serveur.
 */
interface SourceListRepository : AddonReader {
    /** Lignes dans l'ordre de priorité de la recherche de sources. */
    val entries: StateFlow<List<SourceEntry>>
    /** Playlists TV (box détectées, listes IPTV). */
    val tvLists: StateFlow<List<TvList>>
    /** Option d'accueil « Seulement ce que je possède ». */
    val ownedOnly: StateFlow<Boolean>
    /** Ce que l'appareil peut lire (extensions, médiathèque seule, rien). */
    val mode: StateFlow<SourceMode>
    /** Clés des titres possédés (`movie:550`, `tv:1399`, `imdb:tt…`) d'après les inventaires de la médiathèque. */
    val owned: StateFlow<Set<String>>

    /** Relit la configuration du compte, les manifests et l'inventaire de la médiathèque. */
    suspend fun refresh()
    /** Ajoute une extension (adresse du manifest ou lien `stremio://`) en bas de la liste. */
    suspend fun addAddon(url: String): Result<Unit>
    /** Retirer, activer, déplacer, renommer une ligne, ou afficher ses catalogues sur l'accueil. */
    suspend fun apply(key: String, action: EntryAction): Result<Unit>
    /** Connexion Plex : demande un code PIN plex.tv. */
    suspend fun startPlexLogin(): Result<PlexPin>
    /** Attend l'autorisation du code [pin] puis ajoute le serveur ; true une fois connecté, false s'il faut redemander. */
    suspend fun awaitPlexLogin(pin: PlexPin): Result<Boolean>
    /** Connexion Jellyfin ou Emby par identifiants (le mot de passe n'est envoyé qu'au serveur, jamais gardé). */
    suspend fun connectServer(kind: MediaServerKind, url: String, username: String, password: String): Result<Unit>
    /** Débrideur (`realdebrid`, `alldebrid`, `torbox`) : la clé est vérifiée auprès du service, gardée sur l'appareil. */
    suspend fun addDebrid(service: String, apiKey: String): Result<Unit>
    suspend fun setOwnedOnly(on: Boolean)
    /** Box et tuners du réseau local qui publient leurs chaînes. */
    suspend fun detectBoxes(): List<DetectedBox>
    /** Ajoute une playlist TV (lien M3U ou compte Xtream Codes). */
    suspend fun addTvList(name: String, url: String): Result<Unit>
    /** Retire une playlist TV par son identifiant. */
    suspend fun removeTvList(id: String): Result<Unit>
    /** Rangées d'accueil des catalogues d'extension dont l'accueil est activé. */
    suspend fun homeRows(): List<HomeRow>
    /** Fichiers de la médiathèque pour ce titre, rangés selon la liste (devant ou derrière les extensions). */
    suspend fun ownedStreams(request: PlayRequest): List<StreamSource>
}

/**
 * Téléchargements façon Steam (apps/web/src/downloads, ui/downloads.ts) : file, avancement, pause et reprise, lecture hors
 * ligne par le lecteur natif. Stockage local de la plateforme ; le lien du flux est retrouvé au moment de télécharger,
 * lu directement depuis l'appareil (jamais par un relais serveur), et n'est jamais enregistré.
 */
interface DownloadsRepository {
    val items: StateFlow<List<DownloadItem>>

    /** Met en file le flux [source] de [request] (déjà en file : sans effet). */
    suspend fun enqueue(request: PlayRequest, source: StreamSource): Result<Unit>
    /** Pause, reprise, suppression (fichier compris) ou place dans la file. */
    suspend fun apply(id: String, action: DownloadAction): Result<Unit>
    /** Source locale d'un téléchargement terminé pour ce titre (lecture hors ligne), null sinon. */
    fun offlineSource(request: PlayRequest): StreamSource?
    /** Espace occupé par les téléchargements et espace libre de l'appareil. */
    suspend fun space(): StorageSpace
}
