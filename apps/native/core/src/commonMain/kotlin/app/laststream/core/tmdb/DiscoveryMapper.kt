package app.laststream.core.tmdb

import app.laststream.core.api.arr
import app.laststream.core.api.int
import app.laststream.core.api.long
import app.laststream.core.api.num
import app.laststream.core.api.obj
import app.laststream.core.api.objects
import app.laststream.core.api.str
import app.laststream.core.model.CalEvent
import app.laststream.core.model.CalKind
import app.laststream.core.model.Calendar
import app.laststream.core.model.MediaType
import app.laststream.core.model.PersonCredit
import app.laststream.core.model.PersonExternalIds
import app.laststream.core.model.PersonPage
import app.laststream.core.model.PersonRef
import app.laststream.core.model.PersonRole
import app.laststream.core.model.PickDetail
import app.laststream.core.model.PickTitle
import app.laststream.core.model.SceneDef
import app.laststream.core.model.SceneFilm
import app.laststream.core.model.TitleMeta
import app.laststream.core.model.TitleSummary
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** Réponses TMDB → modèles des pages de découverte (« Ce soir ? », scènes, personnalité, statistiques, calendrier). Pur. */
object DiscoveryMapper {

    private fun genreIds(raw: JsonObject): List<Int> =
        raw.arr("genre_ids").mapNotNull { (it as? JsonPrimitive)?.content?.toIntOrNull() }.ifEmpty { raw.objects("genres").mapNotNull { it.int("id") } }

    /** Titre d'une pile « Ce soir ? » ; null sans affiche (un titre sans affiche ne se présente pas). */
    fun pickTitle(raw: JsonObject, media: MediaType, ctx: LocaleContext): PickTitle? {
        if (raw.str("poster_path").isNullOrEmpty()) return null
        val t = TmdbMapper.summary(raw, ctx, media) ?: return null
        return PickTitle(t, genreIds(raw))
    }

    /** Fiche réduite : durée (d'un épisode pour une série) et deux genres. */
    fun pickDetail(raw: JsonObject, media: MediaType): PickDetail {
        val minutes = if (media == MediaType.Series) raw.arr("episode_run_time").firstOrNull()?.let { (it as? JsonPrimitive)?.content?.toIntOrNull() } else raw.int("runtime")
        return PickDetail(minutes ?: 0, raw.objects("genres").mapNotNull { it.str("name") }.take(2))
    }

    /** Film d'une scène : le premier résultat de la bonne année (±1 an), parmi `movie_results` ou `results`. */
    fun sceneFilm(def: SceneDef, page: JsonObject, ctx: LocaleContext): SceneFilm? {
        val hits = page.objects("movie_results").ifEmpty { page.objects("results") }.take(5)
        val hit = hits.firstOrNull { h ->
            val year = h.str("release_date")?.take(4)?.toIntOrNull()
            year != null && kotlin.math.abs(year - def.year) <= 1
        } ?: return null
        return TmdbMapper.summary(hit, ctx, MediaType.Movie)?.let { SceneFilm(def, it) }
    }

    /** Réponse `/lt/quote` : moment de la réplique (s) si le serveur l'a trouvée dans le bon film. */
    fun quoteMoment(raw: JsonObject?, tmdbId: String): Double? {
        val at = raw?.num("at")?.takeIf { it.isFinite() } ?: return null
        return if (raw.obj("item")?.long("id")?.toString() == tmdbId) at else null
    }

    /** Fiche « détail + crédits » → données de statistiques (dix premiers acteurs et le réalisateur ou créateur). */
    fun meta(raw: JsonObject, type: MediaType, ctx: LocaleContext, untitled: String): TitleMeta {
        val tv = type == MediaType.Series
        val date = raw.str("release_date") ?: raw.str("first_air_date") ?: ""
        val epRuntime = raw.arr("episode_run_time").firstOrNull()?.let { (it as? JsonPrimitive)?.content?.toIntOrNull() } ?: 0
        return TitleMeta(
            key = (if (tv) "tv:" else "movie:") + (raw.long("id") ?: 0),
            name = Titles.display(raw, ctx).ifEmpty { untitled },
            year = date.take(4).toIntOrNull() ?: 0,
            runtime = if (tv) 0 else raw.int("runtime") ?: 0,
            episodeRuntime = if (tv) epRuntime else 0,
            episodes = if (tv) raw.int("number_of_episodes") ?: 0 else 0,
            genres = raw.objects("genres").mapNotNull { it.str("name") },
            genreIds = genreIds(raw),
            people = people(raw, tv),
            posterUrl = TmdbImages.medium(raw.str("poster_path")),
        )
    }

