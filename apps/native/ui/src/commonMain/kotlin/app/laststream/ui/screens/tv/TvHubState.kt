package app.laststream.ui.screens.tv

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.setValue
import app.laststream.core.model.EpgProgram
import app.laststream.core.model.TvChannel
import app.laststream.core.model.TvGuide
import app.laststream.core.model.TvShow
import app.laststream.core.repo.TvRepository
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlin.time.Clock
import kotlin.time.ExperimentalTime

/** Heure murale en secondes. */
@OptIn(ExperimentalTime::class)
internal fun wallSeconds(): Long = Clock.System.now().epochSeconds

/** Heure (secondes) relue chaque minute tant que l'écran est affiché : barres de progression et programme suivant. */
@Composable
internal fun rememberMinuteTick(now: () -> Long = ::wallSeconds): State<Long> = produceState(now()) {
    while (true) {
        delay(60_000)
        value = now()
    }
}

private inline fun <T> attempt(block: () -> T): T? = try {
    block()
} catch (e: CancellationException) {
    throw e
} catch (_: Exception) {
    null
}

/**
 * Données de l'espace TV, partagées par ses onglets : guide des chaînes principales (accueil, soirée), émissions et
 * replay (rangées chargées après coup, comme `fillExtras` du web), catalogue complet et programmes du guide TV.
 */
@Stable
internal class TvHubState(private val repo: TvRepository) {
    var guide by mutableStateOf<TvGuide?>(null); private set
    var failed by mutableStateOf(false); private set
    var shows by mutableStateOf<List<TvShow>?>(null); private set
    var replay by mutableStateOf<List<TvShow>>(emptyList()); private set
    var catalog by mutableStateOf<List<TvChannel>?>(null); private set
    var catalogFailed by mutableStateOf(false); private set
    var programs by mutableStateOf<Map<String, List<EpgProgram>>>(emptyMap()); private set

    /** Guide, puis émissions et replay. */
    suspend fun load() {
        failed = false
        val g = attempt { repo.guide() }
        if (g == null) {
            failed = true
            return
        }
        guide = g
        val list = attempt { repo.shows() }.orEmpty()
        shows = list
        replay = attempt { repo.replay(list) }.orEmpty()
    }

    /** Catalogue complet (guide TV), une fois. */
    suspend fun loadCatalog() {
        if (catalog != null) return
        catalogFailed = false
        val list = attempt { repo.channels() }
        if (list == null) catalogFailed = true else catalog = list
    }

    /** Programmes des chaînes affichées dans le guide TV (celles déjà connues ne sont pas redemandées). */
    suspend fun ensurePrograms(channels: List<TvChannel>, now: Long) {
        val missing = channels.map { it.epgId }.filter { it !in programs }
        if (missing.isEmpty()) return
        val got = attempt { repo.programs(missing, now - 3600, now + GUIDE_WINDOW_SEC) }.orEmpty().groupBy { it.channelId }
        programs = programs + missing.associateWith { id -> got[id].orEmpty().sortedBy { it.start } }
    }

    companion object {
        /** Fenêtre du guide TV : l'heure passée et les six prochaines heures. */
        const val GUIDE_WINDOW_SEC = 6 * 3600L
    }
}
