package app.laststream.core.repo

import app.laststream.core.model.faces.FaceAnalysis
import app.laststream.core.model.faces.FaceEvent
import app.laststream.core.model.faces.FaceTitle

/**
 * « Qui est à l'écran ? » (web : faces/recognize.ts, identify.ts, player/sessionWho.ts) : visages de l'image en pause
 * comparés aux photos TMDB du casting, entièrement sur l'appareil (modèles ONNX téléchargés une fois dans le cache de
 * l'app). Données biométriques : l'image analysée n'est ni gardée ni envoyée ; les empreintes restent en mémoire le temps
 * de la lecture et sont oubliées par [forget].
 */
interface FaceRepository {
    /** La reconnaissance tourne sur cet appareil (moteur branché). Faux : l'interface montre le casting seul. */
    val supported: Boolean

    /** Modèles et moteur déjà présents : la première analyse n'aura rien à télécharger. */
    suspend fun installed(): Boolean

    /** Taille approximative du premier téléchargement, en octets (annoncée avant de le lancer). */
    val downloadBytes: Long

    /**
     * Visages de l'image [jpeg] (image en pause du lecteur) comparés au casting de [title]. [onEvent] suit les étapes
     * (téléchargement, visages repérés, comparaison). Lève une exception si le moteur n'est pas disponible.
     */
    suspend fun identify(jpeg: ByteArray, title: FaceTitle, onEvent: (FaceEvent) -> Unit = {}): FaceAnalysis

    /** Pendant la lecture : empreintes des portraits du casting calculées d'avance (rien n'est affiché). */
    suspend fun warm(title: FaceTitle) {}

    /** Visage confirmé (nom sûr, ou acteur choisi à la main) : ses empreintes servent aux pauses suivantes de cette lecture. */
    fun learn(personId: String, prints: List<FloatArray>)

    /** Fermeture du lecteur : toutes les empreintes calculées sont oubliées. */
    fun forget()
}

/** Aucune reconnaissance (défaut de `AppGraph.faces`) : l'interface montre le casting seul. */
object NoFaceRepository : FaceRepository {
    override val supported = false
    override val downloadBytes = 0L
    override suspend fun installed() = false
    override suspend fun identify(jpeg: ByteArray, title: FaceTitle, onEvent: (FaceEvent) -> Unit): FaceAnalysis =
        throw UnsupportedOperationException("faces")
    override fun learn(personId: String, prints: List<FloatArray>) {}
    override fun forget() {}
}
