package app.laststream.ui.screens

import app.laststream.core.demo.DemoGraph
import app.laststream.core.model.MediaType
import app.laststream.core.model.SceneCatalog
import app.laststream.core.model.Scenes
import app.laststream.core.model.TitleDetail
import app.laststream.core.model.TrailerVideo
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.CatalogRepository
import app.laststream.ui.screens.scenes.SCENE_FILTER_PILLS
import app.laststream.ui.screens.scenes.SCENE_MOOD_ROWS
import app.laststream.ui.screens.scenes.SceneMediaCache
import app.laststream.ui.screens.scenes.dailyScenes
import kotlinx.coroutines.runBlocking
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

class ScenesParityTest {
    @AfterTest
    fun tearDown() {
        SceneMediaCache.clear()
    }

    @Test
    fun mediaCacheResolvesAndCachesBackdropPerScene() = runBlocking {
        SceneMediaCache.clear()
        val base = DemoGraph()
        var detailCalls = 0
        val fakeCatalog = object : CatalogRepository by base.catalog {
            override suspend fun detail(type: MediaType, id: String): TitleDetail {
                detailCalls++
                val d = base.catalog.detail(type, id)
                return d.copy(
                    summary = d.summary.copy(backdropUrl = "https://image.tmdb.org/t/p/w1280/$id.jpg"),
                    trailers = listOf(TrailerVideo(key = "clip-$id", type = "Clip")),
                )
            }
        }
        val graph = object : AppGraph by base {
            override val catalog: CatalogRepository = fakeCatalog
        }
        val scene = SceneCatalog.ALL.first()
        val resolved = assertNotNull(SceneMediaCache.resolve(graph, scene))
        assertEquals("https://image.tmdb.org/t/p/w1280/${resolved.film.title.id}.jpg", resolved.backdropUrl)
        assertEquals("clip-${resolved.film.title.id}", resolved.officialClipKey)
        assertEquals(1, detailCalls)
        assertEquals(resolved, SceneMediaCache.peek(scene.id))
        assertEquals(resolved, SceneMediaCache.resolve(graph, scene))
        assertEquals(1, detailCalls, "expected catalog.detail to be cached per tmdbId")
    }

    @Test
    fun filterPillsAndMoodRowsMatchTauriSpec() {
        assertEquals(
            listOf("Tout", "Rire", "Frissons", "Épique", "Émotion", "Action", "Cinéma français"),
            SCENE_FILTER_PILLS.map { it.label(en = false) },
        )
        assertEquals(
            listOf("Pour rire", "Frissons", "Moments épiques", "Émotion", "Action", "Cinéma français"),
            SCENE_MOOD_ROWS.map { it.title(en = false) },
        )
        assertTrue(SCENE_MOOD_ROWS.all { it.hint(en = false).isNotBlank() && it.hint(en = true).isNotBlank() })
        val seed = "2026-12-17:local"
        SCENE_MOOD_ROWS.forEach { row ->
            assertTrue(Scenes.forRow(SceneCatalog.ALL, row.id, seed).isNotEmpty(), "row ${row.id} should not be empty")
        }
    }

    @Test
    fun dailyScenesReturnsTenNonSpoilerScenes() {
        val daily = dailyScenes(DemoGraph())
        assertEquals(10, daily.size)
        assertTrue(daily.none { it.spoiler })
    }
}
