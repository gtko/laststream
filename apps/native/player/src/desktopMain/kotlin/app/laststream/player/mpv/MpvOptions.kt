package app.laststream.player.mpv

import app.laststream.player.LoadOptions
import app.laststream.player.TrackKind
import java.util.Locale

/** Une étape à envoyer à mpv : propriété à poser ou commande. Logique pure, testée en desktopTest. */
internal sealed interface MpvStep {
    data class Set(val name: String, val value: String) : MpvStep
    data class Command(val args: List<String>) : MpvStep
}

internal object MpvOptions {
    /**
     * Options posées avant `mpv_initialize`.
     * - `vo=libmpv` : l'image passe par l'API de rendu (voir [SwVideoRenderer]) ; mpv n'ouvre aucune fenêtre.
     * - `hwdec=auto-copy-safe` : décodage matériel (D3D11VA/DXVA2, VideoToolbox, VAAPI/NVDEC) avec recopie en mémoire
     *   centrale. Le moteur de rendu logiciel ne peut pas lire une surface GPU : `auto-safe` y choisirait une méthode
     *   sans recopie, inutilisable, puis retomberait sur le décodage logiciel. `-copy` garde le gain du décodage
     *   matériel (le plus lourd en 1080p HEVC/AV1) pour le prix d'une recopie d'environ 3 Mo par image.
     * - Pas de configuration utilisateur, de raccourcis, d'OSC, de terminal ni de youtube-dl : l'app pilote tout.
     */
    fun initial(extra: Map<String, String> = emptyMap()): List<Pair<String, String>> = (linkedMapOf(
        "vo" to "libmpv",
        "hwdec" to "auto-copy-safe",
        "hwdec-codecs" to "all",
        "vd-lavc-threads" to "0",
        "config" to "no",
        "terminal" to "no",
        "msg-level" to "all=warn",
        "input-default-bindings" to "no",
        "input-vo-keyboard" to "no",
        "osc" to "no",
        "ytdl" to "no",
        "idle" to "yes",
        "keep-open" to "no",
        "audio-client-name" to "Laststream",
        "title" to "Laststream",
        // Réseau : tampon généreux (le flux vient souvent d'un débrideur lointain) et reconnexion des flux HTTP.
        // La taille du tampon ne dépend que des octets : une limite en secondes plafonnerait les vidéos à faible débit.
        "cache" to "yes",
        "cache-secs" to "3600",
        "demuxer-readahead-secs" to "3600",
        "demuxer-max-bytes" to "150MiB",
        "demuxer-max-back-bytes" to "50MiB",
        "network-timeout" to "30",
        "stream-lavf-o" to "reconnect=1,reconnect_streamed=1,reconnect_delay_max=5",
        // Sous-titres : taille relative à l'image, pas à la fenêtre (l'image est rendue à sa taille, puis mise à l'échelle).
        "sub-auto" to "no",
        "sub-ass-override" to "scale",
        // Fluidité du rendu logiciel : zimg multi-fils (13x moins de CPU en 4K 10-bit), SIMD libswscale et abandon VO.
        "sws-fast" to "yes",
        "sws-allow-zimg" to "yes",
        "zimg-fast" to "yes",
        "zimg-scaler" to "bilinear",
        "zimg-threads" to "auto",
        "framedrop" to "vo",
    ) + extra).toList()

    /**
     * Étapes d'un chargement. Les options « par fichier » sont posées comme propriétés globales juste avant `loadfile`,
     * plutôt qu'en 4ᵉ argument de `loadfile` : la place de cet argument a changé en mpv 0.38 (index ajouté).
     */
    fun loadSteps(url: String, options: LoadOptions): List<MpvStep> = buildList {
        add(MpvStep.Set("start", if (options.startSec > 0.0) formatSeconds(options.startSec) else "none"))
        add(MpvStep.Set("alang", Languages.expand(options.audioLanguages).joinToString(",")))
        add(MpvStep.Set("slang", Languages.expand(options.subtitleLanguages).joinToString(",")))
        // Sans langue de sous-titres demandée, aucun sous-titre complet ; la sélection fine se fait au chargement
        // (TrackSelection), avec les pistes forcées.
        add(MpvStep.Set("sid", "auto"))
        add(MpvStep.Set("secondary-sid", "no"))
        add(MpvStep.Set("demuxer-max-bytes", "${options.buffer.aheadMib}MiB"))
        add(MpvStep.Set("demuxer-max-back-bytes", "${options.buffer.backMib}MiB"))
        add(MpvStep.Set("cache-pause-wait", options.buffer.pauseWaitSec.toString()))
        add(MpvStep.Set("aid", "auto"))
        addAll(headerSteps(options.headers))
        add(MpvStep.Command(listOf("change-list", "audio-files", "clr", "")))
        options.audioUrl?.takeIf { it.isNotBlank() }?.let {
            add(MpvStep.Command(listOf("change-list", "audio-files", "append", it)))
        }
        add(MpvStep.Set("sws-scaler", if (options.lowEnd) "fast-bilinear" else "bilinear"))
        add(MpvStep.Set("pause", "no"))
        add(MpvStep.Command(listOf("loadfile", url, "replace")))
    }

    /**
     * En-têtes HTTP. `User-Agent` et `Referer` ont leurs propres options dans mpv (sinon mpv enverrait aussi les siens,
     * en double) ; les autres passent par `http-header-fields`, rempli par `change-list … append` un en-tête à la fois :
     * pas d'échappement des virgules (une valeur de cookie en contient souvent).
     */
    fun headerSteps(headers: Map<String, String>): List<MpvStep> = buildList {
        var userAgent = "Laststream"
        var referrer = ""
        val fields = mutableListOf<String>()
        for ((rawName, rawValue) in headers) {
            val name = rawName.filterNot { it == '\r' || it == '\n' || it == ':' }.trim()
            val value = rawValue.filterNot { it == '\r' || it == '\n' }.trim()
            if (name.isEmpty()) continue
            when (name.lowercase()) {
                "user-agent" -> userAgent = value
                "referer", "referrer" -> referrer = value
                else -> fields += "$name: $value"
            }
        }
        add(MpvStep.Set("user-agent", userAgent))
        add(MpvStep.Set("referrer", referrer))
        add(MpvStep.Command(listOf("change-list", "http-header-fields", "clr", "")))
        fields.forEach { add(MpvStep.Command(listOf("change-list", "http-header-fields", "append", it))) }
    }

    /** `sub-add` : le drapeau `auto` ajoute la piste sans la choisir ; `select` la choisit tout de suite. */
    fun externalSubtitleCommand(url: String, title: String?, language: String?, select: Boolean): List<String> = buildList {
        add("sub-add")
        add(url)
        add(if (select) "select" else "auto")
        if (title != null || language != null) add(title.orEmpty())
        if (language != null) add(language)
    }

    /** Propriété mpv de la piste choisie pour un type, et valeur (`no` pour désactiver). */
    fun trackProperty(kind: TrackKind, id: Int?): MpvStep.Set = MpvStep.Set(
        when (kind) {
            TrackKind.Audio -> "aid"
            TrackKind.Subtitle -> "sid"
            TrackKind.Video -> "vid"
        },
        id?.toString() ?: "no",
    )

    fun formatSeconds(sec: Double): String = String.format(Locale.ROOT, "%.3f", sec)
}
