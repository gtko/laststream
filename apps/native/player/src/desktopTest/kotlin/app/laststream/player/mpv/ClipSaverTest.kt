package app.laststream.player.mpv

import java.io.File
import java.nio.file.Files
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class ClipSaverTest {
    @Test
    fun dumpCacheReussiEcritLeFichierDansLeDossierVideos() {
        val home = Files.createTempDirectory("ls-clip-ok").toFile()
        try {
            File(home, "Videos").mkdirs()
            val path = ClipSaver.save(
                fromSec = 10.0,
                toSec = 25.0,
                name = "Dune : Deuxième Partie",
                home = home.absolutePath,
                dumpCache = { _, _, file ->
                    file.writeBytes(byteArrayOf(1, 2, 3, 4))
                    0 to null
                },
            )
            assertTrue(File(path).isFile)
            assertTrue(path.contains("Laststream"))
            assertTrue(path.endsWith(".mkv"))
        } finally {
            home.deleteRecursively()
        }
    }

    @Test
    fun dumpCacheEchoueBasculeSurFfmpegEtNettoieFichierVide() {
        val home = Files.createTempDirectory("ls-clip-ff").toFile()
        try {
            var ffCalled = false
            val path = ClipSaver.save(
                fromSec = 30.0,
                toSec = 42.0,
                name = "Matrix",
                home = home.absolutePath,
                dumpCache = { _, _, file ->
                    file.writeBytes(byteArrayOf())
                    -1 to "error running command"
                },
                sourcePath = { "https://cdn.example/movie.mkv" },
                runFfmpeg = { src, start, dur, out ->
                    ffCalled = true
                    assertEquals("https://cdn.example/movie.mkv", src)
                    assertEquals(30.0, start)
                    assertEquals(12.0, dur)
                    out.writeBytes(byteArrayOf(9, 8, 7))
                    true
                },
            )
            assertTrue(ffCalled)
            assertTrue(File(path).length() > 0)
        } finally {
            home.deleteRecursively()
        }
    }

    @Test
    fun echecTotalRenvoieUnDiagnosticClairEtNeLaisseAucunFichierVide() {
        val home = Files.createTempDirectory("ls-clip-err").toFile()
        try {
            val ex = assertFailsWith<IllegalStateException> {
                ClipSaver.save(
                    fromSec = 5.0,
                    toSec = 15.0,
                    name = "Test",
                    home = home.absolutePath,
                    dumpCache = { _, _, file ->
                        file.writeBytes(byteArrayOf())
                        -1 to "cache miss"
                    },
                    sourcePath = { "https://cdn.example/video.mkv" },
                    runFfmpeg = { _, _, _, _ -> false },
                )
            }
            assertTrue(ex.message.orEmpty().contains("tampon"))
            assertTrue(ex.message.orEmpty().contains("cache miss"))
            val dir = ClipSaver.pickWritableDir(home.absolutePath)
            assertFalse(dir.listFiles().orEmpty().any { it.length() == 0L })
        } finally {
            home.deleteRecursively()
        }
    }

    @Test
    fun plageTropCourteEstRefuseeEtCommandeFfmpegBienFormee() {
        val home = Files.createTempDirectory("ls-clip-short").toFile()
        try {
            assertFailsWith<IllegalArgumentException> {
                ClipSaver.save(10.0, 10.2, "Test", home.absolutePath, { _, _, _ -> 0 to null })
            }
            val cmd = ClipSaver.ffmpegCommand("movie.mkv", 12.5, 10.0, File(home, "out.mkv"))
            assertEquals("ffmpeg", cmd.first())
            assertTrue(cmd.contains("-ss"))
            assertTrue(cmd.contains("12.500"))
            assertTrue(cmd.contains("copy"))
        } finally {
            home.deleteRecursively()
        }
    }
}
