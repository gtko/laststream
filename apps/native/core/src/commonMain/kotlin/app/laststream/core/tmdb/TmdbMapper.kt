package app.laststream.core.tmdb

import app.laststream.core.api.arr
import app.laststream.core.api.int
import app.laststream.core.api.long
import app.laststream.core.api.num
import app.laststream.core.api.obj
import app.laststream.core.api.objects
import app.laststream.core.api.str
import app.laststream.core.i18n.UiStrings
import app.laststream.core.model.CastMember
import app.laststream.core.model.Episode
import app.laststream.core.model.MediaType
import app.laststream.core.model.Season
import app.laststream.core.model.TitleDetail
import app.laststream.core.model.TitleFacts
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.TrailerVideo
import app.laststream.core.model.WatchProviderBadge
import app.laststream.core.model.WatchProvidersGroup
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** Traduction des réponses TMDB (relayées par `/lt/tmdb`) vers le modèle de l'app. Fonctions pures. */
object TmdbMapper {

    fun typeSegment(type: MediaType): String = if (type == MediaType.Series) "tv" else "movie"

    /** Type d'un élément de liste : `media_type`, sinon le type imposé, sinon déduit (`title` = film). */
    fun typeOf(raw: JsonObject, forced: MediaType? = null): MediaType? = when (raw.str("media_type")) {
        "tv" -> MediaType.Series
        "movie" -> MediaType.Movie
        null -> forced ?: if (raw.containsKey("title")) MediaType.Movie else MediaType.Series
        else -> null // personnes, collections
    }

    private fun yearOf(raw: JsonObject): Int? =
        (raw.str("release_date") ?: raw.str("first_air_date"))?.take(4)?.toIntOrNull()

    /** Titre d'une rangée ou d'une grille. Null si ce n'est ni un film ni une série. */
    fun summary(raw: JsonObject, ctx: LocaleContext, forced: MediaType? = null, untitled: String = "Sans titre"): TitleSummary? {
        val type = typeOf(raw, forced) ?: return null
        val id = raw.long("id") ?: return null
        val name = Titles.display(raw, ctx).ifEmpty { untitled }
        return TitleSummary(
            id = id.toString(),
            type = type,
            title = name,
            year = yearOf(raw),
            posterUrl = TmdbImages.medium(raw.str("poster_path")),
            backdropUrl = TmdbImages.large(raw.str("backdrop_path")),
            logoUrl = pickLogo(raw, ctx, name),
            overview = raw.str("overview"),
            rating = raw.num("vote_average")?.takeIf { it > 0 },
            imdbId = raw.str("imdb_id") ?: raw.obj("external_ids")?.str("imdb_id"),
            facts = facts(raw),
        )
    }

    /** Genres (`genre_ids` d'une liste, `genres` d'une fiche) et origine ; null si le résultat n'en dit rien. */
    fun facts(raw: JsonObject): TitleFacts? {
        val ids = strings(raw["genre_ids"]).mapNotNull { it.toIntOrNull() } + raw.objects("genres").mapNotNull { it.long("id")?.toInt() }
        val countries = strings(raw["origin_country"])
        val lang = raw.str("original_language")
        return if (ids.isEmpty() && countries.isEmpty() && lang == null) null else TitleFacts(ids.distinct(), lang, countries)
    }

    private fun strings(list: JsonElement?): List<String> = (list as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.content }

    /** Éléments d'une liste TMDB (`results`), sans doublon, films et séries seulement. */
    fun results(page: JsonObject?, ctx: LocaleContext, forced: MediaType? = null): List<TitleSummary> =
        (page?.objects("results") ?: emptyList()).mapNotNull { summary(it, ctx, forced) }.distinctBy { it.type to it.id }

    /**
     * Logo qui montre le titre affiché (données `images.logos`) : PNG plutôt que SVG, mieux noté d'abord. Null si aucun
     * ne convient : le titre s'affiche en texte.
     */
    fun pickLogo(raw: JsonObject, ctx: LocaleContext, shown: String): String? {
        val logos = raw.obj("images")?.objects("logos").orEmpty()
        if (logos.isEmpty()) return null
        val original = Titles.showsOriginal(raw, shown)
        val origLang = raw.str("original_language")
        val ranked = logos.mapNotNull { l ->
            val path = l.str("file_path") ?: return@mapNotNull null
            Titles.logoRank(l.str("iso_639_1"), origLang, original, ctx.lang)?.let { Triple(path, it, l.num("vote_average") ?: 0.0) }
        }
        if (ranked.isEmpty()) return null
        val png = ranked.filterNot { it.first.endsWith(".svg", ignoreCase = true) }
        val best = (png.ifEmpty { ranked }).sortedWith(compareBy<Triple<String, Int, Double>> { it.second }.thenByDescending { it.third }).first()
        return TmdbImages.medium(best.first)
    }

