package app.laststream.core.contract

import app.laststream.core.model.faces.CastFace
import app.laststream.core.model.faces.FaceEvent
import app.laststream.core.model.faces.FaceTitle
import app.laststream.core.repo.FaceRepository
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

// Concept 3 — contrat de « Qui est à l'écran ? » : démo (visages factices) et réel (faux moteur, faux internet).

abstract class FaceRepositoryContract {
    /** Dépôt prêt, qui reconnaît sur [frame] le premier rôle de [title] à gauche et le deuxième à droite. */
    abstract fun repo(): FaceRepository
    abstract val frame: ByteArray
    open val title = FaceTitle(
        "movie", "603",
        cast = listOf(
            CastFace("1", "Keanu Reeves", "Neo", "https://image.tmdb.org/t/p/w185/k.jpg"),
            CastFace("2", "Carrie-Anne Moss", "Trinity", "https://image.tmdb.org/t/p/w185/c.jpg"),
            CastFace("3", "Hugo Weaving", "Smith", "https://image.tmdb.org/t/p/w185/h.jpg"),
        ),
    )

    @Test
    fun lesVisagesSontNommesDeGaucheADroite() = runTest {
        val repo = repo()
        assertTrue(repo.supported)
        val events = mutableListOf<FaceEvent>()
        val a = repo.identify(frame, title) { events += it }
        assertTrue(a.width > 0 && a.height > 0)
        assertTrue(a.found >= a.matches.size && a.matches.size >= 2)
        assertTrue(a.matches.zipWithNext().all { (l, r) -> l.box.x <= r.box.x })
        assertEquals("1", a.matches.first().person?.id)
        assertTrue(!a.matches.first().likely)
        assertTrue(a.named >= 1)
        val ids = title.cast.map { it.id }.toSet()
        assertTrue(a.matches.mapNotNull { it.person?.id }.all { it in ids })
        assertTrue(events.any { it is FaceEvent.Spotted } && events.any { it is FaceEvent.Comparing })
        a.matches.forEach { m -> assertTrue(m.likeness in 0..100 && m.candidates.size <= 3) }
    }

    @Test
    fun uneDeuxiemeAnalyseDonneLaMemeReponse() = runTest {
        val repo = repo()
        val first = repo.identify(frame, title)
        repo.learn("1", first.matches.first().prints)
        val second = repo.identify(frame, title)
        assertEquals(first.matches.map { it.person?.id }, second.matches.map { it.person?.id })
        repo.forget()
        assertEquals(first.matches.map { it.person?.id }, repo.identify(frame, title).matches.map { it.person?.id })
    }

    @Test
    fun installationEtPreparation() = runTest {
        val repo = repo()
        assertTrue(repo.downloadBytes >= 0)
        repo.identify(frame, title)
        assertTrue(repo.installed())
        repo.warm(title)
    }
}
