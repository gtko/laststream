package app.laststream.core.model.faces

import kotlin.math.exp
import kotlin.math.sqrt

/**
 * Sorties du détecteur YuNet (OpenCV Zoo, `face_detection_yunet_2023mar.onnx`, licence MIT) rendues en visages : pour
 * chaque pas (8, 16, 32) une grille de cases, chacune avec une classe, une présence, un cadre et 5 repères relatifs à la
 * case (même décodage que `cv::FaceDetectorYN`). Pur.
 */
object YuNet {
    /** Côté de l'entrée du modèle (carrée, voir [FacePixels.letterbox]). */
    const val INPUT = 640
    val STRIDES = listOf(8, 16, 32)

    /** Noms des sorties du modèle pour un pas. */
    fun outputs(stride: Int) = listOf("cls_$stride", "obj_$stride", "bbox_$stride", "kps_$stride")

    /**
     * Visages au-dessus de [threshold] dans l'image d'origine ([scale] : rapport entre l'entrée du modèle et l'image),
     * avant suppression des doublons. [out] : les 12 sorties du modèle, par nom.
     */
    fun decode(out: Map<String, FloatArray>, scale: Float, threshold: Float, input: Int = INPUT): List<FaceDetection> {
        val found = mutableListOf<FaceDetection>()
        for (stride in STRIDES) {
            val cls = out["cls_$stride"] ?: continue
            val obj = out["obj_$stride"] ?: continue
            val bbox = out["bbox_$stride"] ?: continue
            val kps = out["kps_$stride"] ?: continue
            val cols = input / stride
            val cells = minOf(cls.size, obj.size, bbox.size / 4, kps.size / 10)
            for (i in 0 until cells) {
                val score = sqrt(cls[i].coerceIn(0f, 1f) * obj[i].coerceIn(0f, 1f))
                if (score < threshold) continue
                found += cell(i % cols, i / cols, stride, bbox, kps, i, score, scale)
            }
        }
        return found
    }

    private fun cell(col: Int, row: Int, stride: Int, bbox: FloatArray, kps: FloatArray, i: Int, score: Float, scale: Float): FaceDetection {
        val s = stride.toFloat()
        val cx = (col + bbox[4 * i]) * s
        val cy = (row + bbox[4 * i + 1]) * s
        val w = exp(bbox[4 * i + 2]) * s
        val h = exp(bbox[4 * i + 3]) * s
        val box = FaceBox((cx - w / 2) / scale, (cy - h / 2) / scale, w / scale, h / scale)
        val points = List(5) { n -> FacePoint((kps[10 * i + 2 * n] + col) * s / scale, (kps[10 * i + 2 * n + 1] + row) * s / scale) }
        return FaceDetection(box, score, points)
    }
}