    /**
     * Bandes-annonces YouTube TMDB classées : langue du profil d'abord, Trailer avant Teaser, officielle et plus récente.
     */
    fun trailers(raw: JsonObject, lang: String): List<TrailerVideo> {
        val videos = raw.obj("videos")?.objects("results").orEmpty()
            .filter { it.str("site") == "YouTube" && it.str("key") != null && (it.str("type") == "Trailer" || it.str("type") == "Teaser") }
        return videos.sortedWith(
            compareBy<JsonObject> { if (it.str("iso_639_1") == lang) 0 else 1 }
                .thenBy { if (it.str("type") == "Trailer") 0 else 1 }
                .thenBy { if ((it["official"] as? JsonPrimitive)?.content == "true") 0 else 1 }
                .thenByDescending { it.str("published_at") ?: "" },
        ).mapNotNull { v ->
            val key = v.str("key") ?: return@mapNotNull null
            TrailerVideo(
                key = key,
                name = v.str("name") ?: "",
                type = v.str("type") ?: "Trailer",
                lang = v.str("iso_639_1") ?: "",
                official = (v["official"] as? JsonPrimitive)?.content == "true",
                publishedAt = v.str("published_at") ?: "",
            )
        }
    }

    /**
     * Clé YouTube de la meilleure bande-annonce : Trailer avant Teaser, langue du profil d'abord, puis officielle et la plus
     * récente.
     */
    fun pickTrailer(raw: JsonObject, lang: String): String? = trailers(raw, lang).firstOrNull()?.key

    /** Classification du pays (`release_dates` d'un film, `content_ratings` d'une série), vide si inconnue. */
    fun certification(raw: JsonObject, type: MediaType, region: String): String? =
        if (type == MediaType.Movie) {
            raw.obj("release_dates")?.objects("results")?.firstOrNull { it.str("iso_3166_1") == region }
                ?.objects("release_dates")?.firstNotNullOfOrNull { it.str("certification") }
        } else {
            raw.obj("content_ratings")?.objects("results")?.firstOrNull { it.str("iso_3166_1") == region }?.str("rating")
        }

    /** Libellé d'une classification : « Tous publics » pour U/TP/0, « -12 » pour un âge, sinon la valeur. */
    fun certLabel(cert: String?, strings: UiStrings): String? = when {
        cert.isNullOrBlank() -> null
        cert.uppercase() in setOf("U", "TP", "0") -> strings.allAudiences
        cert.all { it.isDigit() } -> "-$cert"
        else -> cert
    }

    /**
     * Fiche détaillée. `raw` est la réponse de `{type}/{id}` avec `append_to_response` (credits, videos, images,
     * translations, external_ids, release_dates|content_ratings, recommendations, similar).
     */
    fun detail(raw: JsonObject, type: MediaType, ctx: LocaleContext, strings: UiStrings, today: String): TitleDetail {
        val summary = summary(raw, ctx, type, strings.untitled)
            ?: throw IllegalArgumentException("fiche TMDB sans identifiant")
        val isTv = type == MediaType.Series
        val runtime = if (isTv) {
            (raw.arr("episode_run_time").firstOrNull() as? JsonPrimitive)?.content?.toIntOrNull()
                ?: raw.obj("last_episode_to_air")?.int("runtime")
        } else raw.int("runtime")
        val cast = raw.obj("credits")?.objects("cast").orEmpty().take(15).mapNotNull { p ->
            val id = p.long("id") ?: return@mapNotNull null
            CastMember(id.toString(), p.str("name") ?: return@mapNotNull null, p.str("character"), TmdbImages.small(p.str("profile_path")))
        }
        val directors = if (isTv) raw.objects("created_by").mapNotNull { it.str("name") }
        else raw.obj("credits")?.objects("crew").orEmpty().filter { it.str("job") == "Director" }.mapNotNull { it.str("name") }.distinct()
        val recs = raw.obj("recommendations")?.objects("results").orEmpty()
        val pool = recs.ifEmpty { raw.obj("similar")?.objects("results").orEmpty() }
        val similar = pool
            .filter { it.str("poster_path") != null && ((it.str("release_date") ?: it.str("first_air_date") ?: "9999").take(10) <= today) }
            .mapNotNull { summary(it, ctx, type, strings.untitled) }
            .take(20)
        val seasons = if (isTv) seasonsOf(raw.objects("seasons"), strings) else emptyList()
        val videoList = trailers(raw, ctx.lang)
        val col = raw.obj("belongs_to_collection")
        return TitleDetail(
            summary = summary,
            genres = raw.objects("genres").mapNotNull { it.str("name") },
            runtimeMin = runtime?.takeIf { it > 0 },
            tagline = raw.str("tagline"),
            cast = cast,
            seasons = seasons,
            trailerYoutubeKey = videoList.firstOrNull()?.key,
            trailers = videoList,
            certification = certLabel(certification(raw, type, ctx.region), strings),
            similar = similar,
            directors = directors.take(3),
            status = strings.status(raw.str("status")),
            releaseDate = raw.str("release_date") ?: raw.str("first_air_date"),
            originalTitle = raw.str("original_title") ?: raw.str("original_name"),
            collectionId = col?.long("id")?.takeIf { it > 0 }?.toString(),
            collectionName = col?.str("name"),
            providers = watchProviders(raw, ctx.region),
        )
    }

