package app.laststream.core.model

import app.laststream.core.api.arr
import app.laststream.core.api.bool
import app.laststream.core.api.int
import app.laststream.core.api.long
import app.laststream.core.api.num
import app.laststream.core.api.obj
import app.laststream.core.api.objects
import app.laststream.core.api.str
import app.laststream.core.api.strings
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/** Lecture d'un export (Stremio, Simkl, Nuvio), sans réseau ni écriture (réf. web `data/migration/`). */
object MigrationReaders {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    fun parse(source: MigrationSource, raw: String): MigrationBundle {
        val text = raw.trim().removePrefix("\uFEFF")
        if (text.isEmpty()) return MigrationBundle(source, emptyList(), MigrationNote.Empty)
        if (source == MigrationSource.Simkl && text.first() !in "[{") return bundle(source, SimklReader.csv(text))
        val root = runCatching { json.parseToJsonElement(text) }.getOrNull()?.takeIf { it is JsonObject || it is JsonArray }
            ?: return MigrationBundle(source, emptyList(), MigrationNote.Unreadable)
        return bundle(
            source,
            when (source) {
                MigrationSource.Stremio -> StremioReader.library(root)
                MigrationSource.Simkl -> SimklReader.json(root)
                MigrationSource.Nuvio -> NuvioReader.read(root)
            },
        )
    }

    private fun bundle(source: MigrationSource, entries: List<MigrationEntry>) =
        MigrationBundle(source, entries, if (entries.isEmpty()) MigrationNote.NothingFound else null)

    /** Type Laststream d'un type de source ; null pour les chaînes et la TV en direct (`tv` chez Stremio). */
    internal fun typeOf(raw: String?): MediaType? = when (raw?.trim()?.lowercase()) {
        "movie", "movies", "film" -> MediaType.Movie
        "series", "show", "shows", "anime", "episode" -> MediaType.Series
        else -> null
    }

    /** Épisode désigné par un `video_id` (`tt123:1:2`). */
    internal fun episodeOfVideo(id: String?): EpisodeRef? {
        val p = id.orEmpty().split(':')
        if (p.size < 3) return null
        val episode = p.last().toIntOrNull()?.takeIf { it > 0 } ?: return null
        return p[p.size - 2].toIntOrNull()?.let { EpisodeRef(it, episode) }
    }
}

/** Bibliothèque Stremio (format `LibraryItem` de stremio-core), du compte ou d'un export. */
internal object StremioReader {
    fun library(root: JsonElement): List<MigrationEntry> =
        arraysOf(root).flatMap { it.filterIsInstance<JsonObject>() }.filter { it.str("_id") != null && it.str("type") != null }
            .distinctBy { it.str("_id") }.flatMap(::entriesOf)

    private fun arraysOf(root: JsonElement): List<List<JsonElement>> = when (root) {
        is JsonArray -> listOf(root)
        is JsonObject -> root.values.flatMap { v -> if (v is JsonObject) v.values.filterIsInstance<JsonArray>() + listOf(v.values.toList()) else listOfNotNull(v as? JsonArray) }
        else -> emptyList()
    }

    private fun entriesOf(raw: JsonObject): List<MigrationEntry> {
        val id = raw.str("_id").orEmpty()
        val type = MigrationReaders.typeOf(raw.str("type"))
        val ref = MigrationRef.ofMediaId(id)
        val removed = raw.bool("removed") == true
        val base = MigrationEntry(raw.str("name") ?: id, ref, type ?: MediaType.Movie, MigrationCategory.Library)
        if (type == null || !ref.known) {
            val why = if (type == null) MigrationProblem.UnsupportedType else MigrationProblem.NoIdentifier
            return if (removed) emptyList() else listOf(base.copy(skip = why))
        }
        val state = StremioState(raw.obj("state") ?: JsonObject(emptyMap()))
        return buildList {
            if (!removed && raw.bool("temp") != true) {
                add(base)
                if (!state.started) add(base.copy(category = MigrationCategory.Watchlist))
            }
            if (type == MediaType.Movie && state.seen) add(base.copy(category = MigrationCategory.Watched))
            if (type == MediaType.Series && state.bitfield != null) add(base.copy(category = MigrationCategory.Watched, stremioWatched = state.bitfield))
            progress(base, state)?.let(::add)
        }
    }

    private fun progress(base: MigrationEntry, state: StremioState): MigrationEntry? {
        if (state.offsetMs <= 0 || state.durationMs <= 0) return null
        val episode = if (base.type == MediaType.Series) state.episode ?: return null else null
        return base.copy(
            category = MigrationCategory.Progress, episodes = listOfNotNull(episode),
            positionSec = state.offsetMs / 1000, durationSec = state.durationMs / 1000,
        )
    }