    /** Créateurs (série) ou réalisateur (film), puis les dix premiers acteurs, sans doublon. */
    fun people(raw: JsonObject, tv: Boolean): List<PersonRef> {
        val people = LinkedHashMap<String, PersonRef>()
        fun add(p: JsonObject, role: PersonRole) {
            val id = p.long("id")?.toString() ?: return
            val name = p.str("name") ?: return
            if (id !in people) people[id] = PersonRef(id, name, role)
        }
        if (tv) raw.objects("created_by").forEach { add(it, PersonRole.Creator) }
        else raw.obj("credits")?.objects("crew").orEmpty().filter { it.str("job") == "Director" }.forEach { add(it, PersonRole.Director) }
        raw.obj("credits")?.objects("cast").orEmpty().take(10).forEach { add(it, PersonRole.Cast) }
        return people.values.toList()
    }

    private val NOISE_GENRES = setOf(10767, 10763)
    private val KID_GENRES = setOf(16, 10751, 10762)
    private val WRITING_JOBS = setOf("Writer", "Screenplay", "Story", "Creator", "Novel", "Characters", "Teleplay")
    private val SELF_RE = Regex(
        """\b(self|himself|herself|lui-même|elle-même|soi-même|archive|archives|footage|uncredited|non crédité)\b""",
        RegexOption.IGNORE_CASE,
    )

    private class CreditAcc(
        val title: TitleSummary,
        val date: String,
        val roles: LinkedHashSet<String> = LinkedHashSet(),
        var character: String? = null,
        var popularity: Double = 0.0,
        var votes: Int = 0,
        var noise: Boolean = false,
        var self: Boolean = false,
        var kidOk: Boolean = false,
    )

    private fun crewRole(job: String, dept: String): String = when {
        job == "Director" -> "Réalisateur"
        job in WRITING_JOBS || dept == "Writing" -> "Scénario"
        "Producer" in job || dept == "Production" -> "Production"
        else -> "Équipe"
    }

    private fun ensureCredit(map: MutableMap<Pair<MediaType, String>, CreditAcc>, c: JsonObject, ctx: LocaleContext): CreditAcc? {
        val mt = c.str("media_type")
        if (mt != "movie" && mt != "tv") return null
        val summary = TmdbMapper.summary(c, ctx) ?: return null
        return map.getOrPut(summary.type to summary.id) {
            val genres = genreIds(c)
            CreditAcc(
                title = summary,
                date = dateOf(c),
                popularity = c.num("popularity") ?: 0.0,
                votes = c.int("vote_count") ?: 0,
                noise = genres.any { it in NOISE_GENRES },
                kidOk = genres.any { it in KID_GENRES },
            )
        }
    }

    private fun addCastCredits(map: MutableMap<Pair<MediaType, String>, CreditAcc>, list: List<JsonObject>, ctx: LocaleContext) {
        for (c in list) {
            val e = ensureCredit(map, c, ctx) ?: continue
            e.roles.add("Acteur")
            val ch = c.str("character") ?: continue
            if (e.character == null) e.character = ch
            if (SELF_RE.containsMatchIn(ch)) e.self = true
        }
    }

    private fun personCredits(raw: JsonObject, ctx: LocaleContext, kidOnly: Boolean): List<PersonCredit> {
        val credits = raw.obj("combined_credits") ?: return emptyList()
        val map = LinkedHashMap<Pair<MediaType, String>, CreditAcc>()
        addCastCredits(map, credits.objects("cast"), ctx)
        for (c in credits.objects("crew")) {
            val e = ensureCredit(map, c, ctx) ?: continue
            e.roles.add(crewRole(c.str("job").orEmpty(), c.str("department").orEmpty()))
        }
        return map.values.filter { !it.noise && !it.self && (!kidOnly || it.kidOk) }.map {
            PersonCredit(it.title, it.title.year, it.date, it.roles.toList(), it.character, it.popularity, it.votes)
        }.sortedByDescending { it.date }
    }