    /** Offres de lecture par mode d'accès pour [region] (`watch/providers`, limites 6/4/4/4 comme providers.ts). */
    fun watchProviders(raw: JsonObject, region: String): WatchProvidersGroup? {
        val reg = raw.obj("watch/providers")?.obj("results")?.obj(region) ?: return null
        val seen = HashSet<String>()
        fun group(items: List<JsonObject>, max: Int): List<WatchProviderBadge> = items
            .sortedBy { it.int("display_priority") ?: 99 }
            .mapNotNull { p ->
                val name = p.str("provider_name") ?: return@mapNotNull null
                val logo = TmdbImages.small(p.str("logo_path")) ?: return@mapNotNull null
                WatchProviderBadge(name, logo)
            }
            .distinctBy { it.name }
            .filter { it.name !in seen }
            .take(max)
            .also { picked -> picked.forEach { seen.add(it.name) } }
        return WatchProvidersGroup(
            link = reg.str("link") ?: "",
            flatrate = group(reg.objects("flatrate"), 6),
            free = group(reg.objects("free") + reg.objects("ads"), 4),
            rent = group(reg.objects("rent"), 4),
            buy = group(reg.objects("buy"), 4),
        )
    }

    /** Films sortis d'une collection TMDB (avec affiche, date <= [today] ou [currentId]), triés par date croissante. */
    fun collectionParts(
        collection: JsonObject,
        currentId: String,
        ctx: LocaleContext,
        today: String,
        untitled: String = "Sans titre",
    ): List<TitleSummary> = collection.objects("parts")
        .filter { p ->
            val date = p.str("release_date")?.take(10) ?: "9999"
            p.str("poster_path") != null && (date <= today || p.long("id")?.toString() == currentId)
        }
        .sortedBy { it.str("release_date")?.take(10) ?: "9999" }
        .mapNotNull { summary(it, ctx, MediaType.Movie, untitled) }

    /** Saisons TMDB, spéciaux (saison 0) en dernier. */
    fun seasonsOf(list: List<JsonObject>, strings: UiStrings): List<Season> {
        val all = list.mapNotNull { s ->
            val n = s.int("season_number") ?: return@mapNotNull null
            Season(n, s.str("name") ?: strings.seasonNumber(n), s.int("episode_count") ?: 0, TmdbImages.medium(s.str("poster_path")))
        }.filter { it.episodeCount > 0 }
        return all.filter { it.number > 0 } + all.filter { it.number == 0 }
    }

    /** Épisodes d'une saison TMDB (`tv/{id}/season/{n}`), repli quand la numérotation du serveur manque. */
    fun seasonEpisodes(raw: JsonObject, season: Int, strings: UiStrings): List<Episode> =
        raw.objects("episodes").mapNotNull { e ->
            val n = e.int("episode_number") ?: return@mapNotNull null
            Episode(
                season = season,
                number = n,
                title = e.str("name") ?: strings.episodeNumber(n),
                overview = e.str("overview"),
                stillUrl = TmdbImages.medium(e.str("still_path")),
                runtimeMin = e.int("runtime"),
                airDate = e.str("air_date"),
            )
        }
}