    private class StremioState(raw: JsonObject) {
        val seen = (raw.long("timesWatched") ?: 0) > 0 || (raw.long("flaggedWatched") ?: 0) > 0
        val bitfield = raw.str("watched")?.takeUnless { it.startsWith("undefined:") }
        val offsetMs = raw.long("timeOffset") ?: 0
        val durationMs = raw.long("duration") ?: 0
        val episode = MigrationReaders.episodeOfVideo(raw.str("video_id"))
        val started = seen || bitfield != null || offsetMs > 0
    }
}

/** Export Simkl : JSON `sync/all-items` ou CSV avec en-têtes. */
internal object SimklReader {
    fun json(root: JsonElement): List<MigrationEntry> {
        val o = root as? JsonObject ?: return emptyList()
        return listOf("movies", "shows", "anime").flatMap { group -> o.objects(group).flatMap { entry(group, it) } }
    }

    private fun entry(group: String, e: JsonObject): List<MigrationEntry> {
        val media = e.obj("movie") ?: e.obj("show") ?: e.obj("anime") ?: return emptyList()
        val ids = media.obj("ids")
        val ref = MigrationRef(ids?.long("tmdb")?.takeIf { it > 0 }, MigrationRef.imdbOf(ids?.str("imdb")), ids?.long("tvdb")?.takeIf { it > 0 })
        val movie = group == "movies" || (group == "anime" && e.str("anime_type")?.lowercase() == "movie")
        val episodes = e.objects("seasons").flatMap { s ->
            val season = s.int("number")?.takeIf { it > 0 } ?: return@flatMap emptyList()
            s.objects("episodes").mapNotNull { ep -> ep.int("number")?.takeIf { it > 0 }?.let { EpisodeRef(season, it) } }
        }
        return entries(media.str("title").orEmpty(), ref, if (movie) MediaType.Movie else MediaType.Series, e.str("status").orEmpty(), episodes)
    }

    private fun entries(title: String, ref: MigrationRef, type: MediaType, status: String, episodes: List<EpisodeRef>): List<MigrationEntry> {
        val base = MigrationEntry(title, ref, type, MigrationCategory.Library)
        val s = status.trim().lowercase()
        return when {
            !ref.known -> listOf(base.copy(skip = MigrationProblem.NoIdentifier))
            s == "dropped" -> listOf(base.copy(skip = MigrationProblem.Dropped))
            s == "plantowatch" || s == "plan to watch" -> listOf(base.copy(category = MigrationCategory.Watchlist))
            else -> buildList {
                add(base)
                if (if (type == MediaType.Movie) s == "completed" else episodes.isNotEmpty()) add(base.copy(category = MigrationCategory.Watched, episodes = episodes))
            }
        }
    }

    fun csv(text: String): List<MigrationEntry> {
        val rows = csvRows(text)
        val head = rows.firstOrNull()?.map { it.trim().lowercase() } ?: return emptyList()
        fun column(vararg names: String) = head.indexOfFirst { h -> names.any { h == it } }
        fun idColumn(name: String) = head.indexOfFirst { name in it }
        val title = column("title", "name", "titre")
        val type = column("type", "kind", "media type")
        val status = column("status", "list", "watchlist", "statut")
        val ids = listOf(idColumn("tmdb"), idColumn("imdb"), idColumn("tvdb"))
        if (title < 0 || ids.all { it < 0 }) return emptyList()
        val episode = column("season") to column("episode")
        return rows.drop(1).groupBy { r -> listOf(r.getOrNull(title)) + ids.map(r::getOrNull) }.flatMap { (_, group) ->
            val r = group.first()
            val ref = MigrationRef(r.getOrNull(ids[0])?.trim()?.toLongOrNull(), MigrationRef.imdbOf(r.getOrNull(ids[1])), r.getOrNull(ids[2])?.trim()?.toLongOrNull())
            val kind = MigrationReaders.typeOf(r.getOrNull(type)?.replace("tv", "show", ignoreCase = true)) ?: MediaType.Movie
            val episodes = group.mapNotNull { g ->
                val season = g.getOrNull(episode.first)?.trim()?.toIntOrNull()?.takeIf { it > 0 }
                val number = g.getOrNull(episode.second)?.trim()?.toIntOrNull()?.takeIf { it > 0 }
                if (season != null && number != null) EpisodeRef(season, number) else null
            }
            entries(r.getOrNull(title).orEmpty().trim(), ref, kind, r.getOrNull(status).orEmpty(), episodes)
        }
    }

    /** Découpe un CSV (guillemets doublés, virgule ou point-virgule). */
    internal fun csvRows(text: String): List<List<String>> {
        val first = text.lineSequence().first()
        val sep = if (first.count { it == ';' } > first.count { it == ',' }) ';' else ','
        val rows = mutableListOf<List<String>>()
        var row = mutableListOf<String>()
        val cell = StringBuilder()
        var quoted = false
        fun endCell() { row += cell.toString(); cell.clear() }
        fun endRow() { endCell(); if (row.any(String::isNotBlank)) rows += row; row = mutableListOf() }
        for (c in text.replace("\"\"", ESCAPED_QUOTE)) when {
            c == '"' -> quoted = !quoted
            c == ESCAPED_QUOTE[0] -> if (quoted) cell.append('"')
            quoted -> cell.append(c)
            c == sep -> endCell()
            c == '\n' -> endRow()
            c != '\r' -> cell.append(c)
        }
        endRow()
        return rows
    }

