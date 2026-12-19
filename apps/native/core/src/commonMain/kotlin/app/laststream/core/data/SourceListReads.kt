package app.laststream.core.data

import app.laststream.core.api.externalText
import app.laststream.core.api.ApiClient
import app.laststream.core.model.AddonManifest
import app.laststream.core.model.AddonRef
import app.laststream.core.model.AddonRefs
import app.laststream.core.model.AddonTitle
import app.laststream.core.model.AddonStatus
import app.laststream.core.model.DetectedBox
import app.laststream.core.model.HomeRow
import app.laststream.core.model.MediaServer
import app.laststream.core.model.MediaServerKind
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.SourceEntry
import app.laststream.core.model.StreamSource
import app.laststream.core.model.TitleSummary
import app.laststream.core.sources.AddonFiches
import app.laststream.core.sources.AddonManifests
import app.laststream.core.sources.AddonMeta
import app.laststream.core.sources.AddonMetas
import app.laststream.core.sources.DeviceTarget
import app.laststream.core.sources.JellyfinApi
import app.laststream.core.sources.MediaFile
import app.laststream.core.sources.MediaLibrary
import app.laststream.core.sources.PlexApi
import app.laststream.core.sources.StreamMapper
import app.laststream.core.sources.TvBoxes
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.JsonObject

/**
 * Lectures de la page Sources, toutes depuis l'appareil et sans rien écrire : manifests des extensions, catalogues
 * d'accueil, fichiers de la médiathèque pour un titre, box du réseau local.
 */
