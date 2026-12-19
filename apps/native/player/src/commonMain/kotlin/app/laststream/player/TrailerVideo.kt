package app.laststream.player

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier

// Bandes-annonces (apps/web/src/ui/trailerPlay.ts, heroVideo.ts, preview.ts) : lecteur dédié et aperçu muet en fond.

/**
 * Moteur des bandes-annonces : comme [createPlayerEngine], mais il sait aussi lire une page YouTube quand l'appareil le
 * permet ([trailerEngineReadsYoutube]).
 */
expect fun createTrailerEngine(): PlayerEngine

/** Le lecteur des bandes-annonces sait lire une page YouTube (bureau avec yt-dlp installé). */
expect fun trailerEngineReadsYoutube(): Boolean

/**
 * Prépare la lecture des pages YouTube par le lecteur de l'app (bureau : récupère yt-dlp s'il manque) ; vrai si
 * [trailerEngineReadsYoutube] l'est ensuite. Suspendu : le travail se fait hors du fil de l'interface.
 */
expect suspend fun prepareYoutubeSupport(): Boolean

/** Vidéo d'un aperçu muet. */
sealed interface AmbientSource {
    /** Vidéo YouTube [key] ; extrait de [startSec] à [endSec] (0 : jusqu'à la fin) ; [loop] : rejouée sans fin. */
    data class YouTube(val key: String, val startSec: Int = 0, val endSec: Int = 0, val loop: Boolean = true) : AmbientSource

    /** Fichier vidéo direct. */
    data class Direct(val url: String, val loop: Boolean = true) : AmbientSource
}

/** État d'un aperçu : en chargement (invisible), lu (il apparaît en fondu), terminé (sans boucle), refusé (repli). */
enum class AmbientStatus { Loading, Playing, Ended, Failed }

/** L'appareil sait lire cet aperçu (sinon le visuel fixe reste, sans rien charger). */
expect fun ambientSupported(source: AmbientSource): Boolean

/**
 * Aperçu vidéo muet ([muted] faux : son activé), dessiné dans [modifier] en « cover » (les bords débordent et sont coupés,
 * comme `fitPreview` du web : 12 % de marge qui masquent les barres de YouTube). [playing] faux : en pause. Ne prend ni le
 * focus ni les touches. [onStatus] : voir [AmbientStatus].
 */
@Composable
expect fun AmbientVideo(source: AmbientSource, playing: Boolean, muted: Boolean, onStatus: (AmbientStatus) -> Unit, modifier: Modifier = Modifier)

/** Cadre d'une vidéo 16:9 qui couvre une zone (ui/preview.ts `fitPreview`). Logique pure. */
object AmbientFit {
    /** Débordement qui masque les barres de YouTube. */
    const val OVERSCAN = 1.12f

    /** Rectangle (gauche, haut, largeur, hauteur) relatif à la zone [w]×[h] ; [center] : centré, sinon ancré en bas. */
    fun cover(w: Float, h: Float, center: Boolean, k: Float = OVERSCAN): FloatArray {
        if (!(w > 0f) || !(h > 0f)) return floatArrayOf(0f, 0f, 0f, 0f)
        var vw = w * k
        var vh = vw * 9f / 16f
        if (vh < h * k) {
            vh = h * k
            vw = vh * 16f / 9f
        }
        return floatArrayOf((w - vw) / 2f, if (center) (h - vh) / 2f else h - vh, vw, vh)
    }
}

/**
 * Page HTML d'un aperçu dans une vue web (Android) : lecteur YouTube (API IFrame, domaine sans cookie, mêmes paramètres
 * que `ambientSrc` du web) ou balise `<video>` muette. Les états remontent par `Ls.state("playing"|"ended"|"error")` ;
 * `lsPlay()`, `lsPause()`, `lsMute(bool)` pilotent la lecture. Logique pure.
 */
object AmbientHtml {
    /** Origine de la page (en-tête Referer exigé par YouTube pour les lecteurs intégrés). */
    const val ORIGIN = "https://laststream.app/"

    private fun js(s: String) = "'" + s.replace("\\", "\\\\").replace("'", "\\'").replace("<", "\\x3c") + "'"

    fun page(source: AmbientSource, muted: Boolean = true): String {
        val style = "<style>html,body{margin:0;height:100%;background:#000;overflow:hidden}#p,video{position:absolute;inset:0;width:100%;height:100%;border:0;object-fit:cover}</style>"
        val body = when (source) {
            is AmbientSource.YouTube -> youtube(source, muted)
            is AmbientSource.Direct -> direct(source, muted)
        }
        return "<!doctype html><html><head><meta name='viewport' content='width=device-width,initial-scale=1'>$style</head><body>$body</body></html>"
    }

    private fun youtube(s: AmbientSource.YouTube, muted: Boolean): String {
        val vars = buildString {
            append("{autoplay:1,mute:1,controls:0,loop:${if (s.loop) 1 else 0},playlist:${js(s.key)},modestbranding:1,rel:0,playsinline:1,")
            append("disablekb:1,iv_load_policy:3,cc_load_policy:0,fs:0,enablejsapi:1")
            if (s.startSec > 0) append(",start:${s.startSec}")
            if (s.endSec > 0) append(",end:${s.endSec}")
            append("}")
        }
        return "<div id='p'></div><script>var p,m=${!muted};" +
            "function st(x){try{Ls.state(x)}catch(e){}}" +
            "function lsPlay(){p&&p.playVideo&&p.playVideo()}function lsPause(){p&&p.pauseVideo&&p.pauseVideo()}" +
            "function lsMute(b){m=!b;if(p&&p.mute){b?p.mute():(p.unMute(),p.setVolume(80))}}" +
            "function onYouTubeIframeAPIReady(){p=new YT.Player('p',{host:'https://www.youtube-nocookie.com',videoId:${js(s.key)},playerVars:$vars," +
            "events:{onReady:function(e){e.target.mute();if(m){e.target.unMute()}e.target.playVideo()}," +
            "onStateChange:function(e){if(e.data==1)st('playing');else if(e.data==0)st('ended')}," +
            "onError:function(){st('error')}}})}</script>" +
            "<script src='https://www.youtube.com/iframe_api' onerror=\"st('error')\"></script>"
    }

    private fun direct(s: AmbientSource.Direct, muted: Boolean): String =
        "<video id='v' autoplay playsinline ${if (muted) "muted" else ""} ${if (s.loop) "loop" else ""} preload='auto'></video><script>" +
            "var v=document.getElementById('v');function st(x){try{Ls.state(x)}catch(e){}}" +
            "v.addEventListener('playing',function(){st('playing')});v.addEventListener('ended',function(){st('ended')});" +
            "v.addEventListener('error',function(){st('error')});v.src=${js(s.url)};" +
            "function lsPlay(){v.play()}function lsPause(){v.pause()}function lsMute(b){v.muted=b}</script>"

    /** Statut remonté par la page. */
    fun status(s: String): AmbientStatus? = when (s) {
        "playing" -> AmbientStatus.Playing
        "ended" -> AmbientStatus.Ended
        "error" -> AmbientStatus.Failed
        else -> null
    }
}
