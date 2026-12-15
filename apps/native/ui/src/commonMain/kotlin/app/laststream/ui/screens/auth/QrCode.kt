package app.laststream.ui.screens.auth

import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import kotlin.math.abs

/**
 * QR code généré en Kotlin pur (port de apps/web/src/ui/qrcode.ts, aucun service ni dépendance) : mode octets,
 * correction d'erreurs M, versions 1 à 10 (jusqu'à 213 octets), selon la norme ISO 18004.
 */
object QrCode {
    private val ECC_PER_BLOCK_M = intArrayOf(0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26)
    private val BLOCKS_M = intArrayOf(0, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5)

    private fun rawModules(ver: Int): Int {
        var r = (16 * ver + 128) * ver + 64
        if (ver >= 2) {
            val n = ver / 7 + 2
            r -= (25 * n - 10) * n - 55
            if (ver >= 7) r -= 36
        }
        return r
    }

    private fun dataCapacity(ver: Int) = rawModules(ver) / 8 - ECC_PER_BLOCK_M[ver] * BLOCKS_M[ver]

    private fun gfMul(x: Int, y: Int): Int {
        var z = 0
        for (i in 7 downTo 0) {
            z = (z shl 1) xor ((z ushr 7) * 0x11d)
            z = z xor (((y ushr i) and 1) * x)
        }
        return z
    }

    private fun rsDivisor(degree: Int): IntArray {
        val res = IntArray(degree)
        res[degree - 1] = 1
        var root = 1
        for (i in 0 until degree) {
            for (j in 0 until degree) {
                res[j] = gfMul(res[j], root)
                if (j + 1 < degree) res[j] = res[j] xor res[j + 1]
            }
            root = gfMul(root, 2)
        }
        return res
    }

    /** Reste de la division des données par le polynôme générateur (octets de correction d'erreurs). */
    internal fun rsRemainder(data: List<Int>, divisor: IntArray): List<Int> {
        val res = ArrayDeque(List(divisor.size) { 0 })
        for (b in data) {
            val factor = b xor res.removeFirst()
            res.addLast(0)
            divisor.forEachIndexed { i, coef -> res[i] = res[i] xor gfMul(coef, factor) }
        }
        return res.toList()
    }

    /** Bits de format (15 bits) pour la correction M et le masque donné. */
    internal fun formatBits(mask: Int): Int {
        val data = mask // M = 00
        var rem = data
        repeat(10) { rem = (rem shl 1) xor ((rem ushr 9) * 0x537) }
        return ((data shl 10) or rem) xor 0x5412
    }

    private fun codewords(bytes: ByteArray, ver: Int): List<Int> {
        val bits = ArrayList<Int>()
        fun put(v: Int, len: Int) {
            for (i in len - 1 downTo 0) bits += (v ushr i) and 1
        }
        put(4, 4)
        put(bytes.size, if (ver >= 10) 16 else 8)
        bytes.forEach { put(it.toInt() and 0xff, 8) }
        val cap = dataCapacity(ver) * 8
        put(0, minOf(4, cap - bits.size))
        put(0, (8 - bits.size % 8) % 8)
        var pad = 0xec
        while (bits.size < cap) {
            put(pad, 8)
            pad = pad xor 0xec xor 0x11
        }
        return (bits.indices step 8).map { i -> (0 until 8).fold(0) { v, j -> (v shl 1) or bits[i + j] } }
    }

    private fun interleave(data: List<Int>, ver: Int): List<Int> {
        val nb = BLOCKS_M[ver]
        val eccLen = ECC_PER_BLOCK_M[ver]
        val raw = rawModules(ver) / 8
        val nShort = nb - raw % nb
        val shortLen = raw / nb
        val div = rsDivisor(eccLen)
        val blocks = ArrayList<List<Int>>()
        var k = 0
        for (i in 0 until nb) {
            val len = shortLen - eccLen + if (i < nShort) 0 else 1
            val dat = data.subList(k, k + len).toMutableList()
            k += len
            val ecc = rsRemainder(dat, div)
            if (i < nShort) dat += 0
            blocks += dat + ecc
        }
        val out = ArrayList<Int>()
        for (i in blocks[0].indices) {
            blocks.forEachIndexed { j, blk -> if (i != shortLen - eccLen || j >= nShort) out += blk[i] }
        }
        return out
    }

    private fun alignPositions(ver: Int): List<Int> {
        if (ver == 1) return emptyList()
        val n = ver / 7 + 2
        val step = ((ver * 4 + 4 + (n * 2 - 2) - 1) / (n * 2 - 2)) * 2
        val res = mutableListOf(6)
        var pos = ver * 4 + 10
        while (res.size < n) {
            res.add(1, pos)
            pos -= step
        }
        return res
    }

    private val MASKS: List<(Int, Int) -> Boolean> = listOf(
        { x, y -> (x + y) % 2 == 0 },
        { _, y -> y % 2 == 0 },
        { x, _ -> x % 3 == 0 },
        { x, y -> (x + y) % 3 == 0 },
        { x, y -> (x / 3 + y / 2) % 2 == 0 },
        { x, y -> (x * y) % 2 + (x * y) % 3 == 0 },
        { x, y -> ((x * y) % 2 + (x * y) % 3) % 2 == 0 },
        { x, y -> ((x + y) % 2 + (x * y) % 3) % 2 == 0 },
    )