class SourceListReads(
    private val api: ApiClient,
    private val client: MediaServerClient,
    private val store: MediaServerStore,
    /** Identifiant TMDB d'un identifiant IMDb (`find`), null si inconnu. */
    private val resolveImdb: suspend (imdb: String, type: MediaType) -> String?,
) {
    private val resolved = mutableMapOf<String, String>()
    /** Aperçus des titres d'extension sans TMDB vus dans les rangées (repris par la fiche si la route `meta` manque). */
    private val previews = mutableMapOf<AddonRef, AddonTitle>()

    /** Manifest d'une extension, avec son état : `Ok`, `Warn` (sans ressource « stream ») ou `Error`. */
    suspend fun manifest(url: String): Triple<AddonManifest?, AddonStatus, String?> {
        val manifest = AddonManifests.normalizeManifestUrl(url).ifEmpty { return Triple(null, AddonStatus.Unknown, null) }
        return runCatching { api.thirdParty(manifest, timeoutMs = MANIFEST_MS) as? JsonObject }
            .onFailure { if (it is CancellationException) throw it }
            .getOrNull()
            ?.let { AddonManifests.parse(it) }
            ?.let { Triple(it, if (it.hasStream) AddonStatus.Ok else AddonStatus.Warn, null) }
            ?: Triple(null, AddonStatus.Error, "unreachable")
    }

    /** Rangées d'accueil des catalogues `home` des extensions activées dont l'accueil est activé. */
    suspend fun homeRows(addons: List<SourceEntry.Addon>): List<HomeRow> = coroutineScope {
        addons.filter { it.enabled && it.onHome }.flatMap { a ->
            val base = AddonManifests.baseOf(a.addon.url)
            AddonMetas.homeCatalogs(a.manifest?.catalogs.orEmpty()).map { cat -> async { quiet { catalogRow(base, a.name, cat) } } }
        }.awaitAll().filterNotNull()
    }

    private suspend fun catalogRow(base: String, name: String, cat: app.laststream.core.model.AddonCatalog): HomeRow? {
        val page = api.thirdParty(AddonManifests.catalogUrl(base, cat.type, cat.id), timeoutMs = CATALOG_MS) as? JsonObject ?: return null
        val metas = AddonMetas.parsePage(page, cat.type).take(ROW_ITEMS)
        for (m in metas) {
            val imdb = m.imdb
            if (m.tmdb == null && imdb != null && imdb !in resolved) quiet { resolveImdb(imdb, m.type) }?.let { resolved[imdb] = it }
        }
        return AddonMetas.row(base, name, cat, metas.mapNotNull { AddonMetas.toTitle(it, resolved) ?: addonCard(base, cat.type, it) })
    }

    /** Carte d'un titre sans TMDB : elle ouvre la fiche d'extension (aperçu gardé pour la fiche). */
    private fun addonCard(base: String, type: String, meta: AddonMeta): TitleSummary? {
        val preview = AddonFiches.fromPreview(AddonRef(base, type, meta.id), meta)
        return AddonRefs.card(preview)?.also { previews[preview.ref] = preview }
    }

    /** Fiche d'un titre d'extension : route `meta`, sinon l'aperçu de la rangée, sinon null. */
    suspend fun addonTitle(ref: AddonRef): AddonTitle? {
        val raw = quiet { api.thirdParty(AddonFiches.metaUrl(ref), timeoutMs = CATALOG_MS) as? JsonObject }
        return AddonFiches.parse(raw, ref, previews[ref])
    }

    /** Flux de l'extension pour une vidéo de ce titre, lus depuis l'appareil (jamais par le serveur), meilleurs d'abord. */
    suspend fun addonStreams(ref: AddonRef, videoId: String, addonName: String): List<StreamSource> {
        val url = AddonFiches.streamUrl(ref, videoId)
        val raw = api.thirdParty(url, timeoutMs = CATALOG_MS) as? JsonObject ?: return emptyList()
        return StreamMapper.sort(StreamMapper.parseAddonStreams(raw, DeviceTarget(addonName, url)))
    }

    /** Fichiers de la médiathèque (serveurs activés, dans l'ordre de la liste) pour ce titre. */
    suspend fun ownedStreams(servers: List<MediaServer>, request: PlayRequest): List<StreamSource> = coroutineScope {
        val t = request.title
        val episode = if (t.type == MediaType.Series) MediaLibrary.episodeKey(request.season ?: 1, request.episode ?: 1) else null
        servers.filter { it.enabled }.mapIndexed { rank, server ->
            async {
                val title = MediaLibrary.find(store.index(server.id), t.type, t.id, t.imdbId) ?: return@async emptyList()
                quiet { filesOf(server, title, episode) }.orEmpty().map { f -> MediaLibrary.toStream(server, f, urlOf(server, f), rank) }
            }
        }.awaitAll().flatten()
    }

    private suspend fun filesOf(server: MediaServer, title: app.laststream.core.sources.IndexedTitle, episode: String?): List<MediaFile> = when (server.kind) {
        MediaServerKind.Plex -> client.plexFiles(server, title, episode)
        MediaServerKind.Jellyfin, MediaServerKind.Emby -> client.jellyfinFiles(server, title, episode)
        else -> emptyList()
    }

    private fun urlOf(server: MediaServer, f: MediaFile): String =
        if (server.kind == MediaServerKind.Plex) PlexApi.streamUrl(server.url, server.token, f) else JellyfinApi.streamUrl(server.kind, server.url, server.token, f)

    /** Box connues interrogées en parallèle ; une box absente donne 0 chaîne. */
    suspend fun detectBoxes(): List<DetectedBox> = coroutineScope {
        TvBoxes.CANDIDATES.map { c -> async { DetectedBox(c.model, c.url, quiet { TvBoxes.countChannels(api.externalText(c.url, BOX_MS)) } ?: 0) } }.awaitAll()
    }

    /** Chaînes d'une playlist, null si elle ne répond pas. */
    suspend fun playlistChannels(url: String): Int? = quiet { TvBoxes.countChannels(api.externalText(url, PLAYLIST_MS)) }

    private suspend fun <T> quiet(block: suspend () -> T): T? =
        runCatching { block() }.onFailure { if (it is CancellationException) throw it }.getOrNull()

    companion object {
        const val MANIFEST_MS = 8_000L
        const val CATALOG_MS = 10_000L
        const val BOX_MS = 4_000L
        const val PLAYLIST_MS = 20_000L
        const val ROW_ITEMS = 20
    }
}
