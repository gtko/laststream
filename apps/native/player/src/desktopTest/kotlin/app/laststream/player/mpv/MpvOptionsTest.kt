package app.laststream.player.mpv

import app.laststream.player.LoadOptions
import app.laststream.player.TrackKind
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class MpvOptionsTest {
    @Test
    fun optionsInitialesRendentParLibmpvAvecDecodageMaterielRecopie() {
        val options = MpvOptions.initial().toMap()
        assertEquals("libmpv", options["vo"])
        assertEquals("auto-copy-safe", options["hwdec"])
        assertEquals("no", options["config"])
        assertEquals("yes", options["idle"])
        assertEquals("yes", options["sws-fast"])
        assertEquals("yes", options["sws-allow-zimg"])
        assertEquals("yes", options["zimg-fast"])
        assertEquals("auto", options["zimg-threads"])
        assertEquals("all", options["hwdec-codecs"])
        assertEquals("vo", options["framedrop"])
    }

    @Test
    fun optionsSupplementairesRemplacentLesValeursParDefaut() {
        val options = MpvOptions.initial(mapOf("hwdec" to "no", "ao" to "null")).toMap()
        assertEquals("no", options["hwdec"])
        assertEquals("null", options["ao"])
    }

    @Test
    fun scheduleRedrawCoalesceLesDemandesSurEdt() {
        val posted = java.util.concurrent.atomic.AtomicBoolean(false)
        val latch = java.util.concurrent.CountDownLatch(1)
        val count = java.util.concurrent.atomic.AtomicInteger(0)
        SwVideoRenderer.scheduleRedraw(posted) {
            count.incrementAndGet()
            latch.countDown()
        }
        SwVideoRenderer.scheduleRedraw(posted) { count.incrementAndGet() }
        assertTrue(latch.await(2, java.util.concurrent.TimeUnit.SECONDS))
        assertTrue(count.get() in 1..2)
    }

    @Test
    fun glInteropValidePointeursEtDetecteProprieteOpenGl() {
        assertFalse(GlInterop.isValidProcPtr(null))
        assertFalse(GlInterop.isValidProcPtr(com.sun.jna.Pointer(0L)))
        assertFalse(GlInterop.isValidProcPtr(com.sun.jna.Pointer(1L)))
        assertFalse(GlInterop.isValidProcPtr(com.sun.jna.Pointer(2L)))
        assertFalse(GlInterop.isValidProcPtr(com.sun.jna.Pointer(3L)))
        assertFalse(GlInterop.isValidProcPtr(com.sun.jna.Pointer(-1L)))
        assertTrue(GlInterop.isValidProcPtr(com.sun.jna.Pointer(0x123456L)))
        assertEquals(null, GlInterop.createFbo(0, 100))
        assertEquals(null, GlInterop.createFbo(100, 0))
        assertEquals(null, GlInterop.findDirectContext(null))
        assertEquals(null, GlInterop.findDirectContext("plain-string"))
        assertFalse(GlInterop.hasCurrentContext())
        val prev = System.getProperty("skiko.renderApi")
        try {
            System.setProperty("skiko.renderApi", "OPENGL")
            assertTrue(MpvPlayerEngine.shouldUseOpenGl())
            System.setProperty("skiko.renderApi", "SOFTWARE")
            assertFalse(MpvPlayerEngine.shouldUseOpenGl())
        } finally {
            if (prev == null) System.clearProperty("skiko.renderApi") else System.setProperty("skiko.renderApi", prev)
        }
    }

    @Test
    fun chargementPoseLesOptionsPuisLanceLoadfileEnDernier() {
        val steps = MpvOptions.loadSteps(
            "https://exemple.fr/vidéo.mkv",
            LoadOptions(startSec = 754.25, audioLanguages = listOf("fr", "en"), subtitleLanguages = listOf("fre")),
        )
        assertEquals(MpvStep.Command(listOf("loadfile", "https://exemple.fr/vidéo.mkv", "replace")), steps.last())
        val sets = steps.filterIsInstance<MpvStep.Set>().associate { it.name to it.value }
        assertEquals("754.250", sets["start"])
        assertEquals("fr,fre,fra,en,eng", sets["alang"])
        assertEquals("fr,fre,fra", sets["slang"])
        assertEquals("no", sets["pause"])
        assertEquals("bilinear", sets["sws-scaler"])
    }

    @Test
    fun repriseAuDebutRemetStartANone() {
        val sets = MpvOptions.loadSteps("u", LoadOptions()).filterIsInstance<MpvStep.Set>().associate { it.name to it.value }
        assertEquals("none", sets["start"])
        assertEquals("", sets["alang"])
    }

    @Test
    fun appareilModesteChoisitUnScalerRapide() {
        val sets = MpvOptions.loadSteps("u", LoadOptions(lowEnd = true)).filterIsInstance<MpvStep.Set>().associate { it.name to it.value }
        assertEquals("fast-bilinear", sets["sws-scaler"])
    }

    @Test
    fun pisteAudioExterneEstEffaceePuisAjouteeSiPresente() {
        val withoutAudio = MpvOptions.loadSteps("https://v.mp4", LoadOptions()).filterIsInstance<MpvStep.Command>().map { it.args }
        assertTrue(listOf("change-list", "audio-files", "clr", "") in withoutAudio)
        assertFalse(withoutAudio.any { it.getOrNull(1) == "audio-files" && it.getOrNull(2) == "append" })

        val withAudio = MpvOptions.loadSteps("https://v.mp4", LoadOptions(audioUrl = "https://a.m4a")).filterIsInstance<MpvStep.Command>().map { it.args }
        assertTrue(listOf("change-list", "audio-files", "clr", "") in withAudio)
        assertTrue(listOf("change-list", "audio-files", "append", "https://a.m4a") in withAudio)
    }

    @Test
    fun enTetesHttpSeparesUserAgentEtReferer() {
        val steps = MpvOptions.headerSteps(
            linkedMapOf(
                "User-Agent" to "Laststream/2.0",
                "Referer" to "https://site.fr/",
                "Cookie" to "a=1, b=2",
                "X-Injecte\r\nHost" to "valeur\r\nEvil: 1",
            ),
        )
        val sets = steps.filterIsInstance<MpvStep.Set>().associate { it.name to it.value }
        assertEquals("Laststream/2.0", sets["user-agent"])
        assertEquals("https://site.fr/", sets["referrer"])
        val commands = steps.filterIsInstance<MpvStep.Command>().map { it.args }
        assertEquals(listOf("change-list", "http-header-fields", "clr", ""), commands.first())
        // Virgule gardée telle quelle (un en-tête par commande), retours à la ligne retirés (pas d'injection d'en-tête).
        assertEquals(listOf("change-list", "http-header-fields", "append", "Cookie: a=1, b=2"), commands[1])
        assertEquals(listOf("change-list", "http-header-fields", "append", "X-InjecteHost: valeurEvil: 1"), commands[2])
        assertEquals(3, commands.size)
    }

    @Test
    fun sansEnTetesUserAgentParDefautEtListeVidee() {
        val steps = MpvOptions.headerSteps(emptyMap())
        assertTrue(MpvStep.Set("user-agent", "Laststream") in steps)
        assertTrue(MpvStep.Set("referrer", "") in steps)
        assertEquals(1, steps.count { it is MpvStep.Command })
    }

    @Test
    fun sousTitreExterne() {
        assertEquals(listOf("sub-add", "https://s/fr.srt", "select", "Français", "fr"),
            MpvOptions.externalSubtitleCommand("https://s/fr.srt", "Français", "fr", select = true))
        assertEquals(listOf("sub-add", "https://s/x.srt", "auto", "", "en"),
            MpvOptions.externalSubtitleCommand("https://s/x.srt", null, "en", select = false))
        assertEquals(listOf("sub-add", "https://s/y.srt", "auto"),
            MpvOptions.externalSubtitleCommand("https://s/y.srt", null, null, select = false))
    }

    @Test
    fun proprieteDePiste() {
        assertEquals(MpvStep.Set("aid", "2"), MpvOptions.trackProperty(TrackKind.Audio, 2))
        assertEquals(MpvStep.Set("sid", "no"), MpvOptions.trackProperty(TrackKind.Subtitle, null))
        assertEquals(MpvStep.Set("vid", "1"), MpvOptions.trackProperty(TrackKind.Video, 1))
    }

    @Test
    fun stateReducerFiltreLesMicroVariationsDePositionEtCache() {
        val reducer = StateReducer()
        val s0 = reducer.reduce(app.laststream.player.PlayerState(), "time-pos", 10.0)
        assertEquals(10.0, s0.positionSec)
        // Micro-variation (< 0.25) ignorée hors recherche
        val s1 = reducer.reduce(s0, "time-pos", 10.24)
        assertEquals(10.0, s1.positionSec)
        // Borne exacte (== 0.25) émise
        val s2 = reducer.reduce(s1, "time-pos", 10.25)
        assertEquals(10.25, s2.positionSec)
        // Retour à 0.0 toujours émis
        val sZero = reducer.reduce(s2, "time-pos", 0.0)
        assertEquals(0.0, sZero.positionSec)
        // Pendant une recherche (seeking = true), même une micro-variation est émise
        val seeking = reducer.reduce(s2, "seeking", true)
        val sSeek = reducer.reduce(seeking, "time-pos", 10.30)
        assertEquals(10.30, sSeek.positionSec)

        val c0 = reducer.reduce(s2, "demuxer-cache-duration", 5.0)
        assertEquals(5.0, c0.bufferedAheadSec)
        val c1 = reducer.reduce(c0, "demuxer-cache-duration", 5.49)
        assertEquals(5.0, c1.bufferedAheadSec)
        val c2 = reducer.reduce(c1, "demuxer-cache-duration", 5.50)
        assertEquals(5.50, c2.bufferedAheadSec)
        val cZero = reducer.reduce(c2, "demuxer-cache-duration", 0.0)
        assertEquals(0.0, cZero.bufferedAheadSec)

        assertTrue(StateReducer.observed.any { it.name == "time-pos" && it.format == Mpv.FORMAT_DOUBLE })
        assertTrue(Size(0, 1).isEmpty)
        assertTrue(Size(1, 0).isEmpty)
        assertFalse(Size(1, 1).isEmpty)
        assertEquals(FitRect(0f, 0f, 0f, 0f), VideoGeometry.fit(Size(16, 9), 0f, 100f))
        assertEquals(FitRect(0f, 0f, 0f, 0f), VideoGeometry.fit(Size(16, 9), 100f, 0f))
    }
}

