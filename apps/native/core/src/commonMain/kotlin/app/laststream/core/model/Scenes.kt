package app.laststream.core.model

import kotlinx.serialization.Serializable

/** Humeurs des scènes cultes (rangées de #/scenes). */
@Serializable
enum class SceneMood(val id: String) {
    Rire("rire"), Frissons("frissons"), Epique("epique"), Emotion("emotion"), Action("action");

    companion object {
        fun of(id: String): SceneMood = entries.firstOrNull { it.id == id.trim() } ?: Epique
    }
}

/** Une scène culte : film (IMDb + année), réplique originale [q] et ses traductions. */
@Serializable
data class SceneDef(
    val id: String,
    val imdb: String,
    val year: Int,
    val q: String,
    val fr: String? = null,
    val en: String? = null,
    val moods: List<SceneMood> = emptyList(),
    /** Titre original : secours de la résolution TMDB. */
    val t: String? = null,
    /** Scène de fin ou révélation : jamais dans les 10 du jour. */
    val spoiler: Boolean = false,
    val before: Int? = null,
    val after: Int? = null,
)

/** Film TMDB d'une scène, résolu par l'identifiant IMDb (année vérifiée à ±1 an). */
@Serializable
data class SceneFilm(val def: SceneDef, val title: TitleSummary)

/** Début et fin (secondes du film) de la lecture d'une scène. */
data class SceneWindow(val start: Int, val stop: Int)

/**
 * Tirage des 10 scènes du jour, rangées par humeur et fenêtre de lecture (web : data/scenes.ts). Même graine, même ordre
 * que le web : mélange mulberry32 sur un hachage FNV-1a de « jour:profil ».
 */
object Scenes {
    const val DAILY_COUNT = 10
    const val SEEN_TTL_MS = 30L * 24 * 3600 * 1000
    private const val DEFAULT_BEFORE = 25
    private const val DEFAULT_AFTER = 35

    /** Réplique dans la langue de l'interface : traduction, sinon la réplique originale. */
    fun line(def: SceneDef, lang: String): String = if (lang.startsWith("fr")) def.fr ?: def.q else def.en ?: def.q

    /** FNV-1a 32 bits (comme `hashSeed` du web : unités UTF-16). */
    fun hashSeed(s: String): Int {
        var h = -2128831035 // 2166136261
        for (c in s) h = (h xor c.code) * 16777619
        return h
    }

    /** Mélange déterministe (mulberry32) : même graine, même ordre que le web. */
    fun <T> seededShuffle(list: List<T>, seed: String): List<T> {
        var a = hashSeed(seed)
        fun rnd(): Double {
            a += 0x6d2b79f5
            var x = a
            x = (x xor (x ushr 15)) * (x or 1)
            x = x xor (x + (x xor (x ushr 7)) * (x or 61))
            return (x xor (x ushr 14)).toUInt().toDouble() / 4294967296.0
        }
        val out = list.toMutableList()
        for (i in out.size - 1 downTo 1) {
            val j = (rnd() * (i + 1)).toInt()
            val tmp = out[i]
            out[i] = out[j]
            out[j] = tmp
        }
        return out
    }

    /**
     * Les scènes du jour : tirage stable sur la journée, sans révélation, les scènes vues depuis moins de 30 jours en
     * dernier (les moins récemment vues d'abord), humeurs alternées.
     */
    fun dailyPick(scenes: List<SceneDef>, seed: String, seen: Map<String, Long>, n: Int = DAILY_COUNT): List<SceneDef> {
        val pool = seededShuffle(scenes.filter { !it.spoiler }, seed)
        val fresh = pool.filter { it.id !in seen }
        val old = pool.filter { it.id in seen }.sortedBy { seen[it.id] ?: 0L }
        return spreadMoods((fresh + old).take(n))
    }

    /** L'humeur la plus représentée parmi celles qui restent passe d'abord, jamais deux fois de suite si possible. */
    fun spreadMoods(list: List<SceneDef>): List<SceneDef> {
        val rest = list.toMutableList()
        val out = mutableListOf<SceneDef>()
        while (rest.isNotEmpty()) {
            val prev = out.lastOrNull()?.moods?.firstOrNull()
            val count = rest.groupingBy { it.moods.firstOrNull() }.eachCount()
            var best = -1
            rest.forEachIndexed { i, s ->
                val m = s.moods.firstOrNull()
                if (m == prev) return@forEachIndexed
                if (best < 0 || (count[m] ?: 0) > (count[rest[best].moods.firstOrNull()] ?: 0)) best = i
            }
            out += rest.removeAt(if (best < 0) 0 else best)
        }
        return out
    }

    /** Scènes d'une humeur, dans un ordre stable sur la journée. */
    fun ofMood(scenes: List<SceneDef>, mood: SceneMood, seed: String): List<SceneDef> =
        seededShuffle(scenes.filter { mood in it.moods }, seed + ":" + mood.id)

    /** Scènes du cinéma français (réplique originale en français, traduction anglaise présente). */
    fun french(scenes: List<SceneDef>): List<SceneDef> = scenes.filter { it.en != null }

    /** Scènes d'une rangée : identifiant d'humeur (`rire`, `frissons`, `epique`, `emotion`, `action`) ou `fr`. */
    fun forRow(scenes: List<SceneDef>, rowId: String, seed: String): List<SceneDef> = when (rowId) {
        FRENCH_ROW_ID -> french(scenes)
        else -> ofMood(scenes, SceneMood.of(rowId), seed)
    }

    /** Scènes vues encore valables (moins de 30 jours). */
    fun freshSeen(seen: Map<String, Long>, now: Long): Map<String, Long> = seen.filterValues { now - it < SEEN_TTL_MS }

    /** Début et fin de la scène autour du moment [at] de la réplique (secondes). */
    fun window(def: SceneDef, at: Double): SceneWindow {
        val start = maxOf(0, kotlin.math.round(at - (def.before ?: DEFAULT_BEFORE)).toInt())
        return SceneWindow(start, kotlin.math.round(at + (def.after ?: DEFAULT_AFTER)).toInt())
    }

    /** Réplique et langue des sous-titres où la chercher : l'originale d'abord, puis sa traduction. */
    fun queries(def: SceneDef): List<Pair<String, String>> = buildList {
        add(def.q to if (def.en != null) "fr-FR" else "en-US")
        if (def.fr != null) add(def.fr to "fr-FR") else if (def.en != null) add(def.en to "en-US")
    }

    /** Graine du tirage : jour local + profil. */
    fun seed(day: CivilDate, profileId: String?): String = day.iso + ":" + (profileId ?: "local")

    const val FRENCH_ROW_ID = "fr"
}
