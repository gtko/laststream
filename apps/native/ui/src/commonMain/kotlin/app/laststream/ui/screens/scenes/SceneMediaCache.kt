package app.laststream.ui.screens.scenes

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import app.laststream.core.i18n.Strings
import app.laststream.core.model.MediaType
import app.laststream.core.model.SceneDef
import app.laststream.core.model.SceneFilm
import app.laststream.core.model.SceneMood
import app.laststream.core.model.Scenes
import app.laststream.core.model.TitleDetail
import app.laststream.core.repo.AppGraph
import app.laststream.ui.nav.LocalAppGraph

/** Médias résolus pour une scène : fiche TMDB, image de fond 16:9 et éventuel extrait officiel YouTube. */
data class ResolvedSceneMedia(
    val film: SceneFilm,
    val backdropUrl: String?,
    val officialClipKey: String?,
)

/** Spécification d'une rangée d'humeur (alignée sur web `ui/scenes.ts` : titre + sous-titre). */
data class SceneRowSpec(
    val id: String,
    val titleFr: String,
    val titleEn: String,
    val hintFr: String,
    val hintEn: String,
) {
    fun title(en: Boolean): String = if (en) titleEn else titleFr
    fun hint(en: Boolean): String = if (en) hintEn else hintFr
}

/** Pastille de filtre d'humeur (alignée sur web `MOOD_PILLS`). */
data class SceneFilterPill(val id: String, val labelFr: String, val labelEn: String) {
    fun label(en: Boolean): String = if (en) labelEn else labelFr
}

val SCENE_FILTER_PILLS: List<SceneFilterPill> = listOf(
    SceneFilterPill("", "Tout", "All"),
    SceneFilterPill(SceneMood.Rire.id, "Rire", "Laughs"),
    SceneFilterPill(SceneMood.Frissons.id, "Frissons", "Thrills"),
    SceneFilterPill(SceneMood.Epique.id, "Épique", "Epic"),
    SceneFilterPill(SceneMood.Emotion.id, "Émotion", "Emotion"),
    SceneFilterPill(SceneMood.Action.id, "Action", "Action"),
    SceneFilterPill(Scenes.FRENCH_ROW_ID, "Cinéma français", "French cinema"),
)

val SCENE_MOOD_ROWS: List<SceneRowSpec> = listOf(
    SceneRowSpec(
        SceneMood.Rire.id,
        "Pour rire",
        "For laughs",
        "Les répliques qu’on cite encore au dîner",
        "The lines people still quote at dinner",
    ),
    SceneRowSpec(
        SceneMood.Frissons.id,
        "Frissons",
        "Thrills",
        "Le moment où tout bascule",
        "The moment everything turns",
    ),
    SceneRowSpec(
        SceneMood.Epique.id,
        "Moments épiques",
        "Epic moments",
        "À regarder avec le son à fond",
        "Watch with the sound turned up",
    ),
    SceneRowSpec(
        SceneMood.Emotion.id,
        "Émotion",
        "Emotion",
        "Garde les mouchoirs à portée",
        "Keep tissues within reach",
    ),
    SceneRowSpec(
        SceneMood.Action.id,
        "Action",
        "Action",
        "Courts, nerveux, inoubliables",
        "Short, punchy, unforgettable",
    ),
    SceneRowSpec(
        Scenes.FRENCH_ROW_ID,
        "Cinéma français",
        "French cinema",
        "Les classiques d’ici",
        "Classics from France",
    ),
)

/**
 * Cache de session pour les scènes : évite de résoudre plusieurs fois le même film ou la même fiche TMDB entre le
 * carrousel, les rangées, les cartes de l'accueil et le mode plein écran.
 */
object SceneMediaCache {
    private val filmBySceneId = mutableMapOf<String, SceneFilm>()
    private val detailByTmdbId = mutableMapOf<String, TitleDetail>()

    fun peek(sceneId: String): ResolvedSceneMedia? {
        val film = filmBySceneId[sceneId] ?: return null
        val detail = detailByTmdbId[film.title.id]
        return toResolved(film, detail)
    }

    suspend fun resolve(graph: AppGraph, def: SceneDef): ResolvedSceneMedia? {
        val film = filmBySceneId[def.id]
            ?: runCatching { graph.tonight.sceneFilm(def) }.getOrNull()?.also { filmBySceneId[def.id] = it }
            ?: return null
        val tmdbId = film.title.id
        val detail = detailByTmdbId[tmdbId]
            ?: runCatching { graph.catalog.detail(MediaType.Movie, tmdbId) }.getOrNull()
                ?.also { detailByTmdbId[tmdbId] = it }
        return toResolved(film, detail)
    }

    internal fun clear() {
        filmBySceneId.clear()
        detailByTmdbId.clear()
    }

    private fun toResolved(film: SceneFilm, detail: TitleDetail?): ResolvedSceneMedia {
        val backdrop = detail?.summary?.backdropUrl
            ?: film.title.backdropUrl
            ?: detail?.summary?.posterUrl
            ?: film.title.posterUrl
        val clipKey = detail?.trailers?.firstOrNull { it.type.equals("Clip", ignoreCase = true) }?.key
            ?: detail?.trailers?.firstOrNull()?.key
            ?: detail?.trailerYoutubeKey
        return ResolvedSceneMedia(film = film, backdropUrl = backdrop, officialClipKey = clipKey)
    }
}

/** Résout paresseusement le film et l'image de fond 16:9 d'une scène visible, avec lecture immédiate du cache. */
@Composable
fun rememberSceneMedia(def: SceneDef): ResolvedSceneMedia? {
    val graph = LocalAppGraph.current
    var media by remember(def.id) { mutableStateOf(SceneMediaCache.peek(def.id)) }
    LaunchedEffect(def.id, graph) {
        if (media?.backdropUrl == null || media?.officialClipKey == null) {
            val resolved = SceneMediaCache.resolve(graph, def)
            if (resolved != null) media = resolved
        }
    }
    return media
}

internal fun sceneQuote(def: SceneDef, langCode: String): String = "« ${Scenes.line(def, langCode)} »"

internal fun sceneFilmTitle(def: SceneDef, media: ResolvedSceneMedia?): String =
    media?.film?.title?.title ?: def.t ?: def.id

internal fun sceneFilmYear(def: SceneDef, media: ResolvedSceneMedia?): Int =
    media?.film?.title?.year ?: def.year

internal fun isEnglish(): Boolean = Strings.current.code == "en"

internal fun sceneTx(fr: String, en: String): String = if (isEnglish()) en else fr