class MpvLoaderTest {
    @Test
    fun nomsParSysteme() {
        assertEquals(listOf("libmpv-2.dll", "mpv-2.dll"), MpvLoader.libraryNames(DesktopOs.Windows))
        assertEquals("libmpv.2.dylib", MpvLoader.libraryNames(DesktopOs.MacOs).first())
        assertEquals("libmpv.so.2", MpvLoader.libraryNames(DesktopOs.Linux).first())
        assertEquals(DesktopOs.Windows, DesktopOs.current("Windows 11"))
        assertEquals(DesktopOs.MacOs, DesktopOs.current("Mac OS X"))
        assertEquals(DesktopOs.Linux, DesktopOs.current("Linux"))
    }

    @Test
    fun dossiersDeLAppAvantLeSysteme() {
        val props = mapOf(
            "compose.application.resources.dir" to "/opt/laststream/lib/app/resources",
            "jpackage.app-path" to "/opt/laststream/bin/Laststream",
            "user.dir" to "/home/moi",
        )
        // Chemins POSIX quelle que soit la machine : sous Windows, File rend "\opt\..." ou "C:\opt\...".
        fun posix(f: java.io.File) = f.invariantSeparatorsPath.substringAfter(':')
        val dirs = MpvLoader.searchDirs(DesktopOs.MacOs, props::get).map(::posix)
        assertEquals(
            listOf(
                "/opt/laststream/lib/app/resources", "/opt/laststream/bin", "/opt/laststream/bin/app", "/home/moi",
                "/opt/homebrew/lib", "/usr/local/lib",
            ),
            dirs,
        )
        assertFalse("/opt/homebrew/lib" in MpvLoader.searchDirs(DesktopOs.Linux, props::get).map(::posix))
    }

    @Test
    fun cheminsExistantsPuisNomsNus() {
        val present = setOf(File("/app/res/libmpv-2.dll").absolutePath)
        val candidates = MpvLoader.candidates(DesktopOs.Windows, listOf(File("/vide"), File("/app/res"))) { it.absolutePath in present }
        assertEquals(listOf(File("/app/res/libmpv-2.dll").absolutePath, "libmpv-2.dll", "mpv-2.dll"), candidates)
    }
}
