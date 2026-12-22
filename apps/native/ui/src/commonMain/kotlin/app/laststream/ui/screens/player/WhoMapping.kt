package app.laststream.ui.screens.player

import app.laststream.core.i18n.WhoStrings
import app.laststream.core.i18n.fill
import app.laststream.core.model.CastMember
import app.laststream.core.model.FaceBox
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.WhoAiActor
import app.laststream.core.model.WhoAiAnswer
import app.laststream.core.model.WhoAiCharacter
import app.laststream.core.model.faces.CastFace
import app.laststream.core.model.faces.FaceEvent
import app.laststream.core.model.faces.FaceMatch
import app.laststream.core.model.faces.FaceTitle
import kotlin.math.roundToInt
import app.laststream.core.model.faces.FaceBox as PixelBox

/** Passage de la reconnaissance sur l'appareil (cadres en pixels, casting) à l'interface du lecteur. Sans état ni effet. */
internal object WhoMapping {
    private const val LOCAL_MODEL = "local"
    private const val MEGABYTE = 1_000_000.0

    /** Titre lu : type TMDB, épisode et casting illustré de la fiche. */
    fun title(req: PlayRequest, cast: List<CastMember>, animated: Boolean) = FaceTitle(
        type = if (req.title.type == MediaType.Series) "tv" else "movie",
        id = req.title.id,
        season = req.season,
        episode = req.episode,
        cast = cast.filter { !it.photoUrl.isNullOrBlank() }.map { CastFace(it.id, it.name, it.character.orEmpty(), it.photoUrl) },
        animated = animated,
        name = req.title.title,
    )

    /** Cadre en pixels de l'image analysée ramené à [0..1]. */
    fun normalized(box: PixelBox, width: Int, height: Int): FaceBox {
        if (width <= 0 || height <= 0) return FaceBox(0f, 0f, 0f, 0f)
        val x = (box.x / width).coerceIn(0f, 1f)
        val y = (box.y / height).coerceIn(0f, 1f)
        return FaceBox(x, y, (box.width / width).coerceIn(0f, 1f - x), (box.height / height).coerceIn(0f, 1f - y))
    }

    /** Carte d'un visage nommé (score affiché quand le nom est seulement probable), null si personne n'est retenu. */
    fun answer(match: FaceMatch): WhoAiAnswer? {
        val person = match.person ?: return null
        val s = WhoStrings.current
        val role = person.role.takeIf { it.isNotBlank() }
        val named = if (role == null) person.name else "${person.name} ($role)"
        return WhoAiAnswer(
            ok = true,
            intro = if (match.likely) "${s.maybe} : $named" else named,
            actor = WhoAiActor(
                id = person.id.toIntOrNull(),
                name = person.name,
                note = if (match.likely) fill(s.likeness, "pct" to match.likeness) else "",
                profilePath = person.photo,
            ),
            character = role?.let { WhoAiCharacter(it) },
            model = LOCAL_MODEL,
        )
    }

    /** Texte d'état pendant l'analyse, selon l'étape. */
    fun status(event: FaceEvent, downloadBytes: Long): String {
        val s = WhoStrings.current
        return when (event) {
            is FaceEvent.Download ->
                if (event.total > 0 && event.done > 0) {
                    fill(s.preparingPct, "pct" to (event.done * 100.0 / event.total).roundToInt().coerceIn(0, 100))
                } else {
                    fill(s.preparing, "mb" to (downloadBytes / MEGABYTE).roundToInt().coerceAtLeast(1))
                }
            is FaceEvent.Comparing -> fill(s.comparing, "done" to event.done, "total" to event.total)
            FaceEvent.Refining -> s.refining
            FaceEvent.Characters -> s.lookingChars
            is FaceEvent.PreparingCharacters -> fill(s.preparingChars, "done" to event.done, "total" to event.total)
            is FaceEvent.Spotted -> s.looking
        }
    }
}
