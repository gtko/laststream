package app.laststream.core.model

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Tirage des scènes : mêmes valeurs que le web (data/scenes.ts, calculées avec Node pour les graines ci-dessous). */
class ScenesTest {
    private val list = (0 until 20).toList()

    @Test
    fun hachageFnvCommeLeWeb() {
        assertEquals(3480997223u, Scenes.hashSeed("2026-12-15:p1").toUInt())
        assertEquals(1169062911u, Scenes.hashSeed("2026-12-15:local").toUInt())
        assertEquals(3092826574u, Scenes.hashSeed("été:é").toUInt())
    }

    @Test
    fun melangeMulberryCommeLeWeb() {
        assertEquals(listOf(6, 5, 18, 9, 0, 8, 4, 1, 3, 12, 14, 2, 16, 19, 13, 17, 11, 10, 7, 15), Scenes.seededShuffle(list, "2026-12-15:p1"))
        assertEquals(listOf(0, 9, 18, 8, 10, 16, 4, 5, 11, 7, 19, 3, 15, 17, 12, 2, 14, 13, 1, 6), Scenes.seededShuffle(list, "2026-12-15:local"))
        assertEquals(listOf(18, 19, 15, 17, 10, 12, 11, 13, 7, 0, 5, 1, 4, 16, 2, 14, 3, 8, 9, 6), Scenes.seededShuffle(list, "été:é"))
    }

    @Test
    fun graineDuJourEtDuProfil() {
        assertEquals("2026-12-15:p1", Scenes.seed(CivilDate(2026, 12, 15), "p1"))
        assertEquals("2026-12-15:local", Scenes.seed(CivilDate(2026, 12, 15), null))
    }

    @Test
    fun scenesVuesEnFinDeTirage() {
        val seed = "2026-12-15:p1"
        val first = Scenes.dailyPick(SceneCatalog.ALL, seed, emptyMap())
        val seen = first.associate { it.id to 1L }
        val next = Scenes.dailyPick(SceneCatalog.ALL, seed, seen)
        assertTrue(next.none { it.id in seen })
        assertEquals(emptyMap(), Scenes.freshSeen(mapOf("a" to 0L), Scenes.SEEN_TTL_MS))
    }

    @Test
    fun humeursAlterneesQuandCEstPossible() {
        val a = SceneDef("a", "tt1", 2000, "q", moods = listOf(SceneMood.Rire))
        val b = SceneDef("b", "tt2", 2000, "q", moods = listOf(SceneMood.Rire))
        val c = SceneDef("c", "tt3", 2000, "q", moods = listOf(SceneMood.Action))
        assertEquals(listOf("a", "c", "b"), Scenes.spreadMoods(listOf(a, b, c)).map { it.id })
    }

    @Test
    fun repliqueDansLaLangueEtFenetre() {
        val def = SceneDef("x", "tt1", 1999, "There is no spoon", fr = "La cuillère n'existe pas", before = 10, after = 20)
        assertEquals("La cuillère n'existe pas", Scenes.line(def, "fr"))
        assertEquals("There is no spoon", Scenes.line(def, "en"))
        assertEquals(SceneWindow(90, 120), Scenes.window(def, 100.0))
        assertEquals(SceneMood.Epique, SceneMood.of("inconnue"))
    }

    @Test
    fun cinemaFrancaisEtRangeesParId() {
        val fr = Scenes.french(SceneCatalog.ALL)
        assertTrue(fr.isNotEmpty())
        assertTrue(fr.all { it.en != null })
        assertEquals(fr, Scenes.forRow(SceneCatalog.ALL, Scenes.FRENCH_ROW_ID, "2026-12-15:local"))
        val rire = Scenes.forRow(SceneCatalog.ALL, SceneMood.Rire.id, "2026-12-15:local")
        assertTrue(rire.isNotEmpty())
        assertTrue(rire.all { SceneMood.Rire in it.moods })
    }
}
