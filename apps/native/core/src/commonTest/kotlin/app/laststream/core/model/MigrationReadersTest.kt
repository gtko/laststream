package app.laststream.core.model

import app.laststream.core.data.zlibInflate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Lecture des exports et du champ « vus » de Stremio (mêmes formats que le web, data/migration/). */
class MigrationReadersTest {
    private fun kinds(b: MigrationBundle) = b.entries.map { "${it.title}:${it.type}:${it.category}" }

    @Test
    fun stremioBibliothequeVusEtProgression() {
        val b = MigrationReaders.parse(
            MigrationSource.Stremio,
            """{"result":[
              {"_id":"tt1","name":"Vu","type":"movie","state":{"timesWatched":2}},
              {"_id":"tt1","name":"Doublon","type":"movie","state":{}},
              {"_id":"tt2","name":"Neuf","type":"movie","state":{}},
              {"_id":"tt3","name":"Retiré","type":"movie","removed":true,"state":{"timeOffset":60000,"duration":120000}},
              {"_id":"tt4","name":"Série","type":"series","state":{"timeOffset":90500,"duration":3000000,"video_id":"tt4:2:5","watched":"tt4:2:5:7:abc"}},
              {"_id":"tt5","name":"Sans épisode","type":"series","removed":true,"state":{"timeOffset":5,"duration":9,"watched":"undefined:0:x"}},
              {"_id":"kitsu:9","name":"Anime","type":"series","state":{}},
              {"_id":"tv1","name":"Chaîne","type":"tv","state":{}},
              {"_id":"tv2","name":"Chaîne retirée","type":"tv","removed":true,"state":{}}]}""",
        )
        assertEquals(
            listOf(
                "Vu:Movie:Library", "Vu:Movie:Watched", "Neuf:Movie:Library", "Neuf:Movie:Watchlist", "Retiré:Movie:Progress",
                "Série:Series:Library", "Série:Series:Watched", "Série:Series:Progress", "Anime:Series:Library", "Chaîne:Movie:Library",
            ),
            kinds(b),
        )
        val progress = b.entries.first { it.title == "Série" && it.category == MigrationCategory.Progress }
        assertEquals(listOf(EpisodeRef(2, 5)), progress.episodes)
        assertEquals(90L to 3000L, progress.positionSec to progress.durationSec)
        assertEquals(listOf(MigrationProblem.NoIdentifier, MigrationProblem.UnsupportedType), b.entries.mapNotNull { it.skip })
        assertEquals(mapOf(MigrationCategory.Library to 3, MigrationCategory.Watchlist to 1, MigrationCategory.Watched to 2, MigrationCategory.Progress to 2), b.counts)
    }

    @Test
    fun simklJsonEtCsv() {
        val json = MigrationReaders.parse(
            MigrationSource.Simkl,
            """{"movies":[{"status":"completed","movie":{"title":"Film","ids":{"tmdb":"12","imdb":"tt12"}}},{"status":"plantowatch","movie":{"title":"Plus tard","ids":{"imdb":"tt13"}}},{"status":"dropped","movie":{"title":"Non","ids":{"tmdb":3}}},{"status":"completed","movie":{"title":"Inconnu","ids":{}}}],
               "shows":[{"status":"watching","show":{"title":"Série","ids":{"tvdb":77}},"seasons":[{"number":0,"episodes":[{"number":1}]},{"number":1,"episodes":[{"number":1},{"number":2}]}]}],
               "anime":[{"status":"completed","anime_type":"movie","show":{"title":"Anime film","ids":{"tmdb":8}}},{"status":"completed"}]}""",
        )
        assertEquals(
            listOf("Film:Movie:Library", "Film:Movie:Watched", "Plus tard:Movie:Watchlist", "Non:Movie:Library", "Inconnu:Movie:Library", "Série:Series:Library", "Série:Series:Watched", "Anime film:Movie:Library", "Anime film:Movie:Watched"),
            kinds(json),
        )
        assertEquals(MigrationRef(tmdb = 12, imdb = "tt12"), json.entries.first().ref)
        assertEquals(listOf(EpisodeRef(1, 1), EpisodeRef(1, 2)), json.entries[6].episodes)

        val csv = MigrationReaders.parse(
            MigrationSource.Simkl,
            "Title;Type;Status;IMDB;Season;Episode\r\n\"Le \"\"Film\"\"; suite\";movie;completed;tt1;;\nSérie;tv;watching;tt2;1;1\nSérie;tv;watching;tt2;1;2\n\n",
        )
        assertEquals(listOf("Le \"Film\"; suite:Movie:Library", "Le \"Film\"; suite:Movie:Watched", "Série:Series:Library", "Série:Series:Watched"), kinds(csv))
        assertEquals(listOf(EpisodeRef(1, 1), EpisodeRef(1, 2)), csv.entries.last().episodes)
        assertEquals(MigrationNote.NothingFound, MigrationReaders.parse(MigrationSource.Simkl, "a,b\n1,2").note)
    }

