package app.laststream.player.mpv

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.awt.ComposeWindow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import app.laststream.player.LoadOptions
import app.laststream.player.PlayerEvent
import app.laststream.player.TrackKind
import app.laststream.player.VideoSurface
import app.laststream.player.createDesktopPlayerEngine
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assume
import java.awt.GraphicsEnvironment
import java.awt.Rectangle
import java.awt.Robot
import java.awt.image.BufferedImage
import java.io.File
import java.lang.management.ManagementFactory
import java.util.concurrent.TimeUnit
import javax.imageio.ImageIO
import javax.swing.SwingUtilities
import javax.swing.WindowConstants
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * Test de fumée de bout en bout : vraie libmpv, vraie fenêtre Compose, vraie capture d'écran.
 * Prérequis : libmpv (libmpv.so.2), ffmpeg, un écran (sous Linux sans écran : `xvfb-run -s "-screen 0 1920x1200x24"`).
 * Sans eux le test est ignoré ; `-Plaststream.mpv.smoke=required` le rend obligatoire.
 */
class MpvSmokeTest {
    private val required = System.getProperty("laststream.mpv.smoke") == "required"
    private val out = File(System.getProperty("laststream.test.out") ?: "build/mpv-smoke").apply { mkdirs() }

    private fun require(condition: Boolean, reason: String) {
        if (condition) return
        if (required) throw AssertionError("Test de fumée obligatoire mais impossible : $reason")
        println("MpvSmokeTest ignoré : $reason")
        Assume.assumeTrue(reason, false)
    }

    private fun ffmpeg(vararg args: String) {
        val process = ProcessBuilder(listOf("ffmpeg", "-hide_banner", "-loglevel", "error", "-y") + args)
            .redirectErrorStream(true).start()
        val log = process.inputStream.bufferedReader().readText()
        check(process.waitFor(120, TimeUnit.SECONDS) && process.exitValue() == 0) { "ffmpeg : $log" }
    }

    private fun hasFfmpeg() = runCatching { ProcessBuilder("ffmpeg", "-version").start().waitFor() == 0 }.getOrDefault(false)

