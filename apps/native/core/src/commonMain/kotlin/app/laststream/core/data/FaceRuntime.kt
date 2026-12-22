package app.laststream.core.data

import app.laststream.core.model.faces.Pixels

/**
 * Réseaux de « Qui est à l'écran ? » une fois chargés (ONNX Runtime sur l'appareil). Les tenseurs sont en NCHW, BGR de 0 à
 * 255 (voir FacePixels.bgrPlanes). Un seul appel à la fois (la reconnaissance passe par une file).
 */
interface FaceNets {
    /** Sorties nommées de YuNet (cls_8… kps_32) pour une entrée [1, 3, 640, 640]. */
    fun detect(input: FloatArray): Map<String, FloatArray>

    /** Empreinte brute de SFace (128 valeurs) pour un visage aligné [1, 3, 112, 112]. */
    fun embed(input: FloatArray): FloatArray

    fun close()
}

/** Sortie d'un réseau : valeurs à plat et dimensions (`[1, jetons, 384]` pour DINOv2, `[1, 5, n]` pour les têtes). */
class NetOutput(val values: FloatArray, val dims: List<Int>)

/**
 * Réseaux des personnages dessinés ou numériques (web : faces/charWorker.ts) : DINOv2-small (empreinte d'une image
 * [1, 3, 224, 224] normalisée) et détecteur de têtes ([1, 3, 640, 640] de 0 à 1), en RGB. Un seul appel à la fois.
 */
interface CharNets {
    fun embed(input: FloatArray): NetOutput

    fun heads(input: FloatArray): NetOutput

    fun close()
}

/** Encodeur d'image (scènes sensibles) : [1, 3, 224, 224] normalisé vers une empreinte. Un seul appel à la fois. */
interface ImageNet {
    fun embed(input: FloatArray): FloatArray

    fun close()
}

/** Décompression d'un flux « deflate » brut (fichier d'une archive zip), morceau par morceau. */
interface Inflate {
    /** Donne [len] octets compressés ; [out] reçoit les octets décompressés disponibles. */
    fun push(input: ByteArray, len: Int, out: (ByteArray, Int) -> Unit)

    fun end()
}

/**
 * Ce que la plateforme fournit à la reconnaissance : dossier du cache, archive d'ONNX Runtime à compléter, décodage des
 * images, empreinte et renommage des fichiers, chargement des réseaux. Android (FaceRuntime.android.kt) et bureau
 * (FaceRuntime.desktop.kt) ; les tests en donnent un faux.
 */
interface FaceRuntime {
    /** Dossier où sont rangés modèles et fichiers natifs. */
    val files: DownloadStore

    /** Fichiers natifs d'ONNX Runtime à télécharger pour cet appareil ; null s'il n'y a rien à télécharger. */
    val archive: NativeArchive?

    /** Empreinte SHA-256 (hexadécimal) d'un fichier du dossier, null s'il manque. */
    fun sha256(name: String): String?

    /** Renomme un fichier du dossier (fichier partiel vérifié → fichier final). */
    fun rename(from: String, to: String): Boolean

    fun inflater(): Inflate

    /** Image JPEG ou PNG décodée, réduite à [maxWidth] de large au plus ; null si illisible. */
    fun decode(bytes: ByteArray, maxWidth: Int): Pixels?

    /** Charge ONNX Runtime (fichiers natifs du dossier) et les deux réseaux ; lève une exception si impossible. */
    fun open(detector: String, recognizer: String): FaceNets

    /** Charge ONNX Runtime et les deux réseaux des personnages ; lève une exception si impossible. */
    fun openChars(dino: String, heads: String): CharNets = throw UnsupportedOperationException("chars")

    /** Charge ONNX Runtime et l'encodeur d'image [path] ; lève une exception si impossible. */
    fun openImage(path: String): ImageNet = throw UnsupportedOperationException("image")
}

/** Moteur de reconnaissance de la plateforme (`Context` Android, null sur bureau) ; null si l'appareil n'en a pas. */
expect fun platformFaceRuntime(context: Any?): FaceRuntime?
