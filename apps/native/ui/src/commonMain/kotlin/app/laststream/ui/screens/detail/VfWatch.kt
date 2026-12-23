package app.laststream.ui.screens.detail

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import app.laststream.core.api.ApiException
import app.laststream.core.api.systemNowMillis
import app.laststream.core.model.Civil
import app.laststream.core.model.Episode
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.StreamSource
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.Settings
import app.laststream.ui.design.LsToastState
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.Route
import app.laststream.ui.nav.Navigator
import app.laststream.ui.screens.player.SourceChoice
import kotlinx.coroutines.delay

/** Alerte « Prévenir quand la VF sort » (ui/vfWatch.ts). */
data class VfWatchEntry(
    val id: String,
    val title: String,
    val season: Int,
    val episode: Int,
    val lang: String = "fr",
    val wholeSeries: Boolean = true,
)

/** Persistance locale et libellés des rappels VF / doublage. */
object VfWatchStore {
    val DUB_LANGS: List<String> = listOf("fr", "en", "es", "de", "it")

    private fun key(id: String): String = "detail.vfwatch.$id"

    private val DUB_LABELS: Map<String, Pair<String, String>> = mapOf(
        "fr" to ("VF" to "French dub (VF)"),
        "en" to ("version anglaise" to "English dub"),
        "es" to ("version espagnole" to "Spanish dub"),
        "de" to ("version allemande" to "German dub"),
        "it" to ("version italienne" to "Italian dub"),
    )

    fun dubName(lang: String, french: Boolean): String {
        val pair = DUB_LABELS[lang] ?: DUB_LABELS.getValue("fr")
        return if (french) pair.first else pair.second
    }

    fun summaryLabel(entry: VfWatchEntry, french: Boolean): String {
        val ep = "S${entry.season} " + (if (french) "É" else "E") + entry.episode
        val scope = if (entry.wholeSeries) {
            if (french) " et suivants" else " & next"
        } else {
            ""
        }
        return "${dubName(entry.lang, french)} · $ep$scope"
    }

    /** Séries suivies sur cet appareil. */
    fun all(settings: Settings): List<VfWatchEntry> = ids(settings).mapNotNull { load(settings, it) }

    /** Dernière recherche (ms), 0 si jamais faite. */
    fun checkedAt(settings: Settings, id: String): Long = settings.get(checkedKey(id))?.toLongOrNull() ?: 0

    fun markChecked(settings: Settings, id: String, at: Long) = settings.set(checkedKey(id), at.toString())

    private fun checkedKey(id: String) = "detail.vfwatchat.$id"
    private fun ids(settings: Settings): List<String> = settings.get(INDEX).orEmpty().split(',').filter(String::isNotBlank)
    private const val INDEX = "detail.vfwatches"

    fun load(settings: Settings, id: String): VfWatchEntry? {
        val raw = settings.get(key(id))?.takeIf { it.isNotBlank() } ?: return null
        val parts = raw.split('|')
        if (parts.size < 5) return null
        val season = parts[0].toIntOrNull() ?: return null
        val episode = parts[1].toIntOrNull() ?: return null
        val lang = parts[2].takeIf { it in DUB_LANGS } ?: "fr"
        val whole = parts[3] == "1"
        val title = parts.drop(4).joinToString("|")
        return VfWatchEntry(id, title, season, episode, lang, whole)
    }

    fun save(settings: Settings, entry: VfWatchEntry) {
        val lang = if (entry.lang in DUB_LANGS) entry.lang else "fr"
        val whole = if (entry.wholeSeries) "1" else "0"
        settings.set(key(entry.id), "${entry.season}|${entry.episode}|$lang|$whole|${entry.title}")
        settings.set(INDEX, (ids(settings) + entry.id).distinct().joinToString(","))
        // Nouvel épisode attendu : il est cherché au passage suivant.
        settings.set(checkedKey(entry.id), null)
    }

    fun remove(settings: Settings, id: String) {
        settings.set(key(id), null)
        settings.set(checkedKey(id), null)
        settings.set(INDEX, (ids(settings) - id).joinToString(",").ifEmpty { null })
    }
}

/**
 * Cherche les doublages attendus (réf. web `data/vfWatch.ts`) : aucune date de doublage n'existe en source gratuite, on
 * regarde donc les copies elles-mêmes, une fois toutes les 12 h au plus par série, quand l'app est ouverte.
 */
class VfWatchChecker(private val graph: AppGraph, private val now: () -> Long = ::systemNowMillis) {

