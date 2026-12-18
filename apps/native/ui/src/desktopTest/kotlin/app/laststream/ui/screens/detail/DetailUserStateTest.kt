package app.laststream.ui.screens.detail

import app.laststream.core.demo.DemoFollowRepository
import app.laststream.core.demo.DemoWatchedRepository
import app.laststream.core.model.Episode
import app.laststream.core.model.EpisodeRef
import app.laststream.core.model.FollowKind
import app.laststream.core.model.MediaType
import app.laststream.core.repo.FollowRepository
import app.laststream.core.repo.WatchedRepository
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class DetailUserStateTest {
    private class Failing(private val inner: WatchedRepository = DemoWatchedRepository()) : WatchedRepository by inner {
        override suspend fun isWatched(type: MediaType, tmdbId: String, episode: EpisodeRef?): Boolean = error("réseau")
        override suspend fun setWatched(type: MediaType, tmdbId: String, episode: EpisodeRef?, watched: Boolean) = error("réseau")
        override suspend fun setEpisodesWatched(type: MediaType, tmdbId: String, episodes: List<EpisodeRef>, watched: Boolean) = error("réseau")
    }

    /** Compte les écritures groupées pour vérifier « un appel par lot ». */
    private class Counting(private val inner: DemoWatchedRepository = DemoWatchedRepository()) : WatchedRepository by inner {
        val batches = mutableListOf<List<EpisodeRef>>()
        override suspend fun setEpisodesWatched(type: MediaType, tmdbId: String, episodes: List<EpisodeRef>, watched: Boolean) {
            batches += episodes
            inner.setEpisodesWatched(type, tmdbId, episodes, watched)
        }
    }

    private class FailingFollows(private val inner: FollowRepository = DemoFollowRepository()) : FollowRepository by inner {
        override suspend fun isFollowing(kind: FollowKind, tmdbId: String): Boolean = error("réseau")
        override suspend fun setFollowing(kind: FollowKind, tmdbId: String, title: String, following: Boolean) = error("réseau")
    }

    @Test
    fun filmBasculeEtSEcritDansLeDepot() = runTest {
        val repo = DemoWatchedRepository()
        val state = WatchedState(repo, MediaType.Movie, "603")
        state.load()
        assertFalse(state.title)
        assertTrue(state.toggleTitle())
        assertTrue(state.title && repo.isWatched(MediaType.Movie, "603"))
        assertTrue(state.toggleTitle())
        assertFalse(state.title || repo.isWatched(MediaType.Movie, "603"))
        repo.setWatched(MediaType.Movie, "603", watched = true)
        state.load()
        assertTrue(state.title)
    }

    @Test
    fun echecRetablitLEtatEtRendFaux() = runTest {
        val state = WatchedState(Failing(), MediaType.Series, "1399")
        state.load()
        assertFalse(state.title)
        val ref = EpisodeRef(1, 1)
        assertFalse(state.setEpisodes(listOf(ref), true, withTitle = true))
        // La marque locale est retirée : l'état connu du catalogue reprend la main.
        assertFalse(state.episode(ref, known = false))
        assertTrue(state.episode(ref, known = true))
        assertFalse(state.title)
    }

    @Test
    fun marquesLocalesPrimentSurLEtatConnuEtSeRetablissent() = runTest {
        val repo = DemoWatchedRepository()
        val state = WatchedState(repo, MediaType.Series, "1399")
        val refs = listOf(EpisodeRef(1, 1), EpisodeRef(1, 2))
        assertTrue(state.setEpisodes(refs, true, withTitle = true))
        assertTrue(state.episode(refs[0], known = false) && state.title && repo.isWatched(MediaType.Series, "1399", refs[1]))
        assertTrue(state.setEpisodes(listOf(refs[0]), false))
        assertFalse(state.episode(refs[0], known = true))
        assertTrue(state.episode(refs[1], known = false))
    }

    @Test
    fun filmEnEchecRetabliLeTitre() = runTest {
        val state = WatchedState(Failing(), MediaType.Movie, "603")
        assertFalse(state.toggleTitle())
        assertFalse(state.title)
    }

    @Test
    fun uneSerieEntiereSEcritEnUnSeulAppelEtSeDemarqueEnRetirantLeTitre() = runTest {
        val repo = Counting()
        val state = WatchedState(repo, MediaType.Series, "1399")
        val refs = (1..30).map { EpisodeRef(1 + it / 10, it) }
        assertTrue(state.setEpisodes(refs, true, withTitle = true))
        assertEquals(listOf(refs), repo.batches)
        assertTrue(state.title)
        assertTrue(state.setEpisodes(listOf(refs[0]), false))
        assertFalse(state.title)
        assertEquals(2, repo.batches.size)
    }

    @Test
    fun echecRestaureLesMarquesEtLeTitreDAvantLAppel() = runTest {
        val state = WatchedState(Counting(), MediaType.Series, "1399")
        val a = EpisodeRef(1, 1)
        assertTrue(state.setEpisodes(listOf(a), true, withTitle = true))
        val failing = WatchedState(Failing(), MediaType.Series, "1399")
        assertFalse(failing.setEpisodes(listOf(a), true, withTitle = true))
        assertFalse(failing.title)
        assertFalse(failing.episode(a, known = false))
        assertTrue(state.title && state.episode(a, known = false))
    }

    @Test
    fun suiviBasculeEtRevientEnCasDEchec() = runTest {
        val repo = DemoFollowRepository()
        val follow = FollowState(repo, FollowKind.Series, "1399", "Le Trône de fer")
        follow.load()
        assertFalse(follow.following)
        assertTrue(follow.toggle())
        assertTrue(follow.following && repo.isFollowing(FollowKind.Series, "1399"))
        val failing = FollowState(FailingFollows(), FollowKind.Movie, "1", "X")
        failing.load()
        assertFalse(failing.toggle())
        assertFalse(failing.following)
    }

    @Test
    fun episodesDiffusesSeulement() {
        val eps = listOf(
            Episode(1, 1, "a", airDate = "2024-01-01"), Episode(1, 2, "b", airDate = "2099-01-01"),
            Episode(1, 3, "c"), Episode(1, 4, "d", airDate = ""), Episode(1, 5, "e", airDate = "2026-12-15"),
        )
        assertEquals(listOf(EpisodeRef(1, 1), EpisodeRef(1, 3), EpisodeRef(1, 4), EpisodeRef(1, 5)), airedRefs(eps, "2026-12-15"))
    }
}