    private const val ESCAPED_QUOTE = "\u0000"
}

/** Sauvegarde Nuvio : bibliothèque, vus et progression, à n'importe quel niveau du fichier. */
internal object NuvioReader {
    private const val MAX_DEPTH = 4

    /** Au-delà de ce taux, Nuvio compte le film ou l'épisode comme vu. */
    private const val COMPLETED_RATIO = 0.9

    fun read(root: JsonElement): List<MigrationEntry> = buildList { walk(root, 0, this) }.distinct()

    private fun walk(v: JsonElement, depth: Int, out: MutableList<MigrationEntry>) {
        if (depth > MAX_DEPTH) return
        if (v is JsonArray) return v.forEach { walk(it, depth + 1, out) }
        val o = v as? JsonObject ?: return
        when {
            "parentMetaId" in o && "lastPositionMs" in o -> progress(o)?.let(out::add)
            o.str("id") != null && o.str("type") != null && ("entries" in o || "markedAtEpochMs" in o) -> watched(o)?.let(out::add)
            o.str("id") != null && o.str("type") != null && ("savedAtEpochMs" in o || "listKeys" in o) -> out += library(o)
            else -> o.values.forEach { walk(it, depth + 1, out) }
        }
    }

    private fun refOf(o: JsonObject, id: String): MigrationRef {
        val r = MigrationRef.ofMediaId(id)
        return r.copy(tmdb = o.long("tmdbId")?.takeIf { it > 0 } ?: r.tmdb, imdb = MigrationRef.imdbOf(o.str("imdbId")) ?: r.imdb)
    }

    private fun library(o: JsonObject): List<MigrationEntry> {
        val id = o.str("id").orEmpty()
        val type = MigrationReaders.typeOf(o.str("type"))
        val base = MigrationEntry(o.str("name") ?: id, refOf(o, id), type ?: MediaType.Movie, MigrationCategory.Library)
        if (type == null) return listOf(base.copy(skip = MigrationProblem.UnsupportedType))
        if (!base.ref.known) return listOf(base.copy(skip = MigrationProblem.NoIdentifier))
        val lists = o.strings("listKeys").map(String::lowercase)
        fun listed(vararg words: String) = lists.any { l -> words.any { it in l } }
        return buildList {
            add(base)
            if (listed("watchlist", "plan")) add(base.copy(category = MigrationCategory.Watchlist))
            if (listed("favorite", "favourite", "like")) add(base.copy(category = MigrationCategory.Favorites))
        }
    }

    private fun progress(o: JsonObject): MigrationEntry? {
        val id = o.str("parentMetaId").orEmpty()
        val type = MigrationReaders.typeOf(o.str("parentMetaType") ?: o.str("contentType")) ?: return null
        val ref = refOf(o, id).takeIf { it.known } ?: return null
        val episode = if (type == MediaType.Series) episodeOf(o, "seasonNumber", "episodeNumber") ?: return null else null
        val position = (o.num("lastPositionMs") ?: 0.0) / 1000
        val duration = (o.num("durationMs") ?: 0.0) / 1000
        val base = MigrationEntry(o.str("title") ?: id, ref, type, MigrationCategory.Progress, listOfNotNull(episode))
        return when {
            o.bool("isCompleted") == true || (duration > 0 && position / duration >= COMPLETED_RATIO) -> base.copy(category = MigrationCategory.Watched)
            position > 0 && duration > 0 -> base.copy(positionSec = position.toLong(), durationSec = duration.toLong())
            else -> null
        }
    }

    private fun watched(o: JsonObject): MigrationEntry? {
        val id = o.str("id").orEmpty()
        val type = MigrationReaders.typeOf(o.str("type")) ?: return null
        val ref = refOf(o, id).takeIf { it.known } ?: return null
        val base = MigrationEntry(o.str("name") ?: id, ref, type, MigrationCategory.Watched)
        if (type == MediaType.Movie) return base
        val rows = if ("entries" in o) o.arr("entries").filterIsInstance<JsonObject>() else listOf(o)
        val episodes = rows.mapNotNull { episodeOf(it, "season", "episode") }.filter { it.season > 0 }
        return if (episodes.isEmpty()) null else base.copy(episodes = episodes)
    }

    private fun episodeOf(o: JsonObject, season: String, episode: String): EpisodeRef? {
        val s = o.int(season)
        val e = o.int(episode)?.takeIf { it > 0 }
        return if (s != null && e != null) EpisodeRef(s, e) else MigrationReaders.episodeOfVideo(o.str("videoId"))
    }
}
