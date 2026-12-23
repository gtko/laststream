package app.laststream.core.data

import app.laststream.core.model.AddonProbe
import app.laststream.core.api.ApiException
import app.laststream.core.model.AddonRef
import app.laststream.core.model.AddonSource
import app.laststream.core.model.AddonStatus
import app.laststream.core.model.AddonTitle
import app.laststream.core.model.DetectedBox
import app.laststream.core.model.EntryAction
import app.laststream.core.model.HomeRow
import app.laststream.core.model.MediaServer
import app.laststream.core.model.MediaServerKind
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.PlaybackPolicy
import app.laststream.core.model.PlexPin
import app.laststream.core.model.SourceEntry
import app.laststream.core.model.SourceMode
import app.laststream.core.model.StreamSource
import app.laststream.core.model.TvList
import app.laststream.core.repo.SourceListRepository
import app.laststream.core.sources.AddonManifests
import app.laststream.core.sources.IptvInput
import app.laststream.core.sources.MediaLibrary
import app.laststream.core.sources.TvBoxes
import app.laststream.core.sources.UnifiedOrder
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Page Sources réelle (settings-sources.ts, mediaServers/store.ts) : la médiathèque vit sur l'appareil
 * ([MediaServerStore]), les extensions dans la configuration du compte ([AccountAddons]) ; la liste unique ne dit que
 * l'ordre. Tous les appels aux serveurs de médias, extensions et box partent de l'appareil.
 */