    /** Fiche personne avec `combined_credits`, `images`, `external_ids` → page complète (parité `person.ts`). */
    fun person(
        raw: JsonObject,
        ctx: LocaleContext,
        today: String,
        kidOnly: Boolean = false,
        fallbackBiography: String? = null,
    ): PersonPage {
        val filmography = personCredits(raw, ctx, kidOnly)
        val real = filmography.filter { it.date.isNotEmpty() && it.date <= today }
        val rowsPool = real.filter { it.title.posterUrl != null }
        val years = real.mapNotNull { it.year }
        val known = real.filter { it.votes >= 50 }.sortedByDescending { it.popularity }.take(10)
        val ext = raw.obj("external_ids")
        val photos = raw.obj("images")?.objects("profiles").orEmpty()
            .mapNotNull { TmdbImages.medium(it.str("file_path")) }.distinct().take(20)
        return PersonPage(
            id = raw.long("id")?.toString() ?: "",
            name = raw.str("name") ?: "",
            photoUrl = TmdbImages.medium(raw.str("profile_path")),
            biography = raw.str("biography") ?: fallbackBiography?.takeIf { it.isNotBlank() },
            birthday = raw.str("birthday"), deathday = raw.str("deathday"), birthPlace = raw.str("place_of_birth"),
            department = raw.str("known_for_department"), gender = raw.int("gender") ?: 0,
            movies = real.count { it.title.type == MediaType.Movie }, series = real.count { it.title.type == MediaType.Series },
            firstYear = years.minOrNull(), lastYear = years.maxOrNull(),
            averageRating = known.mapNotNull { it.title.rating }.takeIf { it.isNotEmpty() }?.average(),
            popular = rowsPool.sortedByDescending { it.popularity }.map { it.title }.take(20),
            recent = rowsPool.sortedByDescending { it.date }.map { it.title }.take(20),
            best = rowsPool.filter { it.votes >= 100 }.sortedByDescending { it.title.rating ?: 0.0 }.map { it.title }.take(20),
            directed = rowsPool.filter { "Réalisateur" in it.roles }.sortedByDescending { it.date }.map { it.title }.take(20),
            backdropUrl = filmography.filter { it.title.backdropUrl != null }.maxByOrNull { it.popularity }?.title?.backdropUrl,
            externalIds = PersonExternalIds(ext?.str("imdb_id"), ext?.str("instagram_id"), ext?.str("twitter_id")),
            photos = photos,
            filmography = filmography,
        )
    }

    private fun dateOf(raw: JsonObject): String = (raw.str("release_date") ?: raw.str("first_air_date") ?: "").take(10)

    /** Sorties des titres d'une personne suivie (crédits combinés) entre [from] et [to]. */
    fun personEvents(raw: JsonObject, personName: String, from: String, to: String, ctx: LocaleContext): List<CalEvent> =
        (raw.objects("cast") + raw.objects("crew")).filter { it.str("poster_path") != null && dateOf(it) in from..to }
            .mapNotNull { c -> TmdbMapper.summary(c, ctx)?.let { CalEvent(dateOf(c), CalKind.Person, it, personName) } }
            .distinctBy { it.title.type to it.title.id }

    /** Épisodes d'une saison TMDB diffusés entre [from] et [to]. */
    fun seasonEvents(season: JsonObject, show: TitleSummary, from: String, to: String): List<CalEvent> {
        val n = season.int("season_number") ?: return emptyList()
        return season.objects("episodes").mapNotNull { e ->
            val date = e.str("air_date")?.take(10)?.takeIf { it in from..to } ?: return@mapNotNull null
            val ep = e.int("episode_number") ?: return@mapNotNull null
            CalEvent(date, CalKind.Episode, show, Calendar.episodeLabel(n, ep), season = n, episode = ep, episodeTitle = e.str("name"))
        }
    }

    /** Sorties d'un film suivi dans la région (types TMDB), sinon sa date de sortie générale. */
    fun movieEvents(raw: JsonObject, show: TitleSummary, region: String, from: String, to: String): List<CalEvent> {
        val country = raw.obj("release_dates")?.objects("results").orEmpty().firstOrNull { it.str("iso_3166_1") == region }
        val dates = country?.objects("release_dates").orEmpty().mapNotNull { r -> r.int("type")?.let { it to (r.str("release_date") ?: "") } }
        return Calendar.movieReleases(dates, raw.str("release_date")).filter { it.first in from..to }
            .map { (date, kind) -> CalEvent(date, CalKind.Movie, show, release = kind) }
    }

    /** Titre court d'un résultat, pour les rangées (null si ce n'est ni un film ni une série). */
    fun summaries(page: JsonObject?, ctx: LocaleContext, media: MediaType? = null): List<TitleSummary> =
        page?.objects("results").orEmpty().filter { it.str("poster_path") != null }.mapNotNull { TmdbMapper.summary(it, ctx, media) }.distinctBy { it.type to it.id }
}
