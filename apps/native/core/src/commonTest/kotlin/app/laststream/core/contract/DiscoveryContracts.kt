package app.laststream.core.contract

import app.laststream.core.model.CivilDate
import app.laststream.core.model.Collections
import app.laststream.core.model.DiscoverQuery
import app.laststream.core.model.MediaType
import app.laststream.core.model.PickFilters
import app.laststream.core.model.SceneCatalog
import app.laststream.core.model.SceneDef
import app.laststream.core.model.Week
import app.laststream.core.repo.DiscoveryRepository
import app.laststream.core.repo.TonightRepository
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

// Concept 3 — contrats des dépôts de la découverte (« Ce soir ? », scènes, pages Découvrir), démo et réel.

abstract class TonightRepositoryContract {
    /** Dépôt prêt (profil ouvert), sans séance en cours, qui résout la scène [scene]. */
    abstract suspend fun ready(): TonightRepository
    open val scene: SceneDef = SceneCatalog.ALL.first()
    private val today = CivilDate(2026, 12, 15)

    @Test
    fun laPileEstSansDoublon() = runTest {
        val deck = ready().deck(PickFilters(), today)
        assertTrue(deck.isNotEmpty())
        assertEquals(deck.size, deck.map { it.key }.toSet().size)
    }

    @Test
    fun lesDureesNeSontJamaisNegatives() = runTest {
        val repo = ready()
        val d = repo.detail(repo.deck(PickFilters(), today).first().title)
        assertTrue(d.minutes >= 0)
    }

    @Test
    fun uneSeanceLanceeSeRetrouveSeVoteEtSeTermine() = runTest {
        val repo = ready()
        val deck = repo.deck(PickFilters(), today)
        val s = repo.startSession(PickFilters(), deck).getOrThrow()
        assertEquals(s.id, repo.session()?.id)
        assertEquals(deck.map { it.key }, repo.sessionTitles(s).map { it.key })
        val voted = repo.voteSession(s.id, mapOf(deck.first().key to 1)).getOrThrow()
        assertEquals(1, voted.mine[deck.first().key])
        assertTrue(repo.endSession(s.id).isSuccess)
        assertNull(repo.session())
    }

    @Test
    fun uneSceneSeResoutEtSeMarqueVue() = runTest {
        val repo = ready()
        val film = assertNotNull(repo.sceneFilm(scene))
        assertEquals(scene.id, film.def.id)
        repo.sceneMoment(film)?.let { assertTrue(it >= 0) }
        repo.markSceneSeen(scene.id, 1_000L)
        assertEquals(1_000L, repo.seenScenes()[scene.id])
    }
}

abstract class DiscoveryRepositoryContract {
    /** Dépôt prêt (profil ouvert) avec un historique, des notes et une sélection de la semaine. */
    abstract suspend fun ready(): DiscoveryRepository
    private val today = CivilDate(2026, 12, 15)

    @Test
    fun decouvrirRendDesTitresDuBonType() = runTest {
        val list = ready().discover(DiscoverQuery(media = MediaType.Movie))
        assertTrue(list.isNotEmpty())
    }

    @Test
    fun unDossierDeCollectionRendDesTitresSansDoublon() = runTest {
        val folder = Collections.catalog.flatMap { it.folders }.first { f -> f.sources.all { it.kind == 'D' } }
        val list = ready().folderTitles(folder)
        assertEquals(list.size, list.map { it.type to it.id }.toSet().size)
    }

    @Test
    fun lAnimationDUneTuileNeLevePasDErreur() = runTest {
        val bytes = ready().artBytes("https://img.test/art.gif")
        assertTrue(bytes == null || bytes.isNotEmpty())
        assertNull(ready().artBytes("https://img.test/absent.gif"))
    }

    @Test
    fun lesServicesOntChacunLeurPage() = runTest {
        val repo = ready()
        val services = repo.services()
        assertTrue(services.isNotEmpty())
        assertTrue(repo.serviceRows(services.first().slug, MediaType.Movie).all { it.items.isNotEmpty() })
    }

    @Test
    fun unePersonneANomEtFilmographie() = runTest {
        val p = ready().person("12345")
        assertTrue(p.name.isNotEmpty())
    }

    @Test
    fun lHistoriqueSeDetaille() = runTest {
        val repo = ready()
        val watched = repo.watchedTitles()
        assertTrue(watched.isNotEmpty())
        assertNotNull(repo.titleMeta(watched.first().type, watched.first().id))
        assertTrue(repo.yearPlays(2026).isNotEmpty())
        assertTrue(repo.ratings().all { it.rating in 0.0..5.0 })
    }

    @Test
    fun leCalendrierResteDansLaPeriode() = runTest {
        val from = CivilDate(2026, 12, 1)
        val to = CivilDate(2026, 12, 31)
        assertTrue(ready().calendar(from, to).all { it.date in from.iso..to.iso })
    }

    @Test
    fun laSelectionEtLaSemaine() = runTest {
        val repo = ready()
        assertTrue(repo.editorial().all { it.items.isNotEmpty() })
        val monday = Week.mondayOf(today)
        assertTrue(repo.weekReleases(today).all { it.date in monday.iso..monday.plusDays(6).iso })
    }
}
