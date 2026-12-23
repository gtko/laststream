package app.laststream.core.model

import app.laststream.core.i18n.SourceCatalogText
import app.laststream.core.i18n.SourcesText
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class DownloadsFormatTest {
    private val t = TitleSummary("1", MediaType.Series, "S")

    @Test
    fun taillesLisibles() {
        assertEquals("0 o", DownloadFormat.bytes(0))
        assertEquals("512 o", DownloadFormat.bytes(512))
        assertEquals("1,5 Ko", DownloadFormat.bytes(1536))
        assertEquals("1 Go", DownloadFormat.bytes((1L shl 30) - 1))
        assertEquals("1.4 GB", DownloadFormat.bytes((1.4 * (1L shl 30)).toLong(), french = false))
        assertEquals("820 Mo", DownloadFormat.bytes(820L shl 20))
    }

    @Test
    fun sousTitresEtDurees() {
        val ep = DownloadItem("tv:1:1:3", t, 1, 3, bytesDone = 1L shl 30, bytesTotal = 2L shl 30)
        assertEquals("S1 É3 · 1 Go sur 2 Go", DownloadFormat.subtitle(ep))
        assertEquals("S1 E3 · 1 GB of 2 GB", DownloadFormat.subtitle(ep, french = false))
        assertEquals("environ 2 Go", DownloadFormat.subtitle(DownloadItem("x", t, estimatedSize = 2L shl 30)))
        assertEquals("1 Ko", DownloadFormat.subtitle(DownloadItem("x", t, bytesDone = 1024)))
        assertEquals("", DownloadFormat.subtitle(DownloadItem("x", t)))
        assertEquals(50, DownloadFormat.percent(ep))
        assertNull(DownloadFormat.percent(DownloadItem("x", t)))
        assertEquals("1 h 05", DownloadFormat.duration(3900))
        assertEquals("12 min", DownloadFormat.duration(720))
        assertEquals("40 s", DownloadFormat.duration(40))
        assertEquals(1024L, DownloadFormat.speed(0, 2048, 2000))
        assertEquals(1L, DownloadFormat.etaSeconds(ep.copy(bytesDone = (2L shl 30) - 10), 100))
        assertNull(DownloadFormat.etaSeconds(ep, 0))
    }

    @Test
    fun jaugeDEspace() {
        assertEquals(0 to SpaceLevel.Ok, DownloadFormat.gauge(StorageSpace(10)))
        assertEquals(95 to SpaceLevel.Warn, DownloadFormat.gauge(StorageSpace(95, limit = 100)))
        assertEquals(100 to SpaceLevel.Full, DownloadFormat.gauge(StorageSpace(120, limit = 100)))
        assertEquals(50 to SpaceLevel.Ok, DownloadFormat.gauge(StorageSpace(50, available = 50)))
    }

    @Test
    fun catalogueDesSources() {
        val desktop = SourceCatalog.forPlatform(AppPlatform.Desktop).flatMap { it.items }
        assertEquals(CatalogState.Soon, desktop.first { it.id == "folder" }.state)
        assertEquals(CatalogState.Off, SourceCatalog.forPlatform(AppPlatform.Tv).flatMap { it.items }.first { it.id == "folder" }.state)
        assertEquals(CatalogState.Ready, desktop.first { it.id == "plex" }.state)
        val found = SourceCatalog.filter(SourceCatalog.forPlatform(AppPlatform.Phone), "DÉBRIDEUR") { SourceCatalogText.name(it, false) }
        assertEquals(listOf("realdebrid", "alldebrid", "torbox", "premiumize"), found.flatMap { it.items }.map { it.id })
        assertTrue(SourceCatalogText.offNote("folder", true).startsWith("Available"))
        assertEquals("", SourceCatalogText.offNote("plex", false))
        assertEquals("", SourceCatalogText.description("inconnu", false))
        assertEquals("Stockage en ligne", SourceCatalogText.category("cloud", false))
        assertEquals("Live TV", SourceCatalogText.category("tv", true))
    }

    @Test
    fun textesDesSourcesEtTelechargements() {
        val fr = SourcesText.of("fr")
        val en = SourcesText.of("en")
        assertEquals("Sources", fr.title)
        assertEquals("3 source(s) · 2 activée(s)", fr.summary(3, 2))
        assertEquals(fr.empty, fr.summary(0, 0))
        assertEquals("Downloading 42%", en.runningPercent(42))
        assertEquals("Téléchargement…", fr.runningPercent(null))
        assertEquals(fr.mainProfileOnly, fr.error("main_profile_only"))
        assertTrue(en.downloadError("StoreFull").contains("full"))
        assertEquals("Inventaire en cours…", fr.titlesCount(null))
        assertEquals("212 chaînes", fr.channels(212))
        assertTrue(fr.plexCode("ABCD").contains("ABCD"))
        assertEquals("Priorité 2", fr.position(2))
        assertTrue(fr.moved("A", 1, 3).contains("1 sur 3"))
        assertEquals("1 Go utilisés", fr.used("1 Go"))
        assertEquals("2 GB free", en.free("2 GB"))
    }
}