    /** Un passage ; renvoie les épisodes dont la version doublée est sortie. */
    suspend fun run(): List<VfWatchEntry> {
        val settings = graph.settings
        val due = VfWatchStore.all(settings).filter { now() - VfWatchStore.checkedAt(settings, it.id) >= CHECK_EVERY_MS }
        return due.sortedBy { VfWatchStore.checkedAt(settings, it.id) }.take(MAX_PER_RUN).filter { entry ->
            try {
                check(entry)
            } catch (_: ApiException) {
                false // Réseau ou serveur indisponible : rien n'est noté, nouvel essai au passage suivant.
            }
        }
    }

    private suspend fun check(entry: VfWatchEntry): Boolean {
        val season = graph.catalog.episodes(entry.id, entry.season)
        val aired = season.find { it.number == entry.episode }?.isAired() != false
        val request = PlayRequest(TitleSummary(entry.id, MediaType.Series, entry.title), entry.season, entry.episode)
        val found = aired && graph.sources.streams(request).any { isDub(it, entry.lang) }
        // Alerte retirée ou modifiée pendant la recherche : le choix le plus récent gagne.
        if (VfWatchStore.load(graph.settings, entry.id) != entry) return false
        if (!found) {
            VfWatchStore.markChecked(graph.settings, entry.id, now())
            return false
        }
        val next = if (entry.wholeSeries) nextOf(entry, season) else null
        if (next == null) VfWatchStore.remove(graph.settings, entry.id)
        else VfWatchStore.save(graph.settings, entry.copy(season = next.season, episode = next.number))
        return true
    }

    private suspend fun nextOf(entry: VfWatchEntry, season: List<Episode>): Episode? =
        season.filter { it.number > entry.episode }.minByOrNull { it.number }
            ?: graph.catalog.episodes(entry.id, entry.season + 1).minByOrNull { it.number }

    private fun Episode.isAired(): Boolean = airDate.let { it == null || it.take(10) <= Civil.dateOf(now()).iso }

    companion object {
        const val CHECK_EVERY_MS = 12 * 3_600_000L
        const val MAX_PER_RUN = 8

        /** « MULTi-Subs », « English Sub » : des sous-titres, pas un doublage. */
        private val SUBS = Regex("\\b(?:multi|english|eng|spanish|esp|castellano|latino|german|deutsch|ger|italian|ita)[\\s._-]*sub(?:s|bed|titles?)?\\b", RegexOption.IGNORE_CASE)

        /** Langues que [SourceChoice.audioLangs] ne lit pas dans le nom des copies. */
        private val NAMES = mapOf(
            "es" to Regex("\\b(?:spanish|castellano|latino|esp)\\b", RegexOption.IGNORE_CASE),
            "de" to Regex("\\b(?:german|deutsch|ger)\\b", RegexOption.IGNORE_CASE),
            "it" to Regex("\\b(?:italian|ita)\\b", RegexOption.IGNORE_CASE),
        )

        /** Copie qui annonce un audio dans la langue attendue. */
        fun isDub(source: StreamSource, lang: String): Boolean {
            val langs = SourceChoice.audioLangs(source)
            if (SUBS.containsMatchIn("${source.label} ${source.filename.orEmpty()}")) return false
            return lang.uppercase() in langs || (lang == "fr" && "MULTI" in langs) || NAMES[lang]?.containsMatchIn(source.filename ?: source.label) == true
        }
    }
}

/** Passe d'alertes à l'ouverture puis toutes les heures : chaque doublage trouvé est annoncé, avec un accès direct à la série. */
@Composable
internal fun VfWatchHost(nav: Navigator, toast: LsToastState) {
    val graph = LocalAppGraph.current
    LaunchedEffect(graph) {
        delay(START_DELAY_MS)
        while (true) {
            for (entry in VfWatchChecker(graph).run()) {
                val label = VfWatchStore.summaryLabel(entry.copy(wholeSeries = false), tx("fr", "en") == "fr")
                toast.show(tx("Disponible : ${entry.title}, $label", "Now available: ${entry.title}, $label"), tx("Voir", "Open"), ANNOUNCE_MS) {
                    nav.go(Route.Detail(MediaType.Series, entry.id))
                }
                delay(ANNOUNCE_MS)
            }
            delay(PASS_EVERY_MS)
        }
    }
}

private const val START_DELAY_MS = 20_000L
private const val PASS_EVERY_MS = 3_600_000L
private const val ANNOUNCE_MS = 9_000L
