package app.laststream.core.demo

import app.laststream.core.model.CalEvent
import app.laststream.core.model.CalKind
import app.laststream.core.model.Calendar
import app.laststream.core.model.CivilDate
import app.laststream.core.model.CollectionFolder
import app.laststream.core.model.DiscoverQuery
import app.laststream.core.model.EditorialRow
import app.laststream.core.model.HomeRow
import app.laststream.core.model.MediaType
import app.laststream.core.model.PersonCredit
import app.laststream.core.model.PersonExternalIds
import app.laststream.core.model.PersonPage
import app.laststream.core.model.PersonRef
import app.laststream.core.model.PersonRole
import app.laststream.core.model.ReleaseKind
import app.laststream.core.model.RowStyle
import app.laststream.core.model.StreamingService
import app.laststream.core.model.TitleMeta
import app.laststream.core.model.TitleRating
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.WatchedTitle
import app.laststream.core.model.Week
import app.laststream.core.model.WeekLane
import app.laststream.core.model.WeekRelease
import app.laststream.core.model.YearPlay
import app.laststream.core.repo.DiscoveryRepository

/**
 * Pages de découverte de démonstration, sur les films libres : un historique « vu » et des lectures de l'année factices
 * (statistiques, rétrospective, carte du goût), deux services, un réalisateur, des sorties autour de [today].
 */
class DemoDiscovery(private val titles: List<TitleSummary>, private val today: () -> CivilDate) : DiscoveryRepository {
    private val genreNames = listOf(listOf("Animation", "Comédie"), listOf("Fantastique", "Aventure"), listOf("Science-Fiction", "Action"), listOf("Animation", "Science-Fiction"), listOf("Comédie", "Drame"), listOf("Drame"))
    private val genreIds = listOf(listOf(16, 35), listOf(14, 12), listOf(878, 28), listOf(16, 878), listOf(35, 18), listOf(18))

    private fun at(i: Int) = titles[i % titles.size]

    override suspend fun discover(query: DiscoverQuery, page: Int): List<TitleSummary> =
        if (page > 1) emptyList() else titles.filter { it.type == query.media }.ifEmpty { titles }

    override suspend fun folderTitles(folder: CollectionFolder, page: Int): List<TitleSummary> =
        if (page > 1) emptyList() else titles.drop(folder.title.length % 3) + titles.take(folder.title.length % 3)

    override suspend fun services(): List<StreamingService> = listOf(
        StreamingService("netflix", "Netflix", "#E50914", false, listOf(8)),
        StreamingService("canal-plus", "Canal+", "#000000", true, listOf(381)),
    )

    override suspend fun serviceRows(slug: String, media: MediaType): List<HomeRow> = listOf(
        HomeRow("top", "Top du moment", titles, RowStyle.Landscape),
        HomeRow("new", "Nouveautés", titles.reversed()),
    )

    override suspend fun person(id: String): PersonPage = PersonPage(
        id = id, name = "Colin Levy", department = "Directing", gender = 2,
        biography = "Réalisateur et animateur, il a signé plusieurs films libres du Blender Institute.",
        birthday = "1990-05-12", birthPlace = "Californie, États-Unis",
        movies = titles.count { it.type == MediaType.Movie }, series = titles.count { it.type == MediaType.Series },
        firstYear = 2006, lastYear = 2019, averageRating = 7.1,
        popular = titles, recent = titles.sortedByDescending { it.year }, best = titles.reversed(), directed = titles.take(2),
        backdropUrl = titles.firstNotNullOfOrNull { it.backdropUrl } ?: "https://image.tmdb.org/t/p/w1280/sintel-bg.jpg",
        externalIds = PersonExternalIds(imdbId = "nm3541278", instagramId = "colinlevy", twitterId = "colinlevy"),
        photos = titles.mapNotNull { it.posterUrl }.ifEmpty { listOf("https://image.tmdb.org/t/p/w500/colin.jpg") },
        filmography = titles.mapIndexed { i, t ->
            PersonCredit(
                title = t,
                year = t.year,
                date = "${t.year ?: 2010}-01-01",
                roles = if (i < 2) listOf("Réalisateur", "Scénario") else listOf("Acteur"),
                character = if (i >= 2) "Narrateur" else null,
                popularity = (titles.size - i) * 10.0,
                votes = 250 - i * 20,
            )
        },
    )