    @Test
    fun litUneVideoSousLesCommandesCompose() {
        require(MpvLoader.loaded.isSuccess, MpvLoader.loaded.exceptionOrNull()?.message ?: "libmpv")
        require(hasFfmpeg(), "ffmpeg absent")
        require(!GraphicsEnvironment.isHeadless(), "pas d'écran (lancer sous xvfb-run)")

        // Vidéo 1080p 60 i/s (cas le plus lourd) de 12 s, motif coloré animé, son AAC, plus un sous-titre externe.
        val video = File(out, "mire-1080p60.mp4")
        if (!video.isFile) {
            ffmpeg("-f", "lavfi", "-i", "testsrc2=size=1920x1080:rate=60", "-f", "lavfi", "-i", "sine=frequency=440",
                "-t", "12", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac",
                "-metadata:s:a:0", "language=fre", video.absolutePath)
        }
        val subtitle = File(out, "sous-titres.srt").apply {
            writeText("1\n00:00:00,000 --> 00:00:30,000\nSous-titre externe de test\n")
        }

        // Pas de carte son dans le conteneur : sortie audio nulle (l'horloge reste celle de l'audio).
        val engine = createDesktopPlayerEngine(mapOf("ao" to "null")) as MpvPlayerEngine
        lateinit var window: ComposeWindow
        SwingUtilities.invokeAndWait {
            window = ComposeWindow().apply {
                defaultCloseOperation = WindowConstants.DISPOSE_ON_CLOSE
                isUndecorated = true
                setBounds(0, 0, 960, 540)
                setContent {
                    Box(Modifier.fillMaxSize()) {
                        VideoSurface(engine, Modifier.fillMaxSize())
                        // « Barre de commandes » Compose par-dessus la vidéo : doit rester visible sur la capture.
                        Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(60.dp).background(Color(0xFFE5004F)))
                    }
                }
                isVisible = true
            }
        }
        try {
            runBlocking {
                val ended = async { withTimeout(60_000) { engine.events.first { it is PlayerEvent.Ended } } }
                engine.load(video.absolutePath, LoadOptions(audioLanguages = listOf("fr"), subtitleLanguages = listOf("fr"),
                    headers = mapOf("User-Agent" to "Laststream-test")))
                engine.addExternalSubtitle(subtitle.absolutePath, "Français", "fr")

                val loaded = withTimeout(20_000) { engine.state.first { it.durationSec > 0 && it.started && it.positionSec > 0.5 } }
                println("Chargé : durée ${loaded.durationSec} s, image ${loaded.videoWidth}×${loaded.videoHeight}, pistes ${loaded.tracks}")
                assertEquals(12.0, loaded.durationSec, 0.2)
                assertEquals(1920 to 1080, loaded.videoWidth to loaded.videoHeight)
                assertTrue(loaded.tracks.any { it.kind == TrackKind.Audio && it.language == "fre" })
                val sub = withTimeout(5_000) { engine.state.first { s -> s.tracks.any { it.kind == TrackKind.Subtitle && it.external } } }
                assertTrue(sub.tracks.single { it.kind == TrackKind.Subtitle }.selected, "sous-titre externe français choisi")

                val p1 = engine.state.value.positionSec
                Thread.sleep(1_000)
                val p2 = engine.state.value.positionSec
                println("Position : $p1 → $p2")
                assertTrue(p2 > p1 + 0.5, "la position avance ($p1 → $p2)")

                // Capture de la fenêtre : image vidéo non noire et barre Compose visible par-dessus.
                val capture = capture(window)
                ImageIO.write(capture, "png", File(out, "capture-960x540.png"))
                val videoArea = colorStats(capture, Rectangle(0, 0, capture.width, capture.height - 70))
                println("Zone vidéo : $videoArea")
                assertTrue(videoArea.nonBlackRatio > 0.5, "image vidéo non noire ($videoArea)")
                assertTrue(videoArea.distinctColors > 50, "image variée, pas un aplat ($videoArea)")
                val bar = capture.getRGB(capture.width / 2, capture.height - 20) and 0xFFFFFF
                println("Barre : %06x".format(bar))
                assertTrue(isPink(bar), "barre Compose dessinée par-dessus la vidéo (couleur %06x)".format(bar))
                assertEquals(Size(960, 540), engine.renderer.stats.lastSize, "rendu à la taille de la vue")

                // Mesure en 1080p : fenêtre agrandie à 1920×1080 (plein écran de l'écran virtuel).
                SwingUtilities.invokeAndWait { window.setBounds(0, 0, 1920, 1080) }
                engine.seek(0.0)
                Thread.sleep(1_500)
                val measure = measure(engine, seconds = 5)
                println(measure)
                File(out, "mesures-1080p.txt").writeText(measure.toString() + "\n")
                assertEquals(Size(1920, 1080), engine.renderer.stats.lastSize, "rendu 1080p après agrandissement")
                ImageIO.write(capture(window), "png", File(out, "capture-1920x1080.png"))

                // Référence : même lecture sans rendu (surface retirée, mpv décode sans dessiner). La différence de CPU
                // est le coût propre du rendu logiciel + recopie + composition Skia.
                engine.renderer.setViewSize(0, 0)
                val bare = measure(engine, seconds = 3)
                val line = "Sans rendu : CPU du processus %.0f %% d'un cœur".format(bare.processCpuPercentOfOneCore)
                println(line)
                File(out, "mesures-1080p.txt").appendText(line + "\n")
                // Mesures suivies par le job `perf` (config/perf-budget.json, docs/performance.md).
                File(out, "mesures-1080p.json").writeText(
                    listOf(
                        "player.fps1080p60" to measure.fps,
                        "player.renderCpuMsPerFrame" to measure.renderCpuMsAvg,
                        "player.copyMsPerFrame" to measure.copyMsAvg,
                        "player.processCpuPercent1080p60" to measure.processCpuPercentOfOneCore,
                        "player.processCpuPercentNoRender" to bare.processCpuPercentOfOneCore,
                    ).joinToString(",\n", "{\n", "\n}\n") { (k, v) -> "  \"$k\": ${"%.3f".format(java.util.Locale.ROOT, v)}" },
                )

                withTimeout(60_000) { ended.await() }
                println("Fin de lecture reçue")
            }
        } finally {
            engine.release()
            SwingUtilities.invokeAndWait { window.dispose() }
        }
    }

    private fun capture(window: ComposeWindow): BufferedImage {
        val bounds = window.bounds
        return Robot().createScreenCapture(Rectangle(bounds.x, bounds.y, bounds.width, bounds.height))
    }

    data class ColorStats(val nonBlackRatio: Double, val distinctColors: Int)

    private fun colorStats(image: BufferedImage, area: Rectangle): ColorStats {
        var nonBlack = 0
        var total = 0
        val colors = HashSet<Int>()
        for (y in area.y until area.y + area.height step 4) for (x in area.x until area.x + area.width step 4) {
            val rgb = image.getRGB(x, y) and 0xFFFFFF
            val r = rgb shr 16 and 0xFF; val g = rgb shr 8 and 0xFF; val b = rgb and 0xFF
            if (r + g + b > 48) nonBlack++
            colors += rgb and 0xF0F0F0
            total++
        }
        return ColorStats(nonBlack.toDouble() / total, colors.size)
    }

    private fun isPink(rgb: Int): Boolean {
        val r = rgb shr 16 and 0xFF; val g = rgb shr 8 and 0xFF; val b = rgb and 0xFF
        return r > 200 && g < 40 && b in 40..120
    }

    data class Measure(
        val seconds: Int, val frames: Long, val fps: Double, val renderMsAvg: Double, val renderCpuMsAvg: Double, val copyMsAvg: Double,
        val maxFrameMs: Double, val processCpuPercentOfOneCore: Double, val cores: Int, val pointerAligned64: Boolean,
        val topJvmThreads: String,
    ) {
        override fun toString() = "Mesure 1080p sur ${seconds}s : $frames images (médiane %.1f i/s), mpv_render %.2f ms/image (dont CPU médian %.2f ms, le reste est l'attente de l'heure d'affichage), recopie Skia %.2f ms/image, pire image %.1f ms, CPU du processus %.0f %% d'un cœur (%d cœurs), tampon aligné 64 : $pointerAligned64 ; fils JVM les plus coûteux : "
            .format(fps, renderMsAvg, renderCpuMsAvg, copyMsAvg, maxFrameMs, processCpuPercentOfOneCore, cores) + topJvmThreads
    }

    /**
     * Mesure sur [seconds] fenêtres d'une seconde. Débit, CPU de rendu et recopie par image sont les MÉDIANES des
     * fenêtres : une seconde perturbée par un voisin du runner partagé (pic d'ordonnancement, cache froid) ne fait pas
     * basculer la mesure, alors qu'une moyenne sur toute la durée la tire vers le haut. Le reste couvre toute la durée.
     */
    private fun measure(engine: MpvPlayerEngine, seconds: Int): Measure {
        val stats = engine.renderer.stats
        val os = ManagementFactory.getOperatingSystemMXBean() as com.sun.management.OperatingSystemMXBean
        stats.maxFrameNanos = 0
        val threads = ManagementFactory.getThreadMXBean()
        fun threadCpu() = threads.allThreadIds.associateWith { threads.getThreadCpuTime(it) }
        val before = threadCpu()
        val f0 = stats.frames; val r0 = stats.renderNanos
        val cpu0 = os.processCpuTime; val t0 = System.nanoTime()
        val windows = (1..seconds).map { measureWindow(stats) }
        val after = threadCpu()
        val frames = stats.frames - f0
        val wall = System.nanoTime() - t0
        return Measure(
            seconds = seconds,
            frames = frames,
            fps = median(windows.map { it.fps }),
            renderMsAvg = (stats.renderNanos - r0) / 1e6 / frames.coerceAtLeast(1),
            renderCpuMsAvg = median(windows.map { it.renderCpuMs }),
            copyMsAvg = median(windows.map { it.copyMs }),
            maxFrameMs = stats.maxFrameNanos / 1e6,
            processCpuPercentOfOneCore = (os.processCpuTime - cpu0) * 100.0 / wall,
            cores = Runtime.getRuntime().availableProcessors(),
            pointerAligned64 = stats.pointerAligned64,
            // Fils natifs de mpv (décodage, audio) absents : seuls les fils connus de la JVM sont comptés ici.
            topJvmThreads = after.mapNotNull { (id, end) ->
                val start = before[id] ?: return@mapNotNull null
                val name = threads.getThreadInfo(id)?.threadName ?: return@mapNotNull null
                name to (end - start) * 100.0 / (System.nanoTime() - t0)
            }.sortedByDescending { it.second }.take(4).joinToString { (n, p) -> "%s %.0f %%".format(n, p) },
        )
    }

    private data class Window(val fps: Double, val renderCpuMs: Double, val copyMs: Double)

    /** Une seconde de lecture : images/s, CPU de mpv_render et recopie Skia par image. */
    private fun measureWindow(stats: RenderStats): Window {
        val f0 = stats.frames; val c0 = stats.copyNanos; val rc0 = stats.renderCpuNanos; val t0 = System.nanoTime()
        Thread.sleep(1_000)
        val frames = (stats.frames - f0).coerceAtLeast(1)
        return Window(
            fps = (stats.frames - f0) * 1e9 / (System.nanoTime() - t0),
            renderCpuMs = (stats.renderCpuNanos - rc0) / 1e6 / frames,
            copyMs = (stats.copyNanos - c0) / 1e6 / frames,
        )
    }

    private fun median(values: List<Double>): Double = values.sorted().let { it[it.size / 2] }
}
