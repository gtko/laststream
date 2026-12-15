package app.laststream.core.demo

import app.laststream.core.model.CivilDate
import app.laststream.core.model.MediaType
import app.laststream.core.model.PickCard
import app.laststream.core.model.PickDetail
import app.laststream.core.model.PickFilters
import app.laststream.core.model.PickMember
import app.laststream.core.model.PickSession
import app.laststream.core.model.PickSessionFilters
import app.laststream.core.model.PickTitle
import app.laststream.core.model.SceneDef
import app.laststream.core.model.SceneFilm
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.TonightRepository

/**
 * « Ce soir ? » et « Scènes cultes » de démonstration : piles tirées des films libres, séance à plusieurs en mémoire
 * (un second membre factice garde tout ce qui est pair : matchs prévisibles), chaque scène résolue sur un film libre.
 */
class DemoTonight(private val titles: List<TitleSummary>) : TonightRepository {
    private val genres = listOf(listOf(16, 35), listOf(14, 12), listOf(878, 28), listOf(16, 878), listOf(35, 18), listOf(18))
    private var current: PickSession? = null
    private val seen = LinkedHashMap<String, Long>()

    private fun pickOf(t: TitleSummary, i: Int) = PickTitle(t.copy(rating = 6.5 + i % 4 * 0.5), genres[i % genres.size])

    override suspend fun deck(filters: PickFilters, today: CivilDate): List<PickTitle> {
        val all = titles.mapIndexed { i, t -> pickOf(t, i) }
        // Une seule série de démonstration : la pile garde alors tous les titres (le duel en demande deux).
        return all.filter { it.title.type == filters.media }.takeIf { it.size >= 2 } ?: all
    }

    override suspend fun detail(title: TitleSummary) = PickDetail(if (title.type == MediaType.Series) 24 else 12 + title.title.length, listOf("Animation", "Court métrage"))

    override suspend fun session(): PickSession? = current

    override suspend fun startSession(filters: PickFilters, deck: List<PickTitle>): Result<PickSession> {
        val cards = deck.map { PickCard(it.key, it.title.title, y = it.title.year?.toString()) }
        val members = listOf(PickMember("p1", "Démo", "#7C5CFF"), PickMember("p2", "Enfants", "#FFB020"))
        val media = if (filters.media == MediaType.Series) "tv" else "movie"
        return Result.success(PickSession("demo-pick", "p1", PickSessionFilters(media, filters.mood, filters.length), cards, members, joined = true).also { current = it })
    }

    override suspend fun joinSession(id: String): Result<PickSession> =
        current?.takeIf { it.id == id }?.let { Result.success(it.copy(joined = true).also { s -> current = s }) } ?: Result.failure(NoSuchElementException(id))

    override suspend fun voteSession(id: String, votes: Map<String, Int>): Result<PickSession> {
        val s = current?.takeIf { it.id == id } ?: return Result.failure(NoSuchElementException(id))
        val mine = s.mine + votes
        val other = s.deck.filterIndexed { i, _ -> i % 2 == 0 }.map { it.k }.toSet()
        val matches = mine.filter { (k, v) -> v == 1 && k in other }.keys.toList()
        val members = s.members.map { if (it.id == "p1") it.copy(voted = mine.size) else it.copy(voted = s.deck.size) }
        return Result.success(s.copy(mine = mine, matches = matches, members = members).also { current = it })
    }

    override suspend fun endSession(id: String): Result<Unit> {
        if (current?.id == id) current = null
        return Result.success(Unit)
    }

    override fun sessionTitles(session: PickSession): List<PickTitle> {
        val byKey = titles.mapIndexed { i, t -> pickOf(t, i) }.associateBy { it.key }
        return session.deck.mapNotNull { byKey[it.k] }
    }

    override suspend fun sceneFilm(def: SceneDef): SceneFilm? {
        val movies = titles.filter { it.type == MediaType.Movie }
        if (movies.isEmpty()) return null
        val t = movies[(def.id.hashCode() and Int.MAX_VALUE) % movies.size]
        return SceneFilm(def, t.copy(year = def.year))
    }

    override suspend fun sceneMoment(film: SceneFilm): Double? = 60.0 + film.def.q.length

    override fun seenScenes(): Map<String, Long> = seen.toMap()

    override fun markSceneSeen(id: String, at: Long) {
        seen[id] = at
    }
}
