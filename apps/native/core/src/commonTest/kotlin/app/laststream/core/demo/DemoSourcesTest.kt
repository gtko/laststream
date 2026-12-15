package app.laststream.core.demo

import app.laststream.core.data.MediaServerStore
import app.laststream.core.model.DownloadAction
import app.laststream.core.model.DownloadState
import app.laststream.core.model.EntryAction
import app.laststream.core.model.MediaServerKind
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.SourceEntry
import app.laststream.core.model.SourceMode
import app.laststream.core.model.TitleSummary
import app.laststream.core.settings.InMemorySettings
import app.laststream.core.sources.IndexedTitle
import kotlinx.coroutines.test.runTest
import kotlin.random.Random
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class DemoSourcesTest {
    private val titles = listOf(
        TitleSummary("10378", MediaType.Movie, "Big Buck Bunny"), TitleSummary("45745", MediaType.Movie, "Sintel"),
        TitleSummary("133701", MediaType.Movie, "Tears of Steel"), TitleSummary("9", MediaType.Movie, "Elephants Dream"),
    )

    @Test
    fun ficheDExtensionDeDemo() = runTest {
        val repo = DemoSourceList(titles)
        val card = repo.homeRows().single().items.last()
        val ref = app.laststream.core.model.AddonRefs.decode(card.id)!!
        val fiche = repo.addonTitle(ref)!!
        assertEquals(3, fiche.videos.size)
        val first = app.laststream.core.model.AddonRefs.playTarget(fiche)!!
        assertEquals(1, repo.addonStreams(ref, first.id).size)
        assertTrue(repo.addonStreams(ref, "inconnu").isEmpty())
        assertTrue(repo.addonStreams(ref.copy(id = "autre"), first.id).isEmpty())
    }

    @Test
    fun sourcesDeDemo() = runTest {
        val repo = DemoSourceList(titles)
        repo.refresh()
        assertEquals(SourceMode.Open, repo.mode.value)
        assertTrue(repo.startPlexLogin().isSuccess)
        assertTrue(repo.awaitPlexLogin(repo.startPlexLogin().getOrThrow()).getOrThrow())
        assertTrue(repo.connectServer(MediaServerKind.Emby, "http://e", "a", "b").isSuccess)
        assertTrue(repo.addDebrid("torbox", "k").isSuccess)
        assertEquals("TorBox", repo.entries.value.last().name)
        repo.apply("a:https://addon.demo/manifest.json", EntryAction.HomeCatalogs(false))
        assertTrue(repo.homeRows().isEmpty())
        repo.apply("a:https://addon.demo/manifest.json", EntryAction.HomeCatalogs(true))
        assertEquals(5, repo.homeRows().single().items.size)
        repo.apply("m:demo-plex", EntryAction.Rename("Salon"))
        assertEquals("Salon", repo.entries.value.first().name)
        repo.apply("a:https://addon.demo/manifest.json", EntryAction.Rename("Libres"))
        repo.apply("a:https://addon.demo/manifest.json", EntryAction.Enable(false))
        assertEquals(SourceMode.Owned, repo.mode.value)
        assertEquals(1, repo.ownedStreams(PlayRequest(titles[0])).size)
        assertTrue(repo.ownedStreams(PlayRequest(titles[2])).isEmpty())
        assertEquals(3, repo.detectBoxes().size)
        assertTrue(repo.addTvList("", "http://box/list.m3u").isSuccess)
        assertEquals("IPTV", repo.tvLists.value.single().name)
        repo.entries.value.filterIsInstance<SourceEntry.Media>().forEach { repo.apply(it.key, EntryAction.Enable(false)) }
        assertEquals(SourceMode.None, repo.mode.value)
        assertTrue(repo.ownedStreams(PlayRequest(titles[0])).isEmpty())
    }

    @Test
    fun telechargementsDeDemo() = runTest {
        var now = 0L
        val repo = DemoDownloads(titles, null) { now }
        assertEquals(listOf(DownloadState.Done, DownloadState.Running, DownloadState.Pending), repo.items.value.map { it.state })
        assertNotNull(repo.offlineSource(PlayRequest(titles[1])))
        assertNull(repo.offlineSource(PlayRequest(titles[2])))
        now = 5
        repeat(200) { repo.tick() }
        assertTrue(repo.items.value.all { it.state == DownloadState.Done })
        repo.tick()
        val extra = PlayRequest(TitleSummary("1", MediaType.Series, "S"), 1, 2)
        repo.enqueue(extra, app.laststream.core.model.StreamSource("s", "s", "https://x", "o"))
        val id = "tv:1:1:2"
        repo.apply(id, DownloadAction.Move(-1))
        repo.apply(id, DownloadAction.Top)
        repo.apply(id, DownloadAction.Pause)
        assertEquals(DownloadState.Paused, repo.items.value.first { it.id == id }.state)
        repo.apply(id, DownloadAction.Resume)
        assertEquals(DownloadState.Pending, repo.items.value.first { it.id == id }.state)
        assertTrue(repo.space().used > 0)
    }

    @Test
    fun magasinDeLaMediatheque() {
        val settings = InMemorySettings()
        val store = MediaServerStore(settings, Random(1))
        assertTrue(store.ownedOnly)
        store.ownedOnly = false
        assertFalse(store.ownedOnly)
        store.order = listOf("m:a", "a:b")
        assertEquals(listOf("m:a", "a:b"), store.order)
        store.saveIndex("a", listOf(IndexedTitle(MediaType.Movie, "k", tmdb = "1")))
        assertEquals(1, store.index("a").size)
        store.removeIndex("a")
        assertTrue(store.index("a").isEmpty())
        val id = store.deviceId()
        assertEquals(id, store.deviceId())
        assertTrue(store.newId("ms-").startsWith("ms-"))
        settings.set("ls.mediaServers.v1", "{cassé")
        assertTrue(store.servers.isEmpty())
    }
}
