package app.laststream.core.data

/** Entrée du répertoire central d'une archive zip : méthode (0 stockée, 8 compressée), tailles et place de l'en-tête local. */
data class ZipEntry(val name: String, val method: Int, val packed: Long, val size: Long, val localOffset: Long)

/**
 * Lecture du répertoire d'une archive zip (jar, aar) dont on ne télécharge que des morceaux (`Range`) : la fin de
 * l'archive (répertoire central), puis seulement les fichiers voulus. Les archives d'ONNX Runtime font 55 à 60 Mo pour
 * toutes les plateformes ; on n'en tire que les 7 à 14 Mo de celle de l'appareil. Pur.
 */
object RemoteZip {
    /** Fin d'archive lue d'abord : enregistrement de fin (22 octets) et commentaire éventuel (65 535 au plus). */
    const val TAIL = 22 + 65_535
    private const val EOCD = 0x06054b50
    private const val CENTRAL = 0x02014b50
    private const val LOCAL = 0x04034b50
    /** En-tête local fixe : 30 octets, puis le nom et le champ supplémentaire. */
    const val LOCAL_HEADER = 30

    private fun u16(b: ByteArray, at: Int): Int = (b[at].toInt() and 0xFF) or ((b[at + 1].toInt() and 0xFF) shl 8)
    private fun u32(b: ByteArray, at: Int): Long = u16(b, at).toLong() or (u16(b, at + 2).toLong() shl 16)

    /** Place et taille du répertoire central d'après la fin de l'archive ([tail]), null si ce n'est pas un zip lisible. */
    fun directory(tail: ByteArray): Pair<Long, Long>? {
        var at = tail.size - 22
        while (at >= 0) {
            if (u32(tail, at).toInt() == EOCD) return u32(tail, at + 16) to u32(tail, at + 12)
            at--
        }
        return null
    }

    /** Entrées du répertoire central ([dir] : ses octets). */
    fun entries(dir: ByteArray): List<ZipEntry> {
        val out = mutableListOf<ZipEntry>()
        var at = 0
        while (at + 46 <= dir.size && u32(dir, at).toInt() == CENTRAL) {
            val nameLen = u16(dir, at + 28)
            val extra = u16(dir, at + 30)
            val comment = u16(dir, at + 32)
            if (at + 46 + nameLen > dir.size) break
            val name = dir.copyOfRange(at + 46, at + 46 + nameLen).decodeToString()
            out += ZipEntry(name, u16(dir, at + 10), u32(dir, at + 20), u32(dir, at + 24), u32(dir, at + 42))
            at += 46 + nameLen + extra + comment
        }
        return out
    }

    /** Décalage des données d'une entrée après son en-tête local ([header] : ses 30 premiers octets), null si invalide. */
    fun dataOffset(header: ByteArray): Int? {
        if (header.size < LOCAL_HEADER || u32(header, 0).toInt() != LOCAL) return null
        return LOCAL_HEADER + u16(header, 26) + u16(header, 28)
    }

    /** Taille totale d'après un en-tête `Content-Range: bytes a-b/total`, null si absente. */
    fun totalOf(contentRange: String?): Long? = contentRange?.substringAfterLast('/', "")?.trim()?.toLongOrNull()
}
