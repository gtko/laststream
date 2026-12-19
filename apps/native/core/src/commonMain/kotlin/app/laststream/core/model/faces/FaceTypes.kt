package app.laststream.core.model.faces

// « Qui est à l'écran ? » (web : apps/web/src/faces/match.ts) : types communs de la reconnaissance des visages. Tout reste
// sur l'appareil ; les empreintes ne vivent qu'en mémoire le temps de la lecture (voir FaceRepository.forget).

/** Cadre dans l'image analysée, en pixels. */
data class FaceBox(val x: Float, val y: Float, val width: Float, val height: Float) {
    val area: Float get() = width * height
    val right: Float get() = x + width
    val bottom: Float get() = y + height

    /** Même cadre décalé de ([dx], [dy]) : visage trouvé sur une tuile, ramené dans l'image entière. */
    fun shifted(dx: Float, dy: Float) = FaceBox(x + dx, y + dy, width, height)
}

/** Point de l'image, en pixels. */
data class FacePoint(val x: Float, val y: Float) {
    fun shifted(dx: Float, dy: Float) = FacePoint(x + dx, y + dy)
}

/**
 * Visage repéré par le détecteur (YuNet) : cadre, confiance (0 à 1) et ses 5 repères, dans l'ordre d'ArcFace / SFace :
 * œil à gauche de l'image, œil à droite, bout du nez, coin gauche puis coin droit de la bouche.
 */
data class FaceDetection(val box: FaceBox, val score: Float, val landmarks: List<FacePoint>) {
    fun shifted(dx: Float, dy: Float) = FaceDetection(box.shifted(dx, dy), score, landmarks.map { it.shifted(dx, dy) })
}

/**
 * Personne du casting : [photo] et [photos], ses portraits TMDB ; [stills], des images tirées du titre lui-même où elle
 * est identifiée (même maquillage, même lumière que le film).
 */
data class CastFace(
    val id: String,
    val name: String,
    val role: String = "",
    val photo: String? = null,
    val photos: List<String> = emptyList(),
    val stills: List<String> = emptyList(),
    /** Personnage dessiné ou numérique (web : `charKey`) : sa clé, sinon null pour un comédien. */
    val charKey: String? = null,
)

/** Acteur et empreintes calculées sur ses photos (mémoire seulement, le temps de la lecture). */
class FaceRef(val person: CastFace, val prints: List<FloatArray>)

/**
 * Visage trouvé : son empreinte, d'autres prises du même visage ([alt] : image sans correction des niveaux, tête à
 * l'envers retournée…), vu de profil ou non, confiance du détecteur et repères (pour les points du scan).
 */
class FaceFound(
    val box: FaceBox,
    val print: FloatArray,
    val alt: List<FloatArray> = emptyList(),
    val profile: Boolean = false,
    val score: Float = 1f,
    val landmarks: List<FacePoint> = emptyList(),
)

/** Acteur qui ressemble à un visage : distance d'empreinte et ressemblance affichée (0 à 100). */
data class Candidate(val person: CastFace, val distance: Float, val likeness: Int)

/**
 * Visage de l'image : [person] quand on est sûr ou presque, sinon null ; [likely] quand ce nom est seulement probable (son
 * score est alors affiché) ; [candidates], les acteurs les plus ressemblants (3 au plus) pour laisser choisir.
 */
data class FaceMatch(
    val box: FaceBox,
    val person: CastFace?,
    val likely: Boolean,
    val distance: Float,
    val candidates: List<Candidate>,
    val prints: List<FloatArray> = emptyList(),
    val profile: Boolean = false,
    val landmarks: List<FacePoint> = emptyList(),
) {
    /** Ressemblance montrée à côté du nom (celle du candidat retenu), ou celle de la distance seule. */
    val likeness: Int get() = candidates.firstOrNull { it.person == person }?.likeness ?: FaceVectors.likeness(distance)
}

/** Titre lu : le casting comparé est le sien (épisode et saison compris pour une série). */
data class FaceTitle(
    val type: String,
    val id: String,
    val season: Int? = null,
    val episode: Int? = null,
    val cast: List<CastFace> = emptyList(),
    /** Dessin animé : les têtes sont comparées aux personnages, jamais aux photos des comédiens de doublage. */
    val animated: Boolean = false,
    /** Nom du titre et studios connus de la fiche (choix du wiki des personnages). */
    val name: String = "",
    val companies: List<String> = emptyList(),
)

/** Étapes de l'analyse, pour l'affichage pendant le calcul. */
sealed interface FaceEvent {
    /** Premier usage : modèles et moteur téléchargés ([done] / [total] octets, total 0 si inconnu). */
    data class Download(val done: Long, val total: Long) : FaceEvent

    /** Visages sûrs de l'image entière, dès la détection (points du scan posés avant les empreintes). */
    data class Spotted(val faces: List<FaceDetection>, val width: Int, val height: Int) : FaceEvent

    /** Comparaison au casting : [done] acteurs sur [total], [person] celui qu'on vient de comparer. */
    data class Comparing(val done: Int, val total: Int, val person: CastFace?) : FaceEvent

    /** Visages incertains revus avec d'autres photos des acteurs. */
    data object Refining : FaceEvent

    /** Personnages dessinés ou numériques : têtes de l'image cherchées. */
    data object Characters : FaceEvent

    /** Personnages pas encore préparés calculés à la pause ([done] sur [total]). */
    data class PreparingCharacters(val done: Int, val total: Int) : FaceEvent
}

/** Résultat d'une analyse : taille de l'image analysée, nombre de visages trouvés et visages nommés ou non. */
data class FaceAnalysis(
    val width: Int,
    val height: Int,
    val found: Int,
    val matches: List<FaceMatch>,
    /** Dessin animé sans tête trouvée : personnages du plus au moins ressemblant à l'image entière. */
    val ranking: List<CastFace> = emptyList(),
    /** Analyse de personnages (dessin animé). */
    val characters: Boolean = false,
) {
    val named: Int get() = matches.count { it.person != null }
}
