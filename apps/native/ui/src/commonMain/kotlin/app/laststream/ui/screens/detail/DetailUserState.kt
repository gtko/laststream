package app.laststream.ui.screens.detail

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import app.laststream.core.model.Episode
import app.laststream.core.model.EpisodeRef
import app.laststream.core.model.FollowKind
import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleDetail
import app.laststream.core.repo.CatalogRepository
import app.laststream.core.repo.FollowRepository
import app.laststream.core.repo.WatchedRepository
import app.laststream.ui.design.LsToastState
import app.laststream.ui.design.rememberToastState
import app.laststream.ui.nav.LocalAppGraph
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * Applique `apply` tout de suite (affichage optimiste), puis écrit ; en cas d'échec `revert` rétablit l'état précédent et le
 * résultat est faux (l'écran affiche alors un message). L'annulation de la coroutine est propagée.
 */
private suspend fun commit(apply: () -> Unit, revert: () -> Unit, write: suspend () -> Unit): Boolean {
    apply()
    return try {
        write()
        true
    } catch (e: CancellationException) {
        revert()
        throw e
    } catch (_: Exception) {
        revert()
        false
    }
}

/** Lecture tolérante : valeur par défaut si le dépôt échoue (hors annulation). */
private suspend fun <T> readOr(default: T, read: suspend () -> T): T = try {
    read()
} catch (e: CancellationException) {
    throw e
} catch (_: Exception) {
    default
}

/** État « vu » d'une fiche : le titre (film) et les marques d'épisodes, mis à jour avant la réponse du serveur. */
internal class WatchedState(private val repo: WatchedRepository, private val type: MediaType, private val id: String) {
    var title by mutableStateOf(false)
        private set
    private val marks = mutableStateMapOf<EpisodeRef, Boolean>()

    /** Un film se lit sur le titre ; pour une série, « tout vu » n'est pas connu sans les épisodes : faux jusqu'à un marquage. */
    suspend fun load() {
        title = type == MediaType.Movie && readOr(false) { repo.isWatched(type, id) }
    }

    /** Vu d'un épisode : la marque locale d'abord, sinon l'état connu du catalogue. */
    fun episode(ref: EpisodeRef, known: Boolean): Boolean = marks[ref] ?: known

    suspend fun toggleTitle(): Boolean {
        val before = title
        return commit({ title = !before }, { title = before }) { repo.setWatched(type, id, null, !before) }
    }

    /**
     * Marque ou démarque plusieurs épisodes en une seule écriture ; `withTitle` marque aussi la série entière.
     * En cas d'échec, tout revient à l'état d'avant cet appel. Démarquer un épisode retire « série vue ».
     */
    suspend fun setEpisodes(refs: List<EpisodeRef>, watched: Boolean, withTitle: Boolean = false): Boolean {
        val before = refs.associateWith { marks[it] }
        val beforeTitle = title
        return commit(
            apply = {
                refs.forEach { marks[it] = watched }
                if (withTitle) title = watched else if (!watched) title = false
            },
            revert = {
                before.forEach { (ref, old) -> if (old == null) marks.remove(ref) else marks[ref] = old }
                title = beforeTitle
            },
        ) { repo.setEpisodesWatched(type, id, refs, watched) }
    }
}

/** État « suivi » d'une fiche (film ou série). */
internal class FollowState(private val repo: FollowRepository, private val kind: FollowKind, private val id: String, private val name: String) {
    var following by mutableStateOf(false)
        private set

    suspend fun load() {
        following = readOr(false) { repo.isFollowing(kind, id) }
    }

    suspend fun toggle(): Boolean {
        val before = following
        return commit({ following = !before }, { following = before }) { repo.setFollowing(kind, id, name, !before) }
    }
}

/** Épisodes déjà diffusés (date inconnue ou passée), à marquer vus d'un coup. */
internal fun airedRefs(episodes: List<Episode>, today: String): List<EpisodeRef> =
    episodes.filter { e -> e.airDate.let { it.isNullOrBlank() || it <= today } }.map { EpisodeRef(it.season, it.number) }

/** Vu et Suivre d'une fiche : états optimistes et actions qui préviennent par une notification en cas d'échec. */
internal class DetailUser(
    val watched: WatchedState,
    val follow: FollowState,
    private val catalog: CatalogRepository,
    private val scope: CoroutineScope,
    private val toast: LsToastState,
) {
    /** Une écriture à la fois : un appui pendant qu'une autre est en cours est ignoré (pas de retours en arrière croisés). */
    private var busy = false

    private fun launchAction(okMessage: () -> String?, action: suspend () -> Boolean) {
        if (busy) return
        busy = true
        scope.launch {
            try {
                if (action()) okMessage()?.let { toast.show(it) } else toast.show(DetailStrings.saveFailed)
            } finally {
                busy = false
            }
        }
    }

    fun toggleTitleWatched() = launchAction({ DetailStrings.watchedToast(watched.title) }) { watched.toggleTitle() }

    fun toggleFollow() = launchAction({ if (follow.following) DetailStrings.followed else DetailStrings.unfollowed }) { follow.toggle() }

    /** Actions « vu » de la section épisodes pour la saison dont `episodes` est la liste. */
    fun episodeWatch(detail: TitleDetail, episodes: List<Episode>, today: String): EpisodeWatch {
        val aired = airedRefs(episodes, today)
        val known = episodes.associate { EpisodeRef(it.season, it.number) to it.watched }
        val seasonAll = aired.isNotEmpty() && aired.all { watched.episode(it, known[it] == true) }
        val seriesAll = watched.title
        fun isWatched(e: Episode) = watched.episode(EpisodeRef(e.season, e.number), e.watched)
        return EpisodeWatch(
            isWatched = ::isWatched,
            onToggle = { e -> launchAction({ null }) { watched.setEpisodes(listOf(EpisodeRef(e.season, e.number)), !isWatched(e)) } },
            seasonAll = seasonAll,
            onSeason = { launchAction({ null }) { watched.setEpisodes(aired, !seasonAll) } },
            seriesAll = seriesAll,
            onSeries = { markSeries(detail, today, !seriesAll) },
        )
    }

    /** Toute la série : épisodes diffusés de chaque saison (hors bonus), chargés puis marqués. */
    private fun markSeries(detail: TitleDetail, today: String, value: Boolean) = launchAction({ DetailStrings.watchedToast(value) }) {
        val refs = try {
            detail.seasons.filter { it.number > 0 }.flatMap { airedRefs(catalog.episodes(detail.summary.id, it.number), today) }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            return@launchAction false
        }
        watched.setEpisodes(refs, value, withTitle = true)
    }
}

@Composable
internal fun rememberDetailUser(detail: TitleDetail, toast: LsToastState = rememberToastState()): DetailUser {
    val graph = LocalAppGraph.current
    val scope = rememberCoroutineScope()
    val t = detail.summary
    val user = remember(graph, t.type, t.id) {
        val kind = if (t.type == MediaType.Series) FollowKind.Series else FollowKind.Movie
        DetailUser(WatchedState(graph.watched, t.type, t.id), FollowState(graph.follows, kind, t.id, t.title), graph.catalog, scope, toast)
    }
    LaunchedEffect(user) {
        user.watched.load()
        user.follow.load()
    }
    return user
}
