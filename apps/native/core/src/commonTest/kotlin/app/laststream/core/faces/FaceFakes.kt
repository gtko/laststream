package app.laststream.core.faces

import app.laststream.core.data.CharNets
import app.laststream.core.data.DownloadStore
import app.laststream.core.data.FaceFile
import app.laststream.core.data.FaceNets
import app.laststream.core.data.FaceRuntime
import app.laststream.core.data.ImageNet
import app.laststream.core.data.Inflate
import app.laststream.core.data.NativeArchive
import app.laststream.core.model.faces.FaceGeometry
import app.laststream.core.model.faces.Pixels
import app.laststream.core.model.faces.YuNet
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min

// Faux moteur de reconnaissance : les « visages » sont des carrés de couleur vive sur fond gris ; le faux détecteur les
// retrouve (avec des repères aux proportions d'un vrai visage), la fausse empreinte est la teinte du carré. Deux carrés de
// même teinte sont « la même personne », deux teintes différentes sont deux personnes.

/** Teinte n° [n] (0 à 11), au milieu de sa tranche de 30° : reste dans sa tranche après la correction des niveaux. */
fun hue(n: Int): Int {
    val h = (n * 30 + 15) % 360
    val x = ((1 - kotlin.math.abs((h / 60.0) % 2 - 1)) * 220).toInt()
    val (r, g, b) = when (h / 60) {
        0 -> Triple(220, x, 0)
        1 -> Triple(x, 220, 0)
        2 -> Triple(0, 220, x)
        3 -> Triple(0, x, 220)
        4 -> Triple(x, 0, 220)
        else -> Triple(220, 0, x)
    }
    return (0xFF shl 24) or ((r + 20) shl 16) or ((g + 20) shl 8) or (b + 20)
}

/** Image grise de [w] × [h] avec des carrés (x, y, côté, teinte). */
fun scene(w: Int, h: Int, vararg squares: IntArray): Pixels {
    val px = IntArray(w * h) { 0xFF808080.toInt() }
    for ((x, y, side, n) in squares.map { it.toList() }) {
        for (yy in y until min(h, y + side)) for (xx in x until min(w, x + side)) px[yy * w + xx] = hue(n)
    }
    return Pixels(w, h, px)
}

/** « Fichier image » des tests : largeur, hauteur puis pixels, décodé par [FakeRuntime.decode]. */
fun encode(p: Pixels): ByteArray {
    val out = ByteArray(8 + 4 * p.argb.size)
    fun put(at: Int, v: Int) { for (k in 0 until 4) out[at + k] = (v shr (8 * k)).toByte() }
    put(0, p.width); put(4, p.height)
    p.argb.forEachIndexed { i, c -> put(8 + 4 * i, c) }
    return out
}

private fun read(b: ByteArray, at: Int): Int = (0 until 4).fold(0) { acc, k -> acc or ((b[at + k].toInt() and 0xFF) shl (8 * k)) }

internal fun saturated(r: Float, g: Float, b: Float) = max(r, max(g, b)) - min(r, min(g, b)) > 80f

/** Tranche de teinte (0 à 11) d'une couleur vive. */
internal fun bucket(r: Float, g: Float, b: Float): Int {
    val mx = max(r, max(g, b))
    val mn = min(r, min(g, b))
    val d = mx - mn
    val h = when (mx) {
        r -> 60 * (((g - b) / d) % 6)
        g -> 60 * ((b - r) / d + 2)
        else -> 60 * ((r - g) / d + 4)
    }
    return (((h + 360) % 360) / 30).toInt().coerceIn(0, 11)
}

/** Faux YuNet + SFace. */
class FakeNets : FaceNets {
    var detects = 0
    var embeds = 0
    var closed = false

    override fun detect(input: FloatArray): Map<String, FloatArray> {
        detects++
        val size = YuNet.INPUT
        val n = size * size
        fun sat(x: Int, y: Int) = saturated(input[2 * n + y * size + x], input[n + y * size + x], input[y * size + x])
        // Carrés repérés sur une grille de 4 pixels : boîte englobante de chaque groupe de cases vives voisines.
        val step = 4
        val cells = size / step
        val seen = BooleanArray(cells * cells)
        val boxes = mutableListOf<IntArray>()
        for (cy in 0 until cells) for (cx in 0 until cells) {
            if (seen[cy * cells + cx] || !sat(cx * step + 1, cy * step + 1)) continue
            val box = intArrayOf(cx, cy, cx, cy)
            val stack = ArrayDeque(listOf(cx to cy))
            seen[cy * cells + cx] = true
            while (stack.isNotEmpty()) {
                val (x, y) = stack.removeLast()
                box[0] = min(box[0], x); box[1] = min(box[1], y); box[2] = max(box[2], x); box[3] = max(box[3], y)
                for ((dx, dy) in listOf(1 to 0, -1 to 0, 0 to 1, 0 to -1)) {
                    val nx = x + dx
                    val ny = y + dy
                    if (nx !in 0 until cells || ny !in 0 until cells || seen[ny * cells + nx] || !sat(nx * step + 1, ny * step + 1)) continue
                    seen[ny * cells + nx] = true
                    stack.addLast(nx to ny)
                }
            }
            boxes += box
        }
        return outputs(boxes.map { b -> floatArrayOf(b[0] * step.toFloat(), b[1] * step.toFloat(), (b[2] - b[0] + 1) * step.toFloat(), (b[3] - b[1] + 1) * step.toFloat()) })
    }