class RealSourceListRepository(
    private val store: MediaServerStore,
    private val account: AccountAddons,
    private val client: MediaServerClient,
    private val reads: SourceListReads,
    private val clock: () -> Long,
    private val pause: suspend (Long) -> Unit = { delay(it) },
) : SourceListRepository {
    private val list = MutableStateFlow<List<SourceEntry>>(emptyList())
    private val tv = MutableStateFlow(store.tvLists)
    private val ownedOnlyState = MutableStateFlow(store.ownedOnly)
    private val modeState = MutableStateFlow(SourceMode.Open)
    private val ownedState = MutableStateFlow<Set<String>>(emptySet())
    /** Extensions du compte (null tant que la configuration n'a pas été lue). */
    private var addons: List<SourceEntry.Addon>? = null

    override val entries: StateFlow<List<SourceEntry>> = list.asStateFlow()
    override val tvLists: StateFlow<List<TvList>> = tv.asStateFlow()
    override val ownedOnly: StateFlow<Boolean> = ownedOnlyState.asStateFlow()
    override val mode: StateFlow<SourceMode> = modeState.asStateFlow()
    override val owned: StateFlow<Set<String>> = ownedState.asStateFlow()

    init {
        publish()
    }

    /** Recalcule la liste unique, l'ensemble possédé et le mode depuis l'appareil et les extensions connues. */
    private fun publish() {
        val servers = store.servers
        val known = addons.orEmpty()
        val home = store.homeAddons
        val byKey = servers.associateBy { UnifiedOrder.mediaKey(it.id) } + known.associate { a -> UnifiedOrder.addonKey(a.addon.key) to a.copy(onHome = a.addon.key in home) }
        val order = UnifiedOrder.merge(store.order, servers.map { it.id }, known.map { it.addon.key })
        list.value = order.mapNotNull { k -> byKey[k]?.let { if (it is MediaServer) SourceEntry.Media(it) else it as SourceEntry.Addon } }
        val enabled = servers.filter { it.enabled }
        ownedState.value = enabled.flatMap { MediaLibrary.ownedSet(store.index(it.id)) }.toSet()
        modeState.value = PlaybackPolicy.decideMode(enabled.size, addons?.count { it.enabled && !it.addon.legacy })
    }

    override suspend fun refresh() {
        publish()
        val loaded = quiet { account.load() } ?: return
        addons = loaded.map { SourceEntry.Addon(it, status = if (it.legacy) AddonStatus.Unknown else AddonStatus.Loading) }
        publish()
        addons = withManifests(addons.orEmpty())
        publish()
        rescanMissing()
    }

    /** Manifests lus en parallèle (nom repris du manifest quand la config n'en donne pas). */
    private suspend fun withManifests(list: List<SourceEntry.Addon>): List<SourceEntry.Addon> = coroutineScope {
        list.map { a -> async { if (a.addon.legacy) a else reads.manifest(a.addon.url).let { (m, st, err) -> a.copy(manifest = m, status = st, error = err) } } }.awaitAll()
    }.map { a -> if (a.addon.name.isBlank() && a.manifest != null) a.copy(addon = a.addon.copy(name = a.manifest.name)) else a }

    /** Serveurs jamais inventoriés (ajout interrompu) : inventaire en arrière-plan de la page. */
    private suspend fun rescanMissing() {
        for (s in store.servers.filter { it.enabled && it.titles == null && it.kind != MediaServerKind.Debrid }) quiet { scan(s) }
    }

    /** [block], ou null s'il échoue (l'annulation est toujours propagée). */
    private suspend fun <T> quiet(block: suspend () -> T): T? =
        runCatching { block() }.onFailure { if (it is CancellationException) throw it }.getOrNull()

    override suspend fun probeAddon(url: String): AddonProbe {
        val start = clock()
        val (_, status, _) = reads.manifest(url)
        val answered = status == AddonStatus.Ok || status == AddonStatus.Warn
        return AddonProbe(if (answered) status else AddonStatus.Error, (clock() - start).toInt().takeIf { answered })
    }

    override suspend fun addAddon(url: String): Result<Unit> = runCatching {
        val manifest = AddonManifests.normalizeManifestUrl(url).ifEmpty { throw ApiException("invalid_url") }
        val current = addons ?: account.load().map { SourceEntry.Addon(it) }.also { addons = it }
        if (current.any { it.addon.key == manifest }) throw ApiException("duplicate")
        val (info, status, error) = reads.manifest(manifest)
        val name = info?.name?.ifBlank { null } ?: Regex("^https?://([^/]+)").find(manifest)?.groupValues?.get(1).orEmpty()
        val entry = SourceEntry.Addon(AddonSource(manifest, name, manifest), info, status, error)
        account.save((current + entry).map { it.addon })
        addons = current + entry
        publish()
    }.onFailure { if (it is CancellationException) throw it }

    override suspend fun apply(key: String, action: EntryAction): Result<Unit> = runCatching {
        if (action is EntryAction.Move) return@runCatching move(key, action.to)
        if (UnifiedOrder.isMediaKey(key)) applyMedia(UnifiedOrder.keyId(key), action) else applyAddon(UnifiedOrder.keyId(key), action)
        publish()
    }.onFailure { if (it is CancellationException) throw it }

    private fun applyMedia(id: String, action: EntryAction) {
        val servers = store.servers
        if (servers.none { it.id == id }) throw NoSuchElementException(id)
        store.servers = when (action) {
            EntryAction.Remove -> servers.filter { it.id != id }.also { store.removeIndex(id) }
            is EntryAction.Enable -> servers.map { if (it.id == id) it.copy(enabled = action.on) else it }
            is EntryAction.Rename -> servers.map { if (it.id == id) it.copy(name = action.name.trim().ifEmpty { it.name }) else it }
            else -> servers
        }
    }

    private suspend fun applyAddon(addonKey: String, action: EntryAction) {
        val current = addons ?: throw ApiException("not_loaded")
        val target = current.firstOrNull { it.addon.key == addonKey } ?: throw NoSuchElementException(addonKey)
        val next = when (action) {
            EntryAction.Remove -> current - target
            is EntryAction.Enable -> current.map { if (it === target) it.copy(addon = it.addon.copy(enabled = action.on)) else it }
            is EntryAction.Rename -> current.map { if (it === target) it.copy(addon = it.addon.copy(name = action.name.trim())) else it }
            is EntryAction.HomeCatalogs -> {
                store.homeAddons = if (action.on) store.homeAddons + addonKey else store.homeAddons - addonKey
                return
            }
            else -> current
        }
        account.save(next.map { it.addon })
        if (action == EntryAction.Remove) store.homeAddons = store.homeAddons - addonKey
        addons = next
    }

    /** Déplace une ligne : l'ordre de l'appareil, celui des serveurs (et « sous une extension ») et celui du compte. */
    private suspend fun move(key: String, to: Int) {
        val current = list.value.map { it.key }
        val next = UnifiedOrder.move(current, key, to)
        if (next == current) return
        val split = UnifiedOrder.split(next)
        val known = addons.orEmpty()
        if (split.addons != known.map { it.addon.key }) {
            val reordered = split.addons.mapNotNull { k -> known.firstOrNull { it.addon.key == k } }
            account.save(reordered.map { it.addon })
            addons = reordered
        }
        store.order = next
        store.servers = store.servers.sortedBy { s -> split.media.indexOf(s.id).let { if (it < 0) Int.MAX_VALUE else it } }
            .map { it.copy(afterAddons = it.id in split.after) }
        publish()
    }

    private fun addServer(server: MediaServer) {
        store.servers = store.servers.filter { it.id != server.id } + server
        publish()
    }

    /** Inventaire d'un serveur (Plex, Jellyfin, Emby), gardé sur l'appareil. */
    private suspend fun scan(server: MediaServer) {
        val titles = when (server.kind) {
            MediaServerKind.Plex -> client.plexScan(server)
            MediaServerKind.Jellyfin, MediaServerKind.Emby -> client.jellyfinScan(server)
            else -> emptyList()
        }
        store.saveIndex(server.id, titles)
        store.servers = store.servers.map { if (it.id == server.id) it.copy(titles = titles.size) else it }
        publish()
    }

    override suspend fun startPlexLogin(): Result<PlexPin> = runCatching { client.plexPin() }.onFailure { if (it is CancellationException) throw it }

    override suspend fun awaitPlexLogin(pin: PlexPin): Result<Boolean> = runCatching {
        val token = pollPlexToken(pin) ?: return@runCatching false
        val servers = client.plexServers(token).sortedByDescending { it.owned }
        val (info, url) = servers.firstNotNullOfOrNull { s -> client.plexReachable(s)?.let { s to it } } ?: throw ApiException("plex_unreachable")
        val server = MediaServer(store.newId("ms-"), MediaServerKind.Plex, info.name, url, info.token, uris = info.uris, addedAt = clock())
        addServer(server)
        quiet { scan(server) }
        true
    }.onFailure { if (it is CancellationException) throw it }

    /** Jeton Plex une fois le code autorisé ; null si le code a expiré (404) ou si l'attente dépasse [PLEX_WAIT_MS]. */
    private suspend fun pollPlexToken(pin: PlexPin): String? {
        var waited = 0L
        while (waited < PLEX_WAIT_MS) {
            val token = try { client.plexToken(pin) } catch (e: ApiException) { if (e.status == 404) return null else throw e }
            if (token != null) return token
            pause(PLEX_POLL_MS)
            waited += PLEX_POLL_MS
        }
        return null
    }

    override suspend fun connectServer(kind: MediaServerKind, url: String, username: String, password: String): Result<Unit> = runCatching {
        val base = url.trim().let { if (Regex("^https?://", RegexOption.IGNORE_CASE).containsMatchIn(it)) it else "http://$it" }.trimEnd('/')
        if (username.isBlank() || !Regex("^https?://[^/\\s]+").containsMatchIn(base)) throw ApiException("missing_fields")
        val login = client.jellyfinLogin(kind, base, username.trim(), password)
        val server = MediaServer(store.newId("ms-"), kind, kind.label, base, login.token, userId = login.userId, addedAt = clock())
        addServer(server)
        runCatching { scan(server) }.onFailure { if (it is CancellationException) throw it }
        Unit
    }.onFailure { if (it is CancellationException) throw it }

    override suspend fun addDebrid(service: String, apiKey: String): Result<Unit> = runCatching {
        val key = apiKey.trim().ifEmpty { throw ApiException("missing_key") }
        client.checkDebrid(service, key)
        addServer(MediaServer(store.newId("ms-"), MediaServerKind.Debrid, DEBRID_NAMES[service] ?: service, token = key, debrid = service, addedAt = clock(), titles = 0))
    }.onFailure { if (it is CancellationException) throw it }

    override suspend fun setOwnedOnly(on: Boolean) {
        store.ownedOnly = on
        ownedOnlyState.value = on
    }

    override suspend fun detectBoxes(): List<DetectedBox> = reads.detectBoxes()

    override suspend fun addTvList(name: String, url: String): Result<Unit> = runCatching {
        val input = TvBoxes.readIptvInput(url)
        if (input.kind == IptvInput.Kind.Invalid) throw ApiException("invalid_url")
        val channels = reads.playlistChannels(input.url) ?: throw ApiException("unreachable")
        val box = TvBoxes.CANDIDATES.firstOrNull { it.url == input.url }
        val entry = TvList(box?.listId ?: store.newId("tv-"), name.trim().ifEmpty { "IPTV" }, input.url, channels = channels, box = box?.model)
        store.tvLists = store.tvLists.filter { it.id != entry.id } + entry
        tv.value = store.tvLists
    }.onFailure { if (it is CancellationException) throw it }

    override suspend fun removeTvList(id: String): Result<Unit> = runCatching {
        store.tvLists = store.tvLists.filter { it.id != id }
        tv.value = store.tvLists
    }.onFailure { if (it is CancellationException) throw it }

    override suspend fun homeRows(): List<HomeRow> = reads.homeRows(list.value.filterIsInstance<SourceEntry.Addon>())

    override suspend fun ownedStreams(request: PlayRequest): List<StreamSource> =
        reads.ownedStreams(list.value.filterIsInstance<SourceEntry.Media>().map { it.server }, request)

    override suspend fun addonTitle(ref: AddonRef): AddonTitle? = reads.addonTitle(ref)

    override suspend fun addonStreams(ref: AddonRef, videoId: String): List<StreamSource> {
        val addon = list.value.filterIsInstance<SourceEntry.Addon>().firstOrNull { AddonManifests.baseOf(it.addon.url) == ref.base }
        return reads.addonStreams(ref, videoId, addon?.name.orEmpty())
    }

    companion object {
        const val PLEX_POLL_MS = 2_000L
        const val PLEX_WAIT_MS = 5 * 60_000L
        val DEBRID_NAMES = mapOf("realdebrid" to "Real-Debrid", "alldebrid" to "AllDebrid", "torbox" to "TorBox", "premiumize" to "Premiumize")
    }
}
