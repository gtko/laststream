package app.laststream.core.data

import app.laststream.core.api.ApiClient
import app.laststream.core.api.download
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * Premier usage de « Qui est à l'écran ? » : modèles (Hugging Face) et fichiers natifs d'ONNX Runtime (Maven Central)
 * téléchargés directement par l'appareil dans son cache, vérifiés (taille, SHA-256) puis gardés. Un fichier partiel
 * (`.part`) reprend où il s'était arrêté ; un fichier qui ne correspond pas est effacé et retéléchargé.
 */
class FaceInstaller(
    private val api: ApiClient,
    private val runtime: FaceRuntime,
    /** Modèles à installer (ceux de [FaceModels] ; les tests en donnent de petits). */
    private val models: List<FaceFile> = FaceModels.MODELS,
) {
    private val lock = Mutex()

    /** Tous les fichiers sont là et vérifiés (sans rien télécharger). */
    fun installed(): Boolean =
        models.all { ok(it.name, it.bytes, it.sha256) } && runtime.archive?.entries.orEmpty().all { ok(it.name, it.bytes, it.sha256) }

    private val checked = HashSet<String>()

    private fun ok(name: String, bytes: Long, sha: String): Boolean {
        if (name in checked) return runtime.files.size(name) == bytes
        val good = runtime.files.size(name) == bytes && runtime.sha256(name) == sha
        if (good) checked += name
        return good
    }

    /** Télécharge ce qui manque ; [progress] reçoit les octets reçus sur le total attendu. */
    suspend fun ensure(progress: (Long, Long) -> Unit = { _, _ -> }) = lock.withLock {
        val archive = runtime.archive
        val total = FaceModels.downloadBytes(archive, models)
        var done = 0L
        val step = { n: Long -> done += n; progress(done, total) }
        for (m in models) {
            installModel(m)
            step(m.download)
        }
        if (archive != null) {
            val missing = archive.entries.filter { !ok(it.name, it.bytes, it.sha256) }
            if (missing.isNotEmpty()) extract(archive.url, missing) { step(it) } else step(archive.entries.sumOf { it.packed })
        }
    }

    private suspend fun installModel(m: FaceFile) = when {
        ok(m.name, m.bytes, m.sha256) -> Unit
        m.gzipped > 0 -> fetchGzip(m)
        else -> fetchFile(m)
    }

    private suspend fun fetchFile(f: FaceFile) {
        val part = f.name + PART
        val store = runtime.files
        if (store.size(part) > f.bytes) store.remove(part)
        val from = store.size(part)
        if (from < f.bytes) {
            api.download(f.url, emptyMap(), from, onHead = { head ->
                val status = head.status
                check(status == 200 || status == 206) { "model_http_$status" }
                if (status == 200 && from > 0) store.truncate(part)
            }) { b, n -> store.append(part, b, n) }
        }
        finish(part, f.name, f.bytes, f.sha256)
    }

    /** Fichier servi compressé, écrit décompressé au fil de l'eau (une coupure repart du début). */
    private suspend fun fetchGzip(f: FaceFile) {
        val part = f.name + PART
        val store = runtime.files
        store.remove(part)
        val inflate = runtime.inflater()
        var header = GZIP_HEADER
        try {
            api.download(f.url, emptyMap(), 0, onHead = { check(it.status == 200) { "model_http_${it.status}" } }) { b, n ->
                val skip = minOf(header, n)
                header -= skip
                if (n > skip) inflate.push(b.copyOfRange(skip, n), n - skip) { o, m -> store.append(part, o, m) }
            }
        } finally {
            inflate.end()
        }
        finish(part, f.name, f.bytes, f.sha256)
    }

    private fun finish(part: String, name: String, bytes: Long, sha: String) {
        val store = runtime.files
        val good = store.size(part) == bytes && runtime.sha256(part) == sha
        if (!good) { store.remove(part); error("model_corrupt:$name") }
        store.remove(name)
        check(runtime.rename(part, name)) { "model_rename:$name" }
        checked += name
    }

    /** Fichiers natifs tirés de l'archive par morceaux : répertoire central, puis chaque fichier voulu. */
    private suspend fun extract(url: String, wanted: List<NativeEntry>, step: (Long) -> Unit) {
        var total = 0L
        val tail = range(url, null, RemoteZip.TAIL.toLong()) { total = it }
        val (dirAt, dirLen) = RemoteZip.directory(tail) ?: error("ort_archive")
        val tailStart = total - tail.size
        val dir = if (dirAt >= tailStart) tail.copyOfRange((dirAt - tailStart).toInt(), (dirAt - tailStart + dirLen).toInt())
        else range(url, dirAt, dirAt + dirLen - 1)
        val byName = RemoteZip.entries(dir).associateBy { it.name }
        for (w in wanted) {
            val e = byName[w.entry] ?: error("ort_entry:${w.entry}")
            val header = range(url, e.localOffset, e.localOffset + RemoteZip.LOCAL_HEADER - 1)
            val start = e.localOffset + (RemoteZip.dataOffset(header) ?: error("ort_header"))
            val part = w.name + PART
            runtime.files.remove(part)
            val inflate = if (e.method == 8) runtime.inflater() else null
            try {
                stream(url, start, start + e.packed - 1) { b, n ->
                    if (inflate == null) runtime.files.append(part, b, n) else inflate.push(b, n) { o, m -> runtime.files.append(part, o, m) }
                }
            } finally {
                inflate?.end()
            }
            finish(part, w.name, w.bytes, w.sha256)
            step(w.packed)
        }
    }

    /** Octets [from]..[to] (ou les [to] derniers si [from] est nul) ; [onTotal] reçoit la taille de l'archive. */
    private suspend fun range(url: String, from: Long?, to: Long, onTotal: (Long) -> Unit = {}): ByteArray {
        val spec = if (from == null) "bytes=-$to" else "bytes=$from-$to"
        val out = ByteSink()
        api.download(url, mapOf("Range" to spec), 0, onHead = { head ->
            check(head.status == 206) { "ort_range_${head.status}" }
            RemoteZip.totalOf(head.contentRange)?.let(onTotal)
        }) { b, n -> out.add(b, n) }
        return out.bytes()
    }

    private suspend fun stream(url: String, from: Long, to: Long, onChunk: (ByteArray, Int) -> Unit) {
        api.download(url, mapOf("Range" to "bytes=$from-$to"), 0, onHead = { check(it.status == 206) { "ort_range_${it.status}" } }) { b, n -> onChunk(b, n) }
    }

    private companion object {
        const val PART = ".part"
        /** En-tête gzip sans champ facultatif (nos fichiers sont compressés sans nom). */
        const val GZIP_HEADER = 10
    }
}

/** Tampon d'octets qui grandit au besoin (réponses courtes : en-têtes zip, photos). */
class ByteSink(private val limit: Int = Int.MAX_VALUE) {
    private var buf = ByteArray(16 * 1024)
    var size = 0
        private set

    fun add(b: ByteArray, n: Int) {
        check(size + n <= limit) { "too_large" }
        if (size + n > buf.size) buf = buf.copyOf(maxOf(buf.size * 2, size + n))
        b.copyInto(buf, size, 0, n)
        size += n
    }

    fun bytes(): ByteArray = buf.copyOf(size)
}
