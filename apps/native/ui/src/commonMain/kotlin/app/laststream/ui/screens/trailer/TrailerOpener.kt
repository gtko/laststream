package app.laststream.ui.screens.trailer

import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import app.laststream.core.model.ExternalTarget
import app.laststream.core.model.TrailerDevice
import app.laststream.player.PlayerEngine
import app.laststream.player.createTrailerEngine
import app.laststream.player.prepareYoutubeSupport
import app.laststream.player.trailerEngineReadsYoutube

/** Ouvre l'app ou le site YouTube officiel (première cible qui s'ouvre). */
interface TrailerOpener {
    val device: TrailerDevice

    /** Vrai si une cible a été ouverte. */
    fun open(targets: List<ExternalTarget>): Boolean
}

/** Ouvreur de la plateforme : intentions Android (app YouTube, YouTube TV), navigateur du bureau. */
@Composable
internal expect fun rememberPlatformTrailerOpener(): TrailerOpener

/** Remplace l'ouvreur de la plateforme (tests). */
val LocalTrailerOpener = staticCompositionLocalOf<TrailerOpener?> { null }

/** Moteur du lecteur de bandes-annonces (tests : moteur factice). */
val LocalTrailerEngineFactory = staticCompositionLocalOf<() -> PlayerEngine> { { createTrailerEngine() } }

/** Le lecteur de l'app sait lire une page YouTube (bureau avec yt-dlp) ; lu au moment du clic (yt-dlp peut arriver entre-temps). */
val LocalTrailerReadsYoutube = staticCompositionLocalOf<() -> Boolean> { ::trailerEngineReadsYoutube }

/** Préparation de la lecture YouTube par le lecteur de l'app (bureau : récupère yt-dlp), lancée à l'ouverture d'une fiche. */
val LocalYoutubePrep = staticCompositionLocalOf<suspend () -> Boolean> { ::prepareYoutubeSupport }

@Composable
fun rememberTrailerOpener(): TrailerOpener = LocalTrailerOpener.current ?: rememberPlatformTrailerOpener()
