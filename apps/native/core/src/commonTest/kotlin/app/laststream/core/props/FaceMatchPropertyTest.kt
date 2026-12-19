package app.laststream.core.props

import app.laststream.core.i18n.WhoStrings
import app.laststream.core.model.faces.CastFace
import app.laststream.core.model.faces.FaceAnalysis
import app.laststream.core.model.faces.FaceBox
import app.laststream.core.model.faces.FaceDetection
import app.laststream.core.model.faces.FaceFound
import app.laststream.core.model.faces.FaceMatching
import app.laststream.core.model.faces.FacePoint
import app.laststream.core.model.faces.FaceRef
import app.laststream.core.model.faces.FaceVectors
import app.laststream.core.model.faces.YuNet
import io.kotest.property.Arb
import io.kotest.property.arbitrary.float
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.map
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlin.math.ln
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Concept 9 — propriétés de l'appariement au casting (FaceMatching), du décodage de YuNet et des libellés WhoStrings. */
class FaceMatchPropertyTest {
    private val dim = 16
    private val vector = Arb.list(Arb.float(-1f, 1f, includeNaNs = false), dim..dim).map { FaceVectors.unit(it.toFloatArray()) }

    /** Axe [i] : des empreintes orthogonales, distance 0,942 entre deux acteurs différents. */
    private fun axis(i: Int) = FloatArray(dim) { if (it == i) 1f else 0f }

    /** Empreinte à la distance voulue de l'axe [i] (cosinus 1 − d / 0,942), sur l'axe [j]. */
    private fun near(i: Int, j: Int, d: Float): FloatArray {
        val c = 1f - d / FaceVectors.SFACE_SCALE
        return FloatArray(dim) { when (it) { i -> c; j -> kotlin.math.sqrt(1f - c * c); else -> 0f } }
    }

    private val cast = List(6) { CastFace("p$it", "Acteur $it", "Rôle $it") }
    private val refs = cast.mapIndexed { i, p -> FaceRef(p, listOf(axis(i))) }

    @Test
    fun unNomSurQuandLActeurEstProcheEtDevant() = runTest {
        checkAll(PROPS, Arb.int(0..5), Arb.float(0f, 0.5f, includeNaNs = false)) { who, d ->
            val face = FaceFound(FaceBox(10f, 10f, 50f, 50f), near(who, 15, d))
            val m = FaceMatching.matchFaces(listOf(face), refs).single()
            assertEquals(cast[who], m.person)
            assertTrue(!m.likely && m.likeness in 0..100)
            assertTrue(m.candidates.size <= FaceMatching.MAX_CANDIDATES && m.candidates.first().person == cast[who])
            assertTrue(!FaceMatching.unsure(listOf(m)))
        }
    }

    @Test
    fun appariementCoherent() = runTest {
        val face = Arb.list(vector, 0..6).map { prints ->
            prints.mapIndexed { i, p -> FaceFound(FaceBox(i * 100f, 0f, 60f, 60f), p, score = if (i % 3 == 2) 0.5f else 0.9f) }
        }
        checkAll(PROPS, face, Arb.list(vector, 0..6)) { faces, prints ->
            val r = prints.mapIndexed { i, p -> FaceRef(cast[i], listOf(p)) }
            val out = FaceMatching.matchFaces(faces, r)
            assertTrue(out.size <= faces.size)
            assertTrue(out.zipWithNext().all { (a, b) -> a.box.x <= b.box.x })
            val named = out.mapNotNull { it.person?.id }
            assertEquals(named.size, named.toSet().size, "un acteur ne nomme qu'un visage")
            out.forEach { m -> assertTrue(m.candidates.all { it.distance <= FaceMatching.CANDIDATE_DISTANCE }) }
            val refine = FaceMatching.peopleToRefine(out, 4)
            assertTrue(refine.size <= 4 && refine.toSet().size == refine.size)
            assertEquals(out.count { it.person != null }, FaceAnalysis(10, 10, faces.size, out).named)
        }
    }

    @Test
    fun deProfilNiProbableNiRessemblants() = runTest {
        checkAll(PROPS, Arb.int(0..5), Arb.float(0.56f, 0.75f, includeNaNs = false)) { who, d ->
            val face = FaceFound(FaceBox(0f, 0f, 40f, 40f), near(who, 15, d), profile = true)
            val m = FaceMatching.matchFaces(listOf(face), refs).single()
            assertTrue(m.candidates.isEmpty() && !m.likely)
        }
    }

