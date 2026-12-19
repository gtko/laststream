package app.laststream.core.data

import app.laststream.core.model.faces.FaceDetection
import app.laststream.core.model.faces.FaceFound
import app.laststream.core.model.faces.FaceGeometry
import app.laststream.core.model.faces.FaceMatching
import app.laststream.core.model.faces.FacePixels
import app.laststream.core.model.faces.FaceVectors
import app.laststream.core.model.faces.Pixels
import app.laststream.core.model.faces.YuNet
import kotlinx.coroutines.yield

/**
 * Visages d'une image et leurs empreintes (web : faces/recognize.ts, `facesIn`, `printAt`, et turned.ts) avec les réseaux
 * chargés ([FaceNets]) : détection sur l'image aux niveaux corrigés, petits visages cherchés par tuiles sur un plan large,
 * doublons écartés, empreinte de chaque visage (et de son reflet) sur l'image corrigée et sur l'image d'origine, tête à
 * l'envers retournée.
 */
class FaceAnalyzer(private val nets: FaceNets) {
    /** Visages de [src] au-dessus de [threshold], doublons écartés, repères plausibles seulement. */
    fun detect(src: Pixels, threshold: Float = WHOLE_THRESHOLD): List<FaceDetection> {
        if (src.width == 0 || src.height == 0) return emptyList()
        val (input, scale) = FacePixels.letterbox(src, YuNet.INPUT)
        val raw = YuNet.decode(nets.detect(FacePixels.bgrPlanes(input)), scale, threshold)
        return FaceGeometry.nms(raw, NMS_IOU, MAX_FACES).filter { FaceGeometry.plausible(it.landmarks, it.box) }
    }

    /** Empreinte d'un visage repéré : visage aligné et son reflet réunis, norme 1. */
    fun printAt(src: Pixels, face: FaceDetection): FloatArray {
        val aligned = FacePixels.aligned(src, face.landmarks)
        val a = FaceVectors.unit(nets.embed(FacePixels.bgrPlanes(aligned)))
        val b = FaceVectors.unit(nets.embed(FacePixels.bgrPlanes(FacePixels.mirror(aligned))))
        return FaceVectors.merged(a, b)
    }

    /** Photo d'un acteur : empreinte du plus grand visage (le sien), null s'il n'y en a pas. */
    fun photoPrint(photo: Pixels): FloatArray? = detect(photo).maxByOrNull { it.box.area }?.let { printAt(photo, it) }

    /** Empreintes de tous les visages assez grands d'une image du titre. */
    fun allPrints(img: Pixels): List<FloatArray> = detect(img).filter { it.box.width >= MIN_FACE_PX }.map { printAt(img, it) }

    /**
     * Visages de l'image en pause. [spotted] reçoit tout de suite les visages sûrs de l'image entière (points du scan),
     * avant les tuiles et les empreintes.
     */
    suspend fun facesIn(frame: Pixels, spotted: (List<FaceDetection>) -> Unit = {}): List<FaceFound> {
        val leveled = FacePixels.autoLevels(frame)
        val whole = detect(leveled)
        whole.filter { it.score >= FaceMatching.UNNAMED_MIN_SCORE }.takeIf { it.isNotEmpty() }?.let(spotted)
        val spots = whole.map { it to true }.toMutableList()
        if (whole.size < TILE_UNTIL) {
            for (t in FaceGeometry.tiles(leveled.width, leveled.height)) {
                yield()
                val tile = FacePixels.cropBox(leveled, t)
                spots += detect(tile, TILE_THRESHOLD).map { it.shifted(t.x, t.y) to false }
            }
        }
        // Image entière d'abord (une tuile peut couper un grand visage), puis la détection la plus sûre.
        val kept = mutableListOf<FaceDetection>()
        for ((d, _) in spots.sortedWith(compareBy<Pair<FaceDetection, Boolean>> { !it.second }.thenByDescending { it.first.score })) {
            if (kept.none { FaceGeometry.overlapRatio(it.box, d.box) > SAME_FACE }) kept += d
        }
        val out = mutableListOf<FaceFound>()
        for (d in kept) {
            if (d.box.width < MIN_FACE_PX || d.box.height < MIN_FACE_PX) continue
            yield()
            val print = printAt(leveled, d)
            val alt = mutableListOf(printAt(frame, d))
            turnedPrint(leveled, d)?.let { alt += it }
            out += FaceFound(d.box, print, alt, FaceGeometry.isProfile(d.landmarks), d.score, d.landmarks)
        }
        return out
    }

    /**
     * Tête à l'envers (web : turned.ts) : le visage recadré est cherché droit puis retourné d'un demi-tour ; s'il est plus net
     * retourné, c'est une tête à l'envers et l'empreinte du visage retourné est rendue. Sur un visage droit : rien.
     */
    fun turnedPrint(src: Pixels, face: FaceDetection): FloatArray? {
        val r = FaceGeometry.padded(face.box, TURN_MARGIN, src.width, src.height)
        if (r.width < MIN_FACE_PX || r.height < MIN_FACE_PX) return null
        val crop = FacePixels.cropBox(src, r)
        val turned = FacePixels.rotate180(crop)
        val upside = detect(turned).maxByOrNull { it.box.area } ?: return null
        val straight = detect(crop).maxByOrNull { it.box.area }
        if (straight != null && straight.score >= upside.score) return null
        return printAt(turned, upside)
    }

    companion object {
        /** Seuil du détecteur sur l'image entière : bas, pour les visages de trois-quarts ou dans l'ombre. */
        const val WHOLE_THRESHOLD = 0.6f
        /** Plus strict sur les tuiles : de près, un motif du décor ressemble vite à un petit visage (LAST-1732). */
        const val TILE_THRESHOLD = 0.8f
        const val NMS_IOU = 0.3f
        const val MAX_FACES = 12
        /** Visage trop petit (pixels) : empreinte peu fiable, on l'ignore. */
        const val MIN_FACE_PX = 36f
        /** Au-delà de ce nombre de visages sur l'image entière, pas de recherche par tuiles. */
        const val TILE_UNTIL = 4
        /** Deux détections qui se recouvrent à ce point : le même visage. */
        const val SAME_FACE = 0.5f
        const val TURN_MARGIN = 0.45f
    }
}
