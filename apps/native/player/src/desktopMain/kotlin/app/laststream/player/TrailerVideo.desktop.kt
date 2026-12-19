package app.laststream.player

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.flow.first
import java.io.File

/**
 * yt-dlp installé sur l'ordinateur (dans le PATH) : mpv lit alors les pages YouTube par son module ytdl. Rien n'est
 * téléchargé ni embarqué par l'app. Logique pure ([find]) testée.
 */
internal object YtDlp {
    private val NAMES = listOf("yt-dlp", "yt-dlp.exe", "youtube-dl", "youtube-dl.exe")

    fun find(path: String?, separator: Char, exists: (String) -> Boolean): String? {
        val dirs = path.orEmpty().split(separator).filter { it.isNotBlank() }
        for (dir in dirs) for (n in NAMES) {
            val f = dir.trimEnd('/', '\\') + File.separator + n
            if (exists(f)) return f
        }
        return null
    }

    private val onPath: String? by lazy { find(System.getenv("PATH"), File.pathSeparatorChar) { File(it).canExecute() } }

    /** yt-dlp du PATH, sinon celui que l'app a récupéré ([YtDlpProvision]). */
    val path: String? get() = onPath ?: YtDlpProvision.app.ready()

    /** yt-dlp prêt, récupéré au besoin (null : indisponible). */
    suspend fun ensure(): String? = onPath ?: YtDlpProvision.app.ensure()

    /** Options mpv qui branchent yt-dlp, format plafonné à [maxHeight] lignes. */
    fun options(maxHeight: Int): Map<String, String> {
        val p = path ?: return emptyMap()
        return mapOf(
            "ytdl" to "yes",
            "script-opts" to "ytdl_hook-ytdl_path=$p",
            "ytdl-format" to "bv*[height<=$maxHeight]+ba/b[height<=$maxHeight]/b",
        )
    }
}

actual fun createTrailerEngine(): PlayerEngine = createDesktopPlayerEngine(YtDlp.options(1080))

actual fun trailerEngineReadsYoutube(): Boolean = YtDlp.path != null

actual suspend fun prepareYoutubeSupport(): Boolean = YtDlp.ensure() != null

actual fun ambientSupported(source: AmbientSource): Boolean = when (source) {
    is AmbientSource.Direct -> true
    is AmbientSource.YouTube -> trailerEngineReadsYoutube() || YtDlpProvision.app.possible
}

/** Adresse et options mpv d'un aperçu (muet, boucle, extrait, 480 lignes au plus : peu de calcul derrière l'interface). */
internal fun ambientMpv(source: AmbientSource): Pair<String, Map<String, String>> = when (source) {
    is AmbientSource.Direct -> source.url to mapOf("mute" to "yes", "loop-file" to if (source.loop) "inf" else "no")
    is AmbientSource.YouTube -> "https://www.youtube.com/watch?v=${source.key}" to (
        YtDlp.options(480) + mapOf("mute" to "yes", "loop-file" to if (source.loop) "inf" else "no") +
            (if (source.endSec > 0) mapOf("end" to source.endSec.toString()) else emptyMap())
        )
}

@Composable
actual fun AmbientVideo(source: AmbientSource, playing: Boolean, muted: Boolean, onStatus: (AmbientStatus) -> Unit, modifier: Modifier) {
    val status = rememberUpdatedState(onStatus)
    // Page YouTube : yt-dlp d'abord (récupéré au premier aperçu s'il manque) ; sans lui, l'aperçu est refusé.
    val ready by produceState(source is AmbientSource.Direct || YtDlp.path != null, source) {
        if (!value) value = (YtDlp.ensure() != null).also { if (!it) status.value(AmbientStatus.Failed) }
    }
    if (ready) AmbientMpv(source, playing, muted, status.value, modifier)
}

@Composable
private fun AmbientMpv(source: AmbientSource, playing: Boolean, muted: Boolean, onStatus: (AmbientStatus) -> Unit, modifier: Modifier) {
    val status = rememberUpdatedState(onStatus)
    val engine = remember(source) { createDesktopPlayerEngine(ambientMpv(source).second) }
    DisposableEffect(engine) {
        val start = (source as? AmbientSource.YouTube)?.startSec ?: 0
        engine.load(ambientMpv(source).first, LoadOptions(startSec = start.toDouble(), lowEnd = true))
        onDispose { engine.release() }
    }
    LaunchedEffect(engine) {
        engine.state.first { it.started }
        status.value(AmbientStatus.Playing)
    }
    LaunchedEffect(engine) {
        engine.events.collect { e ->
            when (e) {
                PlayerEvent.Ended -> status.value(AmbientStatus.Ended)
                is PlayerEvent.Error -> status.value(AmbientStatus.Failed)
            }
        }
    }
    LaunchedEffect(engine, playing) { engine.setPaused(!playing) }
    LaunchedEffect(engine, muted) { engine.setMuted(muted) }
    BoxWithConstraints(modifier.clipToBounds()) {
        val r = AmbientFit.cover(maxWidth.value, maxHeight.value, center = false)
        Box(Modifier.offset(r[0].dp, r[1].dp).requiredSize(r[2].dp, r[3].dp).align(Alignment.TopStart)) {
            VideoSurface(engine, Modifier.matchParentSize())
        }
    }
}
