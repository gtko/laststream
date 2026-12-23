package app.laststream.core.demo

import app.laststream.core.model.AddonCatalog
import app.laststream.core.model.AddonManifest
import app.laststream.core.model.AddonRef
import app.laststream.core.model.AddonProbe
import app.laststream.core.model.AddonSource
import app.laststream.core.model.AddonStatus
import app.laststream.core.model.AddonTitle
import app.laststream.core.model.BoxModel
import app.laststream.core.model.DetectedBox
import app.laststream.core.model.EntryAction
import app.laststream.core.model.HomeRow
import app.laststream.core.model.MediaServer
import app.laststream.core.model.MediaServerKind
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.PlexPin
import app.laststream.core.model.SourceEntry
import app.laststream.core.model.SourceMode
import app.laststream.core.model.StreamSource
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.TvList
import app.laststream.core.repo.SourceListRepository
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Sources de démonstration : un Plex et un Jellyfin factices (qui « possèdent » deux films libres), une extension avec un
 * catalogue d'accueil. Tout se passe en mémoire ; les connexions réussissent dès que les champs sont remplis.
 */
class DemoSourceList(private val titles: List<TitleSummary>) : SourceListRepository {
    private val list = MutableStateFlow<List<SourceEntry>>(
        listOf(
            SourceEntry.Media(MediaServer("demo-plex", MediaServerKind.Plex, "Plex du salon", "https://plex.demo", titles = 2)),
            SourceEntry.Addon(
                AddonSource("https://addon.demo/manifest.json", "Films libres", "https://addon.demo/manifest.json"),
                AddonManifest("Films libres", "1.0.0", "Les films libres de la fondation Blender.", types = listOf("movie"), hasStream = true,
                    catalogs = listOf(AddonCatalog("movie", "blender", "Blender Studio"))),
                AddonStatus.Ok,
                onHome = true,
            ),
            SourceEntry.Media(MediaServer("demo-jf", MediaServerKind.Jellyfin, "Jellyfin du NAS", "http://nas.local:8096", enabled = false, titles = 0)),
        ),
    )
    private val tv = MutableStateFlow<List<TvList>>(emptyList())
    private val ownedOnlyState = MutableStateFlow(true)
    private val modeState = MutableStateFlow(SourceMode.Open)
    private val ownedState = MutableStateFlow(setOf("movie:10378", "movie:45745"))
    private var seq = 0

    override val entries: StateFlow<List<SourceEntry>> = list.asStateFlow()
    override val tvLists: StateFlow<List<TvList>> = tv.asStateFlow()
    override val ownedOnly: StateFlow<Boolean> = ownedOnlyState.asStateFlow()
    override val mode: StateFlow<SourceMode> = modeState.asStateFlow()
    override val owned: StateFlow<Set<String>> = ownedState.asStateFlow()

    private fun update(next: List<SourceEntry>) {
        list.value = next
        val addons = next.count { it is SourceEntry.Addon && it.enabled }
        val servers = next.count { it is SourceEntry.Media && it.enabled }
        modeState.value = if (addons > 0) SourceMode.Open else if (servers > 0) SourceMode.Owned else SourceMode.None
    }

    override suspend fun refresh() {}

    override suspend fun probeAddon(url: String): AddonProbe =
        if (url.startsWith("https://")) AddonProbe(AddonStatus.Ok, latencyMs = 0) else AddonProbe(AddonStatus.Error)

    override suspend fun addAddon(url: String): Result<Unit> {
        val u = url.trim().replace(Regex("^stremio://", RegexOption.IGNORE_CASE), "https://")
        val host = Regex("^https?://([^/\\s?#]+)", RegexOption.IGNORE_CASE).find(u)?.groupValues?.get(1)
            ?: return Result.failure(IllegalArgumentException("invalid_url"))
        if (list.value.any { it.key == "a:$u" }) return Result.failure(IllegalArgumentException("duplicate"))
        update(list.value + SourceEntry.Addon(AddonSource(u, host, u), AddonManifest(host, hasStream = true), AddonStatus.Ok))
        return Result.success(Unit)
    }

    override suspend fun apply(key: String, action: EntryAction): Result<Unit> {
        val cur = list.value
        val i = cur.indexOfFirst { it.key == key }
        if (i < 0) return Result.failure(NoSuchElementException(key))
        update(
            when (action) {
                EntryAction.Remove -> cur.filterIndexed { j, _ -> j != i }
                is EntryAction.Move -> cur.toMutableList().apply { add(action.to.coerceIn(0, cur.size - 1), removeAt(i)) }
                else -> cur.mapIndexed { j, e -> if (j == i) edited(e, action) else e }
            },
        )
        return Result.success(Unit)
    }

