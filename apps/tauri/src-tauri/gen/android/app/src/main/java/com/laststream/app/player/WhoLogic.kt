package com.laststream.app.player

import org.json.JSONObject

/** Visage renvoyé par la page : cadre en fractions de l'image (0..1), nom et rôle s'il est reconnu, sinon vides. */
data class WhoFace(val x: Double, val y: Double, val w: Double, val h: Double, val name: String, val role: String, val personId: String) {
    val named: Boolean get() = name.isNotEmpty() && personId.isNotEmpty()
}

/** Réponse de la page à une image : visages et phrase à afficher (déjà traduite). */
data class WhoResult(val id: Int, val faces: List<WhoFace>, val message: String)

/**
 * « Qui est à l'écran ? » (LAST-1692), partie sans Android : taille de l'image envoyée, lecture de la réponse de la page,
 * placement des cadres sur la vidéo affichée. La reconnaissance elle-même se fait dans la page, sur l'appareil.
 */
object WhoLogic {
    /** Image envoyée à la page : assez grande pour des visages, sans faire transiter une image pleine résolution. */
    const val MAX_WIDTH = 960

    /** Dimensions réduites (proportions gardées) ; jamais agrandies. */
    fun scaledSize(width: Int, height: Int, max: Int = MAX_WIDTH): Pair<Int, Int> {
        if (width <= 0 || height <= 0) return 0 to 0
        if (width <= max) return width to height
        return max to maxOf(1, Math.round(height.toDouble() * max / width).toInt())
    }

    private fun frac(o: JSONObject, key: String): Double? {
        val v = o.optDouble(key, Double.NaN)
        return if (v.isNaN()) null else v.coerceIn(0.0, 1.0)
    }

    /** `{ id, faces: [{x, y, w, h, name, role, personId}], message }` ; null si illisible. Les visages mal formés sont ignorés. */
    fun parseResult(o: JSONObject): WhoResult? {
        if (!o.has("id")) return null
        val id = o.optInt("id", -1)
        val list = o.optJSONArray("faces")
        val faces = ArrayList<WhoFace>()
        if (list != null) {
            for (i in 0 until list.length()) {
                val f = list.optJSONObject(i) ?: continue
                val x = frac(f, "x") ?: continue
                val y = frac(f, "y") ?: continue
                val w = frac(f, "w") ?: continue
                val h = frac(f, "h") ?: continue
                if (w <= 0.0 || h <= 0.0) continue
                faces.add(WhoFace(x, y, w, h, f.optString("name", ""), f.optString("role", ""), f.optString("personId", "")))
            }
        }
        return WhoResult(id, faces, o.optString("message", ""))
    }

    /** Cadre en pixels (gauche, haut, largeur, hauteur) sur la surface vidéo posée en (left, top) et de taille (width, height). */
    fun boxOnView(f: WhoFace, left: Int, top: Int, width: Int, height: Int): IntArray = intArrayOf(
        left + Math.round(f.x * width).toInt(),
        top + Math.round(f.y * height).toInt(),
        maxOf(1, Math.round(f.w * width).toInt()),
        maxOf(1, Math.round(f.h * height).toInt()),
    )

    /** Visage bas dans l'image : l'étiquette passe au-dessus du cadre pour rester visible. */
    fun labelAbove(f: WhoFace): Boolean = f.y + f.h > 0.72
}