    /** Sorties au format de YuNet : chaque carré dans la case de pas 32 qui contient son centre. */
    private fun outputs(boxes: List<FloatArray>): Map<String, FloatArray> = buildMap {
        for (s in YuNet.STRIDES) {
            val cols = YuNet.INPUT / s
            val cls = FloatArray(cols * cols)
            val obj = FloatArray(cols * cols)
            val bbox = FloatArray(4 * cols * cols)
            val kps = FloatArray(10 * cols * cols)
            if (s == 32) for ((x, y, w, h) in boxes.map { it.toList() }) {
                if (w < 8) continue
                val col = ((x + w / 2) / s).toInt().coerceIn(0, cols - 1)
                val row = ((y + h / 2) / s).toInt().coerceIn(0, cols - 1)
                val i = row * cols + col
                cls[i] = 0.95f; obj[i] = 0.95f
                bbox[4 * i] = (x + w / 2) / s - col; bbox[4 * i + 1] = (y + h / 2) / s - row
                bbox[4 * i + 2] = ln(w / s); bbox[4 * i + 3] = ln(h / s)
                FaceGeometry.TEMPLATE_112.forEachIndexed { k, p ->
                    kps[10 * i + 2 * k] = (x + p.x / 112f * w) / s - col
                    kps[10 * i + 2 * k + 1] = (y + p.y / 112f * h) / s - row
                }
            }
            YuNet.outputs(s).zip(listOf(cls, obj, bbox, kps)).forEach { (k, v) -> put(k, v) }
        }
    }

    /** Empreinte : la tranche de teinte du centre du visage aligné (deux teintes voisines se ressemblent un peu). */
    override fun embed(input: FloatArray): FloatArray {
        embeds++
        val n = 112 * 112
        val at = 56 * 112 + 56
        val out = FloatArray(128)
        val r = input[2 * n + at]
        val g = input[n + at]
        val b = input[at]
        if (saturated(r, g, b)) {
            val k = bucket(r, g, b)
            out[k] = 1f
            out[(k + 1) % 12] = 0.3f
        } else out[100] = 1f
        return out
    }

    override fun close() { closed = true }
}

/** Dossier en mémoire, contenu lisible par les tests. */
class FakeFiles : DownloadStore {
    val files = LinkedHashMap<String, ByteArray>()
    override fun size(name: String) = files[name]?.size?.toLong() ?: 0L
    override fun append(name: String, bytes: ByteArray, len: Int) { files[name] = (files[name] ?: ByteArray(0)) + bytes.copyOf(len) }
    override fun truncate(name: String) { files[name] = ByteArray(0) }
    override fun remove(name: String) { files.remove(name) }
    override fun pathOf(name: String) = "/mem/$name"
    override fun usage(): Pair<Long, Long?> = files.values.sumOf { it.size.toLong() } to null
}

/** Empreinte des tests (pas un vrai SHA-256) : taille et somme des octets. */
fun fakeSha(bytes: ByteArray): String = "len${bytes.size}-sum${bytes.fold(0L) { a, b -> a * 31 + b }}"

/** Faux encodeur d'image : la moyenne de chaque plan de couleur. */
class FakeImageNet : ImageNet {
    var closed = false
    override fun embed(input: FloatArray): FloatArray {
        check(!closed) { "closed" }
        val n = input.size / 3
        return FloatArray(3) { c -> (c * n until (c + 1) * n).sumOf { input[it].toDouble() }.toFloat() / n }
    }
    override fun close() { closed = true }
}

