package app.laststream.ui.screens.sources

import app.laststream.core.i18n.SourcesText
import app.laststream.core.model.AddonCatalog
import app.laststream.core.model.AddonManifest
import app.laststream.core.model.AddonSource
import app.laststream.core.model.AddonStatus
import app.laststream.core.model.BoxModel
import app.laststream.core.model.DownloadItem
import app.laststream.core.model.DownloadState
import app.laststream.core.model.HomeRow
import app.laststream.core.model.MediaServer
import app.laststream.core.model.MediaServerKind
import app.laststream.core.model.MediaType
import app.laststream.core.model.SourceEntry
import app.laststream.core.model.TitleSummary
import app.laststream.ui.screens.downloads.DownloadButtonState
import app.laststream.ui.screens.downloads.DownloadsLogic
import app.laststream.ui.screens.downloads.SpeedMeter
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class SourcesLogicTest {
    private val fr = SourcesText.of("fr")
    private val plex = SourceEntry.Media(MediaServer("p", MediaServerKind.Plex, "Plex", "https://nas.local:32400/web", titles = 12))
    private val debrid = SourceEntry.Media(MediaServer("d", MediaServerKind.Debrid, "RD", debrid = "realdebrid"))
    private val addon = SourceEntry.Addon(
        AddonSource("https://a.b/x/manifest.json", "A", "https://a.b/x/manifest.json"),
        AddonManifest("A", "1.2", "Desc", types = listOf("movie", "series", "anime", "tv", "channel", "autre"), configurable = true, catalogs = listOf(AddonCatalog("movie", "top", "Top"))),
        AddonStatus.Warn,
    )
    private val legacy = SourceEntry.Addon(AddonSource("t:x", "Vieux", "", legacy = true))

    @Test
    fun sousTitresEtEtats() {
        assertEquals("Plex · nas.local:32400 · 12 titre(s)", SourcesLogic.subtitle(plex, fr))
        assertEquals("Real-Debrid", SourcesLogic.subtitle(debrid, fr))
        assertEquals("Extension Stremio · v1.2 · Films, Séries, Animés, TV, Chaînes, autre · Desc", SourcesLogic.subtitle(addon, fr))
        assertEquals(fr.legacySource, SourcesLogic.subtitle(legacy, fr))
        assertEquals("", SourcesLogic.hostOf("pas une url"))
        assertEquals(AddonStatus.Ok, SourcesLogic.status(plex))
        assertEquals(AddonStatus.Loading, SourcesLogic.status(SourceEntry.Media(plex.server.copy(titles = null))))
        assertEquals(AddonStatus.Ok, SourcesLogic.status(debrid))
        assertEquals(fr.statusWarn, SourcesLogic.statusLabel(SourcesLogic.status(addon), fr))
        AddonStatus.entries.forEach { assertTrue(SourcesLogic.statusLabel(it, fr).isNotBlank()) }
        MediaServerKind.entries.forEach { assertTrue(SourcesLogic.brandColor(it, null) != 0L) }
        assertTrue(SourcesLogic.brandColor(MediaServerKind.Debrid, "alldebrid") != SourcesLogic.brandColor(MediaServerKind.Debrid, "torbox"))
        assertTrue(SourcesLogic.brandColor(MediaServerKind.Debrid, "premiumize") != SourcesLogic.brandColor(MediaServerKind.Debrid, "realdebrid"))
    }

    @Test
    fun actionsDuMenu() {
        assertEquals("https://a.b/x/configure", SourcesLogic.configureUrl(addon))
        assertNull(SourcesLogic.configureUrl(plex))
        assertNull(SourcesLogic.configureUrl(legacy))
        assertEquals(listOf(RowAction.Toggle, RowAction.Configure, RowAction.Rename, RowAction.MoveDown, RowAction.HomeCatalogs, RowAction.Remove), SourcesLogic.actions(addon, 0, 3, tv = false))
        assertEquals(listOf(RowAction.Toggle, RowAction.Rename, RowAction.MoveUp, RowAction.Remove), SourcesLogic.actions(plex, 2, 3, tv = false))
        assertEquals(listOf(RowAction.Toggle, RowAction.Rename, RowAction.Move, RowAction.Remove), SourcesLogic.actions(plex, 0, 2, tv = true))
        assertEquals(listOf(RowAction.Toggle, RowAction.Rename, RowAction.Remove), SourcesLogic.actions(plex, 0, 1, tv = true))
    }

    @Test
    fun placeDArriveeDuGlisser() {
        val h = listOf(64, 64, 100, 64)
        assertEquals(0, SourcesLogic.dropIndex(0, 10f, h, 8))
        assertEquals(1, SourcesLogic.dropIndex(0, 40f, h, 8))
        assertEquals(3, SourcesLogic.dropIndex(0, 500f, h, 8))
        assertEquals(0, SourcesLogic.dropIndex(3, -500f, h, 8))
        assertEquals(3, SourcesLogic.dropIndex(3, -40f, h, 8), "moins de la moitié de la ligne de 100")
        assertEquals(2, SourcesLogic.dropIndex(3, -60f, h, 8))
        assertEquals(7, SourcesLogic.dropIndex(7, 40f, h, 8))
    }

    @Test
    fun okMaintenuDeLaTelecommande() {
        val hold = OkHold(500)
        assertTrue(hold.down(0))
        assertFalse(hold.down(100), "répétition de la touche maintenue")
        assertFalse(hold.shouldGrab(200))
        assertTrue(hold.up(300), "appui bref : menu")
        assertFalse(hold.up(310))
        assertTrue(hold.down(1000))
        assertTrue(hold.shouldGrab(1600))
        assertFalse(hold.shouldGrab(1700), "une seule fois")
        assertFalse(hold.up(1800), "appui long : pas de menu")
        assertFalse(hold.shouldGrab(2000))
    }

    @Test
    fun rangeesDAccueilDesSources() {
        val a = TitleSummary("1", MediaType.Movie, "A")
        val b = TitleSummary("2", MediaType.Movie, "B")
        val rows = SourcesHome.merge(listOf(HomeRow("r", "R", listOf(a, b))), listOf(HomeRow("r", "dup", listOf(a)), HomeRow("x", "X", listOf(b))), null)
        assertEquals(listOf("r", "x"), rows.map { it.id })
        assertEquals(listOf("r"), SourcesHome.merge(listOf(HomeRow("r", "R", listOf(a, b))), listOf(HomeRow("x", "X", listOf(b))), { it.id == "1" }).map { it.id })
        assertEquals("a:https://a.b/x/manifest.json", SourcesHome.homeKey(listOf(plex, addon.copy(onHome = true), legacy)))
        assertEquals("", SourcesHome.homeKey(listOf(addon)))
    }

    @Test
    fun lienDirectEtBox() {
        val r = linkRequest("https://cdn.test/films/Mon%20film.mp4?token=1")
        assertEquals("Mon%20film.mp4", r.title.title)
        assertEquals("link:https://cdn.test/films/Mon%20film.mp4?token=1", r.title.id)
        assertEquals("https://x/", linkRequest("https://x/").title.title)
        assertEquals(listOf("Freebox", "HDHomeRun", "FRITZ!Box"), BoxModel.entries.map(::boxName))
    }

    @Test
    fun boutonEtPageTelechargements() {
        val t = TitleSummary("1", MediaType.Movie, "A")
        val running = DownloadItem("movie:1", t, state = DownloadState.Running, bytesDone = 25, bytesTotal = 100)
        val pending = DownloadItem("movie:2", t, state = DownloadState.Pending, order = 0)
        assertEquals(running, DownloadsLogic.heroOf(listOf(pending, running)))
        assertEquals(pending, DownloadsLogic.heroOf(listOf(pending)))
        assertNull(DownloadsLogic.heroOf(emptyList()))
        assertEquals("Téléchargement 25 %", DownloadsLogic.stateLabel(running, fr))
        DownloadState.entries.forEach { assertTrue(DownloadsLogic.stateLabel(running.copy(state = it), fr).isNotBlank()) }
        assertEquals(DownloadButtonState.Idle, DownloadsLogic.buttonState(null))
        assertEquals(
            listOf(DownloadButtonState.Queued, DownloadButtonState.Running, DownloadButtonState.Paused, DownloadButtonState.Done, DownloadButtonState.Failed),
            listOf(DownloadState.Pending, DownloadState.Running, DownloadState.Paused, DownloadState.Done, DownloadState.Error).map { DownloadsLogic.buttonState(running.copy(state = it)) },
        )
        assertEquals(0.25f, DownloadsLogic.ringFraction(running))
        assertEquals(0f, DownloadsLogic.ringFraction(null))
    }

    @Test
    fun debitSurFenetreGlissante() {
        val m = SpeedMeter(5_000)
        assertEquals(0, m.bytesPerSec())
        m.add(0, 0)
        m.add(1_000, 1_000)
        assertEquals(1_000, m.bytesPerSec())
        m.add(10_000, 2_000)
        assertEquals(111, m.bytesPerSec())
        m.add(11_000, 500)
        assertEquals(0, m.bytesPerSec(), "recul : on repart de zéro")
        m.reset()
        assertEquals(0, m.bytesPerSec())
    }
}
