package app.laststream.core.contract

import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.AuthRepository
import app.laststream.core.repo.AuthState
import app.laststream.core.repo.CatalogRepository
import app.laststream.core.repo.LibraryRepository
import app.laststream.core.repo.Settings
import app.laststream.core.repo.SourceRepository
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertSame
import kotlin.test.assertTrue

// Concept 3 — Contrats : ce que l'interface (core.repo) PROMET, quelle que soit l'implémentation. Chaque suite est
// abstraite et exécutée sur toutes les implémentations (démo, réelle sur faux serveur, fichier…) : voir Implementations.kt.

abstract class AuthRepositoryContract {
    /** Dépôt neuf, déconnecté, qui accepte [email] / [password] et dont le compte a le profil sans PIN [profileId]. */
    abstract suspend fun fresh(): AuthRepository
    abstract val email: String
    abstract val password: String
    abstract val profileId: String

    private suspend fun signedIn(): AuthRepository = fresh().also { assertTrue(it.signIn(email, password).isSuccess) }

    @Test
    fun connexionReussieDonneUnCompte() = runTest {
        assertIs<AuthState.SignedIn>(signedIn().state.value)
    }

    @Test
    fun choisirUnProfilLOuvre() = runTest {
        val auth = signedIn()
        auth.selectProfile(profileId)
        assertEquals(profileId, assertIs<AuthState.SignedIn>(auth.state.value).profile?.id)
    }

    @Test
    fun quitterLeProfilGardeLeCompte() = runTest {
        val auth = signedIn()
        auth.selectProfile(profileId)
        auth.leaveProfile()
        assertNull(assertIs<AuthState.SignedIn>(auth.state.value).profile)
    }

    @Test
    fun deconnexion() = runTest {
        val auth = signedIn()
        auth.signOut()
        assertEquals(AuthState.SignedOut, auth.state.value)
    }
}

abstract class CatalogRepositoryContract {
    abstract suspend fun ready(): CatalogRepository
    abstract val movieId: String
    abstract val seriesId: String
    abstract val season: Int

    @Test
    fun laFicheEstCelleDemandee() = runTest {
        val d = ready().detail(MediaType.Movie, movieId)
        assertEquals(movieId, d.summary.id)
        assertEquals(MediaType.Movie, d.summary.type)
    }

    @Test
    fun lesEpisodesSontCeuxDeLaSaison() = runTest {
        val eps = ready().episodes(seriesId, season)
        assertTrue(eps.isNotEmpty())
        assertTrue(eps.all { it.season == season }, "épisode d'une autre saison : $eps")
        assertEquals(eps.map { it.number }.distinct(), eps.map { it.number }, "épisode en double")
    }
}

abstract class LibraryRepositoryContract {
    abstract suspend fun ready(): LibraryRepository

    /** Titre absent de « Ma liste » au départ. */
    abstract val title: TitleSummary

    @Test
    fun ajouterEstVisibleEtIdempotent() = runTest {
        val lib = ready()
        lib.setInMyList(title, true)
        lib.setInMyList(title, true)
        assertEquals(1, lib.myList.value.count { it.id == title.id })
    }

    @Test
    fun retirerEnleveDeLaListe() = runTest {
        val lib = ready()
        lib.setInMyList(title, true)
        lib.setInMyList(title, false)
        assertTrue(lib.myList.value.none { it.id == title.id })
    }
}

abstract class SourceRepositoryContract {
    abstract suspend fun ready(): SourceRepository
    abstract val request: PlayRequest

    @Test
    fun lesSourcesOntUnLienUnique() = runTest {
        val list = ready().streams(request)
        assertTrue(list.isNotEmpty())
        assertTrue(list.all { it.url.isNotBlank() }, "source sans lien : $list")
        assertEquals(list.map { it.url }.distinct(), list.map { it.url }, "source en double")
    }
}

abstract class SettingsContract {
    abstract fun fresh(): Settings

    @Test
    fun relitCeQuiEstEcrit() {
        val s = fresh()
        s.set("contrat.a", "1")
        s.set("contrat.b", "2")
        assertEquals("1", s.get("contrat.a"))
        assertEquals("2", s.get("contrat.b"))
    }

    @Test
    fun nullEfface() {
        val s = fresh()
        s.set("contrat.a", "1")
        s.set("contrat.a", null)
        assertNull(s.get("contrat.a"))
        assertNull(s.get("contrat.jamais"))
    }
}

abstract class AppGraphContract {
    abstract fun graph(): AppGraph

    @Test
    fun lesDepotsSontStables() {
        val g = graph()
        assertSame(g.auth, g.auth)
        assertSame(g.catalog, g.catalog)
        assertSame(g.library, g.library)
        assertSame(g.sources, g.sources)
        assertSame(g.settings, g.settings)
        assertSame(g.tonight, g.tonight)
        assertSame(g.discovery, g.discovery)
    }

        assertSame(g.tv, g.tv)
        assertSame(g.streaming, g.streaming)
    }

        assertSame(g.social, g.social)
        assertSame(g.social.messages, g.social.messages)
        assertSame(g.social.evenings, g.social.evenings)
        assertSame(g.party, g.party)
    }
}