/** Faux moteur de la plateforme. */
class FakeRuntime(override val archive: NativeArchive? = null, val failOpen: Boolean = false) : FaceRuntime {
    override val files = FakeFiles()
    val nets = FakeNets()
    val charNets = FakeCharNets()
    var opened = 0
    var charsOpened = 0
    override fun openChars(dino: String, heads: String): CharNets {
        check(!failOpen) { "no_runtime" }
        charsOpened++
        return charNets
    }
    val images = mutableListOf<FakeImageNet>()
    override fun openImage(path: String): ImageNet {
        check(!failOpen) { "no_runtime" }
        return FakeImageNet().also { images += it }
    }
    override fun sha256(name: String) = files.files[name]?.let(::fakeSha)
    override fun rename(from: String, to: String): Boolean {
        val b = files.files.remove(from) ?: return false
        files.files[to] = b
        return true
    }
    override fun inflater(): Inflate = object : Inflate {
        override fun push(input: ByteArray, len: Int, out: (ByteArray, Int) -> Unit) = out(input, len)
        override fun end() {}
    }
    override fun decode(bytes: ByteArray, maxWidth: Int): Pixels? {
        if (bytes.size < 8) return null
        val w = read(bytes, 0)
        val h = read(bytes, 4)
        if (w <= 0 || h <= 0 || bytes.size != 8 + 4 * w * h) return null
        return Pixels(w, h, IntArray(w * h) { read(bytes, 8 + 4 * it) })
    }
    override fun open(detector: String, recognizer: String): FaceNets {
        check(!failOpen) { "no_runtime" }
        opened++
        return nets
    }
}

/** Petits « modèles » de test et leur fichier de téléchargement. */
val TEST_MODELS: List<Pair<FaceFile, ByteArray>> = listOf("det.onnx", "rec.onnx").mapIndexed { i, name ->
    val bytes = ByteArray(1000 + 500 * i) { (it * 7 + i).toByte() }
    FaceFile(name, "https://huggingface.co/test/$name", bytes.size.toLong(), fakeSha(bytes)) to bytes
}

/** Petits « modèles » des personnages. */
val TEST_CHAR_MODELS: List<Pair<FaceFile, ByteArray>> = listOf("dino.onnx", "heads.onnx").mapIndexed { i, name ->
    val bytes = ByteArray(700 + 300 * i) { (it * 3 + i).toByte() }
    FaceFile(name, "https://huggingface.co/test/$name", bytes.size.toLong(), fakeSha(bytes)) to bytes
}

/**
 * Faux internet pour la reconnaissance : fichiers par adresse, lectures partielles (`Range`, 206), tout le reste en 404.
 * [hits] compte les requêtes par adresse.
 */
class FaceWeb {
    val files = LinkedHashMap<String, ByteArray>()
    val hits = LinkedHashMap<String, Int>()
    val ranges = mutableListOf<String>()
    var ignoreRange = false

    val engine = MockEngine { req ->
        val url = req.url.toString().substringBefore('?')
        hits[url] = (hits[url] ?: 0) + 1
        val body = files[url] ?: return@MockEngine respond("""{"error":"not_found"}""", HttpStatusCode.NotFound)
        val range = req.headers["Range"]
        if (range == null || ignoreRange) return@MockEngine respond(body, HttpStatusCode.OK, headersOf("Content-Length", body.size.toString()))
        ranges += range
        val spec = range.removePrefix("bytes=")
        val (from, to) = if (spec.startsWith("-")) max(0, body.size - spec.drop(1).toInt()) to body.size - 1
        else spec.substringBefore('-').toInt() to min(body.size - 1, spec.substringAfter('-').ifEmpty { "${body.size - 1}" }.toInt())
        respond(body.copyOfRange(from, to + 1), HttpStatusCode.PartialContent, headersOf("Content-Range", "bytes $from-$to/${body.size}"))
    }
}

/** Archive zip minimale (fichiers stockés sans compression) : en-têtes locaux, répertoire central, fin d'archive. */
fun zip(entries: List<Pair<String, ByteArray>>, comment: Int = 0): ByteArray {
    val out = ArrayList<Byte>()
    fun u16(v: Int) { out += (v and 0xFF).toByte(); out += ((v shr 8) and 0xFF).toByte() }
    fun u32(v: Long) { u16((v and 0xFFFF).toInt()); u16(((v shr 16) and 0xFFFF).toInt()) }
    val offsets = mutableListOf<Long>()
    for ((name, data) in entries) {
        offsets += out.size.toLong()
        u32(0x04034b50); u16(20); u16(0); u16(0); u16(0); u16(0); u32(0); u32(data.size.toLong()); u32(data.size.toLong())
        u16(name.length); u16(3); name.encodeToByteArray().forEach { out += it }; repeat(3) { out += 0 }
        data.forEach { out += it }
    }
    val dirAt = out.size.toLong()
    entries.forEachIndexed { i, (name, data) ->
        u32(0x02014b50); u16(20); u16(20); u16(0); u16(0); u16(0); u16(0); u32(0); u32(data.size.toLong()); u32(data.size.toLong())
        u16(name.length); u16(0); u16(0); u16(0); u16(0); u32(0); u32(offsets[i])
        name.encodeToByteArray().forEach { out += it }
    }
    val dirLen = out.size - dirAt
    u32(0x06054b50); u16(0); u16(0); u16(entries.size); u16(entries.size); u32(dirLen); u32(dirAt); u16(comment)
    repeat(comment) { out += 0x20 }
    return out.toByteArray()
}
