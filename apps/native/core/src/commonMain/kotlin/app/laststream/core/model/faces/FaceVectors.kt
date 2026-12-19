package app.laststream.core.model.faces

import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * Empreintes de visage (web : faces/sface.ts et match.ts, `distance`) : vecteurs de norme 1, similarité cosinus, distance
 * ramenée à l'échelle des seuils du web. Pur.
 */
object FaceVectors {
    /**
     * Passage de la similarité cosinus de SFace à l'échelle des distances du web (même personne sous 0,6 environ) : c'est le
     * facteur avec lequel le web combine SFace à dlib (`0.942 * (1 - dot)`), les seuils de [FaceMatching] restent valables.
     */
    const val SFACE_SCALE = 0.942f

    /** Vecteur de norme 1 (le vecteur nul reste nul). */
    fun unit(v: FloatArray): FloatArray {
        var s = 0.0
        for (x in v) s += x * x
        val k = if (s > 0) (1.0 / sqrt(s)).toFloat() else 0f
        return FloatArray(v.size) { v[it] * k }
    }

    /** Produit scalaire sur la longueur commune ; égal au cosinus pour deux vecteurs de norme 1. */
    fun dot(a: FloatArray, b: FloatArray): Float {
        var s = 0.0
        for (i in 0 until minOf(a.size, b.size)) s += a[i] * b[i]
        return s.toFloat()
    }

    /** Similarité cosinus (0 si l'un des vecteurs est nul). */
    fun cosine(a: FloatArray, b: FloatArray): Float {
        val na = sqrt(dot(a, a).toDouble())
        val nb = sqrt(dot(b, b).toDouble())
        return if (na == 0.0 || nb == 0.0) 0f else (dot(a, b) / (na * nb)).toFloat()
    }

    /** Empreinte d'un visage et de son reflet réunies (moins sensible au côté éclairé, à la mèche, au regard de biais). */
    fun merged(a: FloatArray, b: FloatArray): FloatArray = unit(FloatArray(minOf(a.size, b.size)) { a[it] + b[it] })

    /** Distance entre deux empreintes, à l'échelle du web : 0 pour la même empreinte, 2 × [SFACE_SCALE] au plus. */
    fun distance(a: FloatArray, b: FloatArray): Float = SFACE_SCALE * (1f - cosine(a, b))

    /** Ressemblance affichée : 100 % à 0,4 de distance (même personne, photo proche), 0 % à 0,8. Repère, pas une probabilité. */
    fun likeness(d: Float): Int = if (d.isNaN()) 0 else (((0.8f - d) / 0.4f).coerceIn(0f, 1f) * 100).roundToInt()
}
