package app.laststream.core.demo

import app.laststream.core.model.faces.Candidate
import app.laststream.core.model.faces.CastFace
import app.laststream.core.model.faces.FaceAnalysis
import app.laststream.core.model.faces.FaceBox
import app.laststream.core.model.faces.FaceDetection
import app.laststream.core.model.faces.FaceEvent
import app.laststream.core.model.faces.FaceMatch
import app.laststream.core.model.faces.FacePoint
import app.laststream.core.model.faces.FaceTitle
import app.laststream.core.model.faces.FaceVectors
import app.laststream.core.repo.FaceRepository

/**
 * « Qui est à l'écran ? » de la démo : deux visages factices sur une image 1280 × 720, le premier nommé avec certitude
 * (premier rôle du casting), le second seulement probable (deuxième rôle, score affiché), sans aucun modèle.
 */
class DemoFaceRepository : FaceRepository {
    override val supported = true
    override val downloadBytes = 0L
    private val learned = HashMap<String, Int>()

    override suspend fun installed() = true

    override suspend fun identify(jpeg: ByteArray, title: FaceTitle, onEvent: (FaceEvent) -> Unit): FaceAnalysis {
        if (title.animated) return animated(title, onEvent)
        val boxes = listOf(FaceBox(380f, 170f, 150f, 190f), FaceBox(800f, 210f, 130f, 165f))
        onEvent(FaceEvent.Spotted(boxes.map { FaceDetection(it, 0.95f, landmarksOf(it)) }, W, H))
        val cast = title.cast.ifEmpty { listOf(CastFace("demo-1", "Interprète principal", "Premier rôle"), CastFace("demo-2", "Second rôle", "Rôle secondaire")) }
        cast.forEachIndexed { i, p -> onEvent(FaceEvent.Comparing(i + 1, cast.size, p)) }
        val matches = boxes.mapIndexed { i, box ->
            val person = cast.getOrNull(i)
            val d = if (i == 0) SURE else LIKELY
            val candidates = cast.drop(i).take(3).mapIndexed { k, p -> Candidate(p, d + k * 0.12f, FaceVectors.likeness(d + k * 0.12f)) }
            FaceMatch(box, person, likely = i > 0 && person != null, distance = d, candidates = candidates, landmarks = landmarksOf(box))
        }
        return FaceAnalysis(W, H, boxes.size, matches)
    }

    /** Dessin animé : une tête nommée (le personnage du premier rôle et sa voix), sans aucun modèle. */
    private fun animated(title: FaceTitle, onEvent: (FaceEvent) -> Unit): FaceAnalysis {
        onEvent(FaceEvent.Characters)
        val voice = title.cast.firstOrNull() ?: CastFace("demo-1", "Interprète principal", "Personnage principal")
        val key = voice.id + ":" + voice.role
        val person = CastFace(voice.id, voice.role.ifEmpty { voice.name }, "Voix : " + voice.name, voice.photo, charKey = key)
        val box = FaceBox(520f, 160f, 220f, 220f)
        val match = FaceMatch(box, person, likely = false, distance = 0.1f, candidates = listOf(Candidate(person, 0.1f, CHAR_LIKENESS)))
        return FaceAnalysis(W, H, 1, listOf(match), characters = true)
    }

    override fun learn(personId: String, prints: List<FloatArray>) {
        learned[personId] = (learned[personId] ?: 0) + prints.size
    }

    override fun forget() = learned.clear()

    /** Empreintes retenues pour un acteur (vérifié par les tests de contrat). */
    fun learnedCount(personId: String): Int = learned[personId] ?: 0

    private companion object {
        const val W = 1280
        const val H = 720
        const val SURE = 0.42f
        const val LIKELY = 0.56f
        const val CHAR_LIKENESS = 88

        fun landmarksOf(b: FaceBox) = listOf(
            FacePoint(b.x + b.width * 0.34f, b.y + b.height * 0.42f), FacePoint(b.x + b.width * 0.66f, b.y + b.height * 0.42f),
            FacePoint(b.x + b.width * 0.5f, b.y + b.height * 0.58f), FacePoint(b.x + b.width * 0.38f, b.y + b.height * 0.74f),
            FacePoint(b.x + b.width * 0.62f, b.y + b.height * 0.74f),
        )
    }
}