    private fun edited(e: SourceEntry, action: EntryAction): SourceEntry = when (e) {
        is SourceEntry.Media -> when (action) {
            is EntryAction.Enable -> e.copy(server = e.server.copy(enabled = action.on))
            is EntryAction.Rename -> e.copy(server = e.server.copy(name = action.name))
            else -> e
        }
        is SourceEntry.Addon -> when (action) {
            is EntryAction.Enable -> e.copy(addon = e.addon.copy(enabled = action.on))
            is EntryAction.Rename -> e.copy(addon = e.addon.copy(name = action.name))
            is EntryAction.HomeCatalogs -> e.copy(onHome = action.on)
            else -> e
        }
    }

    private fun addServer(kind: MediaServerKind, name: String, url: String = "", debrid: String? = null) {
        seq++
        update(list.value + SourceEntry.Media(MediaServer("demo-$seq", kind, name, url, "demo", debrid = debrid, titles = 2)))
    }

    override suspend fun startPlexLogin(): Result<PlexPin> = Result.success(PlexPin(1, "DEMO", "https://app.plex.tv/auth#?code=DEMO"))

    override suspend fun awaitPlexLogin(pin: PlexPin): Result<Boolean> {
        addServer(MediaServerKind.Plex, "Plex")
        return Result.success(true)
    }

    override suspend fun connectServer(kind: MediaServerKind, url: String, username: String, password: String): Result<Unit> {
        if (url.isBlank() || username.isBlank()) return Result.failure(IllegalArgumentException("missing_fields"))
        addServer(kind, kind.label, url.trim())
        return Result.success(Unit)
    }

    override suspend fun addDebrid(service: String, apiKey: String): Result<Unit> {
        if (apiKey.isBlank()) return Result.failure(IllegalArgumentException("missing_key"))
        addServer(MediaServerKind.Debrid, DEBRID_NAMES[service] ?: service, debrid = service)
        return Result.success(Unit)
    }

    override suspend fun setOwnedOnly(on: Boolean) {
        ownedOnlyState.value = on
    }

    override suspend fun detectBoxes(): List<DetectedBox> = listOf(
        DetectedBox(BoxModel.Freebox, "http://mafreebox.freebox.fr/freeboxtv/playlist.m3u", 212),
        DetectedBox(BoxModel.HdHomeRun, "http://hdhomerun.local/lineup.m3u", 0),
        DetectedBox(BoxModel.FritzBox, "http://fritz.box/dvb/m3u/tvhd.m3u", 0),
    )

    override suspend fun addTvList(name: String, url: String): Result<Unit> {
        if (!Regex("^https?://", RegexOption.IGNORE_CASE).containsMatchIn(url.trim())) return Result.failure(IllegalArgumentException("invalid_url"))
        seq++
        tv.value = tv.value + TvList("tv-$seq", name.ifBlank { "IPTV" }, url.trim(), channels = 42)
        return Result.success(Unit)
    }

    override suspend fun removeTvList(id: String): Result<Unit> {
        tv.value = tv.value.filter { it.id != id }
        return Result.success(Unit)
    }

    override suspend fun homeRows(): List<HomeRow> = list.value.filterIsInstance<SourceEntry.Addon>().filter { it.enabled && it.onHome }.flatMap { a ->
        a.manifest?.catalogs.orEmpty().map { c -> HomeRow("addon:${a.addon.key}:${c.type}:${c.id}", "${c.name} · ${a.name}", titles.filter { it.type == MediaType.Movie } + DemoAddonFiche.card) }
    }

    override suspend fun addonTitle(ref: AddonRef): AddonTitle? = DemoAddonFiche.title(ref)

    override suspend fun addonStreams(ref: AddonRef, videoId: String): List<StreamSource> = DemoAddonFiche.streams(ref, videoId)

    override suspend fun ownedStreams(request: PlayRequest): List<StreamSource> {
        val t = request.title
        val server = list.value.filterIsInstance<SourceEntry.Media>().firstOrNull { it.enabled } ?: return emptyList()
        if ("movie:${t.id}" !in ownedState.value) return emptyList()
        return listOf(
            StreamSource("media#${server.server.id}#${t.id}", "${server.name}\n${t.title}.mkv", DEMO_FILE, server.name, "1080p", filename = "${t.title}.mkv", score = 1_000_000.0),
        )
    }

    private companion object {
        val DEBRID_NAMES = mapOf("realdebrid" to "Real-Debrid", "alldebrid" to "AllDebrid", "torbox" to "TorBox", "premiumize" to "Premiumize")
        const val DEMO_FILE = "https://download.blender.org/peach/bigbuckbunny_movies/big_buck_bunny_1080p_h264.mov"
    }
}