    /** Pénalité simplifiée (suites, blocs 2×2, équilibre) : sert seulement à départager les masques. */
    private fun penalty(m: Array<BooleanArray>): Int {
        val n = m.size
        var p = 0
        fun runs(get: (Int, Int) -> Boolean) {
            for (a in 0 until n) {
                var len = 1
                for (b in 1 until n) {
                    if (get(a, b) == get(a, b - 1)) {
                        len++
                        if (len == 5) p += 3 else if (len > 5) p++
                    } else len = 1
                }
            }
        }
        runs { a, b -> m[a][b] }
        runs { a, b -> m[b][a] }
        var dark = 0
        for (y in 0 until n) for (x in 0 until n) {
            if (m[y][x]) dark++
            if (x + 1 < n && y + 1 < n && sameSquare(m, x, y)) p += 3
        }
        p += abs(dark * 20 - n * n * 10) / (n * n) * 10
        return p
    }

    /** Carré 2×2 de même couleur dont le coin haut gauche est (x, y). */
    private fun sameSquare(m: Array<BooleanArray>, x: Int, y: Int): Boolean {
        val c = m[y][x]
        return m[y][x + 1] == c && m[y + 1][x] == c && m[y + 1][x + 1] == c
    }

    /** Matrice du QR code de [text] (UTF-8), `true` = module sombre. Lève une erreur au-delà de 213 octets. */
    fun matrix(text: String): Array<BooleanArray> {
        val bytes = text.encodeToByteArray()
        var ver = 1
        while (ver <= 10 && dataCapacity(ver) < bytes.size + if (ver >= 10) 3 else 2) ver++
        require(ver <= 10) { "Texte trop long pour le QR code" }
        val size = ver * 4 + 17
        val mod = Array(size) { BooleanArray(size) }
        val fn = Array(size) { BooleanArray(size) }
        fun setFn(x: Int, y: Int, v: Boolean) {
            mod[y][x] = v
            fn[y][x] = true
        }
        for (i in 0 until size) {
            setFn(6, i, i % 2 == 0)
            setFn(i, 6, i % 2 == 0)
        }
        fun finder(cx: Int, cy: Int) {
            for (dy in -4..4) for (dx in -4..4) {
                val d = maxOf(abs(dx), abs(dy))
                val x = cx + dx
                val y = cy + dy
                if (x in 0 until size && y in 0 until size) setFn(x, y, d != 2 && d != 4)
            }
        }
        finder(3, 3)
        finder(size - 4, 3)
        finder(3, size - 4)
        val ap = alignPositions(ver)
        ap.forEachIndexed { i, ax ->
            ap.forEachIndexed { j, ay ->
                val corner = (i == 0 && j == 0) || (i == 0 && j == ap.size - 1) || (i == ap.size - 1 && j == 0)
                if (!corner) for (dy in -2..2) for (dx in -2..2) setFn(ax + dx, ay + dy, maxOf(abs(dx), abs(dy)) != 1)
            }
        }
        fun drawFormat(mask: Int, put: (Int, Int, Boolean) -> Unit) {
            val bits = formatBits(mask)
            fun bit(i: Int) = ((bits ushr i) and 1) != 0
            for (i in 0..5) put(8, i, bit(i))
            put(8, 7, bit(6))
            put(8, 8, bit(7))
            put(7, 8, bit(8))
            for (i in 9 until 15) put(14 - i, 8, bit(i))
            for (i in 0 until 8) put(size - 1 - i, 8, bit(i))
            for (i in 8 until 15) put(8, size - 15 + i, bit(i))
            put(8, size - 8, true)
        }
        drawFormat(0, ::setFn)
        if (ver >= 7) {
            var rem = ver
            repeat(12) { rem = (rem shl 1) xor ((rem ushr 11) * 0x1f25) }
            val bits = (ver shl 12) or rem
            for (i in 0 until 18) {
                val b = ((bits ushr i) and 1) != 0
                val a = size - 11 + i % 3
                val c = i / 3
                setFn(a, c, b)
                setFn(c, a, b)
            }
        }
        val data = interleave(codewords(bytes, ver), ver)
        var k = 0
        var right = size - 1
        while (right >= 1) {
            if (right == 6) right = 5
            for (vert in 0 until size) for (j in 0 until 2) {
                val x = right - j
                val upward = ((right + 1) and 2) == 0
                val y = if (upward) size - 1 - vert else vert
                if (!fn[y][x] && k < data.size * 8) {
                    mod[y][x] = ((data[k ushr 3] ushr (7 - (k and 7))) and 1) != 0
                    k++
                }
            }
            right -= 2
        }
        fun masked(mask: Int): Array<BooleanArray> {
            val copy = Array(size) { mod[it].copyOf() }
            for (y in 0 until size) for (x in 0 until size) if (!fn[y][x] && MASKS[mask](x, y)) copy[y][x] = !copy[y][x]
            return copy
        }
        var best = 0
        var bestScore = Int.MAX_VALUE
        for (m in 0 until 8) {
            val sc = penalty(masked(m))
            if (sc < bestScore) {
                bestScore = sc
                best = m
            }
        }
        val out = masked(best)
        drawFormat(best) { x, y, v -> out[y][x] = v }
        return out
    }
}

/** QR code dessiné au canevas : modules sombres sur fond blanc, marge de 4 modules (comme `qrSvg`). */
@Composable
fun QrImage(text: String, label: String, modifier: Modifier = Modifier, dark: Color = Color(0xFF0C0B11)) {
    val m = remember(text) { QrCode.matrix(text) }
    Canvas(modifier.semantics { contentDescription = label }) {
        val n = m.size + 8
        val cell = size.minDimension / n
        drawRect(Color.White)
        for (y in m.indices) for (x in m.indices) {
            if (m[y][x]) drawRect(dark, Offset((x + 4) * cell, (y + 4) * cell), Size(cell + 0.5f, cell + 0.5f))
        }
    }
}