    @Test
    fun nuvioBibliothequeVusEtProgression() {
        val b = MigrationReaders.parse(
            MigrationSource.Nuvio,
            """{"data":{"library":[{"id":"tmdb:5","type":"movie","name":"Aimé","savedAtEpochMs":1,"listKeys":["favorites","my_watchlist"]},{"id":"x:1","type":"movie","name":"Addon","savedAtEpochMs":1},{"id":"tt8","type":"channel","name":"Chaîne","savedAtEpochMs":1}],
              "progress":[{"parentMetaId":"tt6","parentMetaType":"series","title":"En cours","videoId":"tt6:1:3","lastPositionMs":60000,"durationMs":600000},
                {"parentMetaId":"tt7","parentMetaType":"movie","title":"Fini","lastPositionMs":95,"durationMs":100},{"parentMetaId":"tt7","parentMetaType":"movie","lastPositionMs":0,"durationMs":100},
                {"parentMetaId":"tt7","parentMetaType":"series","lastPositionMs":5,"durationMs":100},{"parentMetaId":"z","parentMetaType":"movie","lastPositionMs":5,"durationMs":100},{"parentMetaId":"tt7","lastPositionMs":5,"durationMs":100}],
              "watched":[{"id":"tt9","type":"series","name":"Vue","entries":[{"season":1,"episode":1},{"season":0,"episode":2}]},{"id":"tt9","type":"series","entries":[]},{"id":"tt10","type":"movie","name":"Vu","markedAtEpochMs":1,"tmdbId":10,"imdbId":"tt10"},{"id":"q","type":"movie","markedAtEpochMs":1},{"id":"tt1","type":"radio","markedAtEpochMs":1}]}}""",
        )
        assertEquals(
            listOf(
                "Aimé:Movie:Library", "Aimé:Movie:Watchlist", "Aimé:Movie:Favorites", "Addon:Movie:Library", "Chaîne:Movie:Library",
                "En cours:Series:Progress", "Fini:Movie:Watched", "Vue:Series:Watched", "Vu:Movie:Watched",
            ),
            kinds(b),
        )
        assertEquals(listOf(EpisodeRef(1, 3)), b.entries.first { it.title == "En cours" }.episodes)
        assertEquals(MigrationRef(tmdb = 10, imdb = "tt10"), b.entries.last().ref)
    }

    @Test
    fun contenusIllisiblesOuVides() {
        for (s in MigrationSource.entries) {
            assertEquals(MigrationNote.Empty, MigrationReaders.parse(s, "  ").note)
            assertEquals(MigrationNote.Unreadable, MigrationReaders.parse(s, "{oups").note)
            assertEquals(MigrationNote.NothingFound, MigrationReaders.parse(s, """{"autre":1}""").note)
        }
        assertEquals(MigrationNote.NothingFound, MigrationReaders.parse(MigrationSource.Simkl, "[]").note)
        assertNull(MigrationRef.imdbOf("ttabc"))
        assertEquals(MigrationRef(tvdb = 4), MigrationRef.ofMediaId("tvdb:4"))
    }

    @Test
    fun champVuDeStremioRecaleSurLAncre() {
        val videos = listOf(BitfieldVideo("tt1:1:3", 1, 3), BitfieldVideo("tt1:1:1", 1, 1), BitfieldVideo("tt1:1:2", 1, 2), BitfieldVideo("tt1:0:1", 0, 1))
        // Bits 1 et 2 : S1E1 et S1E2 (le hors-série occupe le bit 0).
        assertEquals(listOf(EpisodeRef(1, 1), EpisodeRef(1, 2)), WatchedBitfield.decode("tt1:1:2:3:$BITS", videos, ::zlibInflate))
        // Hors-série ajouté depuis l'écriture : l'ancre était alors au bit 1.
        assertEquals(listOf(EpisodeRef(1, 2), EpisodeRef(1, 3)), WatchedBitfield.decode("tt1:1:2:2:$BITS", videos, ::zlibInflate))
        assertTrue(WatchedBitfield.decode("tt1:9:9:3:$BITS", videos, ::zlibInflate).isEmpty())
        assertTrue(WatchedBitfield.decode("illisible", videos, ::zlibInflate).isEmpty())
        assertTrue(WatchedBitfield.decode("tt1:1:2:x:$BITS", videos, ::zlibInflate).isEmpty())
    }

    private companion object {
        const val BITS = "eJxjAwAABwAH"
    }
}
