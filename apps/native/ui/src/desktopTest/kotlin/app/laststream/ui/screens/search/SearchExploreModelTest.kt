package app.laststream.ui.screens.search

import app.laststream.core.model.MediaType
import app.laststream.core.model.StreamingService
import app.laststream.core.model.TitleSummary
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class SearchExploreModelTest {
    private val items = listOf(
        TitleSummary("1", MediaType.Movie, "Dune", year = 2021, rating = 8.2),
        TitleSummary("2", MediaType.Movie, "Dune: Part Two", year = 2024, rating = 8.8),
        TitleSummary("3", MediaType.Series, "Dune: Prophecy", year = 2024, rating = 7.1),
        TitleSummary("4", MediaType.Movie, "Old Classic", year = 1965, rating = 7.9),
        TitleSummary("5", MediaType.Movie, "Low Score", year = 1995, rating = 5.0),
        TitleSummary("1", MediaType.Movie, "Dune", year = 2021, rating = 8.2), // duplicate
    )

    @Test
    fun normTitleAndTitleMatch() {
        assertEquals("amelie poulain", SearchExploreModel.normTitle("Amélie Poulain !"))
        assertEquals(100, SearchExploreModel.titleMatch("Dune", "dune"))
        assertEquals(60, SearchExploreModel.titleMatch("Dune: Part Two", "dune"))
        assertEquals(35, SearchExploreModel.titleMatch("The Great Dune", "dune great"))
        assertEquals(20, SearchExploreModel.titleMatch("Sanddune", "dune"))
        assertEquals(0, SearchExploreModel.titleMatch("Inception", "dune"))
        assertEquals(0, SearchExploreModel.titleMatch("Dune", ""))
    }

    @Test
    fun studioCandidateCompanyMatchesAndDescription() {
        assertEquals("Disney", SearchExploreModel.studioCandidate("Disney"))
        assertEquals("disney", SearchExploreModel.studioCandidate("tous les films de Disney"))
        assertNull(SearchExploreModel.studioCandidate("ab"))
        assertNull(SearchExploreModel.studioCandidate("tous les films"))
        assertNull(SearchExploreModel.studioCandidate(""))

        assertTrue(SearchExploreModel.companyMatches("Walt Disney Pictures", "disney"))
        assertTrue(SearchExploreModel.companyMatches("Studio Ghibli", "ghibli"))
        assertFalse(SearchExploreModel.companyMatches("Pixar", "disney"))
        assertFalse(SearchExploreModel.companyMatches("", "disney"))

        assertTrue(SearchExploreModel.looksLikeDescription("le film avec un robot dans les annees 80"))
        assertTrue(SearchExploreModel.looksLikeDescription("un deux trois quatre cinq six sept"))
        assertFalse(SearchExploreModel.looksLikeDescription("Dune"))
        assertFalse(SearchExploreModel.looksLikeDescription("star wars empire strikes"))
    }

    @Test
    fun applyFiltersAndSort() {
        val all = SearchExploreModel.applyFilters(items, "dune", SearchFilters())
        assertEquals(5, all.size)
        assertEquals("1", all.first().id)

        val moviesOnly = SearchExploreModel.applyFilters(items, "", SearchFilters(media = SearchMediaFilter.Movies))
        assertTrue(moviesOnly.all { it.type == MediaType.Movie })
        assertEquals(4, moviesOnly.size)

        val seriesOnly = SearchExploreModel.applyFilters(items, "", SearchFilters(media = SearchMediaFilter.Series))
        assertEquals(listOf("3"), seriesOnly.map { it.id })

        val peopleOnly = SearchExploreModel.applyFilters(items, "dune", SearchFilters(media = SearchMediaFilter.People))
        assertTrue(peopleOnly.isEmpty())

        val before1970 = SearchExploreModel.applyFilters(items, "", SearchFilters(decade = "before"))
        assertEquals(listOf("4"), before1970.map { it.id })

        val nineties = SearchExploreModel.applyFilters(items, "", SearchFilters(decade = "1990"))
        assertEquals(listOf("5"), nineties.map { it.id })

        val highRated = SearchExploreModel.applyFilters(items, "", SearchFilters(minRating = 8, sort = SearchSort.Rating))
        assertEquals(listOf("2", "1"), highRated.map { it.id })

        val byDate = SearchExploreModel.applyFilters(items, "", SearchFilters(sort = SearchSort.Date))
        assertEquals(2024, byDate.first().year)

        val byPop = SearchExploreModel.applyFilters(items, "", SearchFilters(sort = SearchSort.Popularity))
        assertEquals("1", byPop.first().id)
    }

    @Test
    fun discoverQueryPaginationCollectionsAndLabels() {
        val services = listOf(StreamingService("netflix", "Netflix", "#E50914", false, listOf(8, 1796)))
        val filters = SearchFilters(
            media = SearchMediaFilter.Series,
            genre = 18,
            decade = "2020",
            minRating = 7,
            serviceSlug = "netflix",
            sort = SearchSort.Rating,
        )
        assertTrue(filters.hasActiveFilters)
        assertTrue(filters.hasDiscoverCriteria)
        assertEquals(6, filters.activeCount)
        assertFalse(SearchFilters().hasActiveFilters)
        assertFalse(SearchFilters().hasDiscoverCriteria)

        val dq = SearchExploreModel.toDiscoverQuery(filters, services)
        assertEquals(MediaType.Series, dq.media)
        assertEquals(18, dq.genre)
        assertEquals("2020", dq.decade)
        assertEquals(7, dq.minRating)
        assertEquals("8|1796", dq.providers)
        assertEquals("rating", dq.sort)

        val dqDate = SearchExploreModel.toDiscoverQuery(SearchFilters(sort = SearchSort.Date), services)
        assertEquals("recent", dqDate.sort)
        val dqPop = SearchExploreModel.toDiscoverQuery(SearchFilters(sort = SearchSort.Popularity), services)
        assertEquals("popularity", dqPop.sort)

        val bigList = (1..25).map { TitleSummary("$it", MediaType.Movie, "Film $it") }
        val (page1, more1) = SearchExploreModel.paginate(bigList, SearchExploreModel.PAGE_SIZE)
        assertEquals(SearchExploreModel.PAGE_SIZE, page1.size)
        assertTrue(more1)
        val (page2, more2) = SearchExploreModel.paginate(bigList, SearchExploreModel.PAGE_SIZE * 2)
        assertEquals(25, page2.size)
        assertFalse(more2)

        assertTrue(SearchExploreModel.matchingCollections("a").isEmpty())
        assertTrue(SearchExploreModel.matchingCollections("disney").isNotEmpty())

        for (m in SearchMediaFilter.entries) {
            assertTrue(SearchExploreModel.mediaLabel(m, true).isNotBlank())
            assertTrue(SearchExploreModel.mediaLabel(m, false).isNotBlank())
        }
        for (s in SearchSort.entries) {
            assertTrue(SearchExploreModel.sortLabel(s, true).isNotBlank())
            assertTrue(SearchExploreModel.sortLabel(s, false).isNotBlank())
        }
        assertEquals("Avant 1970", SearchExploreModel.decadeLabel("before", true))
        assertEquals("Before 1970", SearchExploreModel.decadeLabel("before", false))
        assertEquals("Années 2020", SearchExploreModel.decadeLabel("2020", true))
        assertEquals("2020s", SearchExploreModel.decadeLabel("2020", false))
        assertEquals("Comédie", SearchExploreModel.genreLabel("comedy", true))
        assertEquals("Comedy", SearchExploreModel.genreLabel("comedy", false))
        assertEquals("custom", SearchExploreModel.genreLabel("custom", true))
        assertEquals("Frissons", SearchExploreModel.moodLabel(SearchExploreModel.MOODS.first(), true))
        assertEquals("Thrills", SearchExploreModel.moodLabel(SearchExploreModel.MOODS.first(), false))
    }

    @Test
    fun paritySuggestionsBestHitCountsRecentAndStudio() {
        assertTrue(SearchParityModel.suggestionsFor("d", items).isEmpty())
        val sugg = SearchParityModel.suggestionsFor("dun", items)
        assertEquals(listOf("Dune", "Dune: Part Two", "Dune: Prophecy"), sugg)

        val exactExcluded = SearchParityModel.suggestionsFor("Dune", items)
        assertEquals(listOf("Dune: Part Two", "Dune: Prophecy"), exactExcluded)

        val best = SearchParityModel.pickBest(items, "dune")
        assertEquals("1", best?.id)
        assertNull(SearchParityModel.pickBest(items, "nomatch"))
        assertNull(SearchParityModel.pickBest(items, ""))

        val counts = SearchParityModel.mediaCounts(items)
        assertEquals(5, counts[SearchMediaFilter.All])
        assertEquals(4, counts[SearchMediaFilter.Movies])
        assertEquals(1, counts[SearchMediaFilter.Series])
        assertEquals(0, counts[SearchMediaFilter.People])
        assertEquals("5+", SearchParityModel.formatCount(5, hasMore = true))
        assertEquals("5", SearchParityModel.formatCount(5, hasMore = false))
        assertEquals("0", SearchParityModel.formatCount(0, hasMore = true))

        assertEquals("Disney", SearchParityModel.studioHeader("tous les films de Disney", items))
        assertNull(SearchParityModel.studioHeader("Disney", emptyList()))

        val r1 = SearchParityModel.recordRecent(emptyList(), "Dune")
        val r2 = SearchParityModel.recordRecent(r1, "Pixar")
        val r3 = SearchParityModel.recordRecent(r2, "dune")
        assertEquals(listOf("dune", "Pixar"), r3)
        assertEquals(listOf("dune", "Pixar"), SearchParityModel.parseRecent(SearchParityModel.encodeRecent(r3)))
        assertEquals(0xFFE50914L, SearchParityModel.parseHexColor("#E50914"))
        assertEquals(0xFF1E2433L, SearchParityModel.parseHexColor("bad"))
    }
}