    @Test
    fun imageDuTitreRetenueSeulementSiNette() = runTest {
        checkAll(PROPS, Arb.float(0f, 0.6f, includeNaNs = false), Arb.float(0f, 0.9f, includeNaNs = false)) { d1, d2 ->
            val anchors = listOf(axis(0))
            val faces = listOf(near(0, 1, d1), near(0, 2, d2))
            val got = FaceMatching.stillPrint(faces, anchors)
            val (best, other) = if (d1 <= d2) d1 to d2 else d2 to d1
            if (best > FaceMatching.STILL_DISTANCE + 0.01f || other - best < FaceMatching.STILL_MARGIN - 0.01f) assertNull(got)
            if (best < FaceMatching.STILL_DISTANCE - 0.01f && other - best > FaceMatching.STILL_MARGIN + 0.01f) assertTrue(got != null)
        }
        assertNull(FaceMatching.stillPrint(listOf(axis(0)), emptyList()))
        assertNull(FaceMatching.stillPrint(emptyList(), listOf(axis(0))))
    }

    /** Sorties d'un YuNet factice : une seule case allumée au pas 32. */
    private fun outputs(col: Int, row: Int, score: Float, logW: Float): Map<String, FloatArray> = buildMap {
        for (s in YuNet.STRIDES) {
            val n = (YuNet.INPUT / s) * (YuNet.INPUT / s)
            val cls = FloatArray(n)
            val obj = FloatArray(n)
            val bbox = FloatArray(4 * n)
            val kps = FloatArray(10 * n)
            if (s == 32) {
                val i = row * (YuNet.INPUT / s) + col
                cls[i] = score; obj[i] = score
                bbox[4 * i + 2] = logW; bbox[4 * i + 3] = logW
                for (k in 0 until 5) { kps[10 * i + 2 * k] = 0.1f * k; kps[10 * i + 2 * k + 1] = 0.05f * k }
            }
            YuNet.outputs(s).zip(listOf(cls, obj, bbox, kps)).forEach { (k, v) -> put(k, v) }
        }
    }

    @Test
    fun yunetDecodeLaCase() = runTest {
        checkAll(PROPS, Arb.int(0..19), Arb.int(0..19), Arb.float(0f, 1f, includeNaNs = false), Arb.float(0.25f, 2f, includeNaNs = false)) { col, row, score, scale ->
            val found = YuNet.decode(outputs(col, row, score, ln(2f)), scale, 0.5f)
            if (score < 0.5f) assertTrue(found.isEmpty())
            else {
                val d: FaceDetection = found.single()
                assertTrue(kotlin.math.abs(d.score - score) < 1e-4f)
                val cx = col * 32f / scale
                assertTrue(kotlin.math.abs(d.box.x + d.box.width / 2 - cx) < 0.01f * cx + 0.01f)
                assertTrue(kotlin.math.abs(d.box.width - 64f / scale) < 0.01f)
                assertEquals(5, d.landmarks.size)
                assertEquals(d.landmarks[0], FacePoint(col * 32f / scale, row * 32f / scale))
                val moved = d.shifted(3f, 4f)
                assertEquals(d.box.x + 3f, moved.box.x)
            }
        }
        assertTrue(YuNet.decode(emptyMap(), 1f, 0.1f).isEmpty())
    }

    @Test
    fun libellesDeLEtat() = runTest {
        checkAll(PROPS, Arb.int(0..30), Arb.int(0..30)) { named, unsure ->
            for (w in listOf(WhoStrings.forCode("fr"), WhoStrings.forCode("en-US"))) {
                val s = w.summary(named, unsure)
                assertTrue(s.isNotBlank() && "{" !in s)
                if (named > 0) assertTrue(named.toString() in s)
                if (unsure > 0) assertTrue(unsure.toString() in s)
                if (named == 0 && unsure == 0) assertEquals(w.noFace, s)
            }
        }
        assertTrue(WhoStrings.forCode(null).title.startsWith("Qui"))
        assertTrue(WhoStrings.current.title.isNotBlank())
    }
}
