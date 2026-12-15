package app.laststream.core.demo

import app.laststream.core.model.AddonRef
import app.laststream.core.model.AddonRefs
import app.laststream.core.model.AddonTitle
import app.laststream.core.model.AddonVideo
import app.laststream.core.model.MediaType
import app.laststream.core.model.StreamSource
import app.laststream.core.model.TitleSummary

/** Titre de démonstration qui n'existe que dans l'extension « Films libres » : une série de courts métrages. */
internal object DemoAddonFiche {
    const val BASE = "https://addon.demo"
    private const val ADDON = "Films libres"
    private const val FILE = "https://download.blender.org/peach/bigbuckbunny_movies/big_buck_bunny_480p_h264.mov"

    val shorts = AddonTitle(
        ref = AddonRef(BASE, "series", "libres:courts"),
        name = "Courts métrages libres",
        mediaType = MediaType.Series,
        year = 2008,
        description = "Les courts métrages de la fondation Blender, servis par l'extension et lus depuis l'appareil.",
        genres = listOf("Animation", "Court métrage"),
        runtime = "12 min",
        videos = listOf(
            AddonVideo("libres:courts:1:1", "Big Buck Bunny", 1, 1, "Un lapin géant se venge de trois rongeurs."),
            AddonVideo("libres:courts:1:2", "Elephants Dream", 1, 2),
            AddonVideo("libres:courts:2:1", "Sintel", 2, 1),
        ),
    )

    /** Carte de la rangée d'accueil de l'extension. */
    val card: TitleSummary get() = requireNotNull(AddonRefs.card(shorts))

    fun title(ref: AddonRef): AddonTitle? = shorts.takeIf { it.ref == ref }

    fun streams(ref: AddonRef, videoId: String): List<StreamSource> =
        if (ref != shorts.ref || shorts.videos.none { it.id == videoId }) emptyList()
        else listOf(StreamSource("addon#$videoId", "$ADDON\n480p", FILE, ADDON, "480p", filename = "$videoId.mov", score = 10.0))
}