    override suspend fun personWhy(id: String, language: String): String =
        if (language.startsWith("en")) "American director and animator behind Blender Institute open-source shorts like Sintel."
        else "Réalisateur et animateur américain, connu notamment pour le court métrage libre Sintel."

    override suspend fun watchedTitles(): List<WatchedTitle> {
        val now = today().epochDay * 86_400_000L
        return titles.mapIndexed { i, t -> WatchedTitle(t.type, t.id, if (t.type == MediaType.Series) 6 else 1, now - i * 86_400_000L * 9 + 20 * 3_600_000L) }
    }

    override suspend fun titleMeta(type: MediaType, id: String): TitleMeta? {
        val i = titles.indexOfFirst { it.id == id }.takeIf { it >= 0 } ?: return null
        val t = titles[i]
        return TitleMeta(
            key = (if (type == MediaType.Series) "tv:" else "movie:") + id, name = t.title, year = t.year ?: 0,
            runtime = if (type == MediaType.Movie) 10 + i * 3 else 0, episodeRuntime = if (type == MediaType.Series) 22 else 0,
            episodes = if (type == MediaType.Series) 8 else 0, genres = genreNames[i % genreNames.size], genreIds = genreIds[i % genreIds.size],
            people = listOf(PersonRef("p-levy", "Colin Levy", PersonRole.Director), PersonRef("p-voice", "Halina Reijn", PersonRole.Cast)),
            posterUrl = t.posterUrl,
        )
    }

    override suspend fun yearPlays(year: Int): List<YearPlay> = (0 until 24).map { i ->
        val t = at(i)
        val day = CivilDate(year, 1 + i % 12, 1 + i % 27).epochDay
        YearPlay(t.type, t.id, if (t.type == MediaType.Series) 1 else 0, if (t.type == MediaType.Series) 1 + i else 0, 12 + i, true, day * 86_400_000L + (21 + i % 3) * 3_600_000L)
    }

    private val rated = titles.mapIndexed { i, t -> TitleRating(t.type, t.id, 5.0 - i % 4) }.toMutableList()

    override suspend fun ratings(): List<TitleRating> = rated.toList()

    override suspend fun setRating(title: TitleSummary, stars: Double?): Result<Unit> {
        rated.removeAll { it.type == title.type && it.id == title.id }
        if (stars != null) rated += TitleRating(title.type, title.id, stars)
        return Result.success(Unit)
    }

    override suspend fun calendar(from: CivilDate, to: CivilDate): List<CalEvent> {
        val d = today()
        val events = listOf(
            CalEvent(d.iso, CalKind.Episode, at(5), Calendar.episodeLabel(1, 4), season = 1, episode = 4, episodeTitle = "Le dégel"),
            CalEvent(d.plusDays(2).iso, CalKind.Movie, at(0), release = ReleaseKind.Streaming),
            CalEvent(d.plusDays(5).iso, CalKind.Episode, at(5), Calendar.episodeLabel(1, 5), season = 1, episode = 5),
            CalEvent(d.plusDays(9).iso, CalKind.Person, at(2), "Colin Levy"),
            CalEvent(d.plusDays(-3).iso, CalKind.Movie, at(1), release = ReleaseKind.Cinema),
        )
        return events.filter { it.date >= from.iso && it.date <= to.iso }
    }

    override suspend fun editorial(): List<EditorialRow> = listOf(
        EditorialRow("demo-libres", "Petits bijoux libres", "Des courts métrages d’animation à voir d’une traite.", titles),
        EditorialRow("demo-sf", "Robots et rêves", "Quand la science-fiction se fait poétique.", titles.reversed()),
    )

    override suspend fun weekReleases(today: CivilDate): List<WeekRelease> {
        val monday = Week.mondayOf(today)
        return titles.mapIndexed { i, t ->
            val lane = if (t.type == MediaType.Series) WeekLane.Series else if (i % 2 == 0) WeekLane.Cinema else WeekLane.Digital
            WeekRelease(monday.plusDays(i % 7).iso, lane, t)
        }
    }
}
