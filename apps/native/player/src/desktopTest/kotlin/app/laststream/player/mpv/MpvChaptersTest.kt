package app.laststream.player.mpv

import app.laststream.player.MediaChapter
import app.laststream.player.PlayerState
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals

class MpvChaptersTest {
    @Test
    fun lectureDeChapterList() {
        val json = """[{"title":"Générique","time":95.5},{"title":"Intro","time":0},{"time":300},{"title":"x","time":-1},"z"]"""
        assertEquals(
            listOf(MediaChapter("Intro", 0.0), MediaChapter("Générique", 95.5), MediaChapter("", 300.0)),
            MpvChapters.parse(json),
        )
        assertEquals(emptyList(), MpvChapters.parse(null))
        assertEquals(emptyList(), MpvChapters.parse("pas du json"))
    }

    @Test
    fun chapitresDansLEtat() {
        val r = StateReducer()
        val s = r.reduce(PlayerState(), "chapter-list", """[{"title":"A","time":1.0}]""")
        assertEquals(listOf(MediaChapter("A", 1.0)), s.chapters)
        assertEquals(emptyList(), r.reset(s).chapters)
    }

    @Test
    fun dossierDesExtraits() {
        val home = kotlin.io.path.createTempDirectory("clips").toFile()
        assertEquals(File(home, "Videos/Laststream"), ClipFolder.pick(home.path))
        File(home, "Vidéos").mkdirs()
        assertEquals(File(home, "Vidéos/Laststream"), ClipFolder.pick(home.path))
        home.deleteRecursively()
    }
}
