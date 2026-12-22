package app.laststream.core.data

import app.laststream.core.model.faces.CastFace
import app.laststream.core.model.faces.Candidate
import app.laststream.core.model.faces.CharHead
import app.laststream.core.model.faces.CharImage
import app.laststream.core.model.faces.CharModel
import app.laststream.core.model.faces.CharRef
import app.laststream.core.model.faces.CharScore
import app.laststream.core.model.faces.FaceBox
import app.laststream.core.model.faces.FaceGeometry
import app.laststream.core.model.faces.FaceMatch
import app.laststream.core.model.faces.Pixels
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.yield
import kotlin.concurrent.Volatile
import kotlin.coroutines.coroutineContext

/** Têtes de l'image comparées aux personnages, et personnages rangés par ressemblance à l'image entière (sans tête). */
data class CharResult(val matches: List<FaceMatch>, val ranking: List<CastFace>)

/**
 * Personnages dessinés ou numériques à la pause (web : faces/characters.ts, LAST-1719) : chaque tête de l'image est
 * comparée à des images du personnage lui-même (wiki, AniList, images TMDB du titre). Les images de référence ne sont ni
 * affichées ni gardées : seules leurs empreintes restent en mémoire, le temps de la lecture ([forget]).
 *
 * [nets] ouvre les réseaux (téléchargés au premier usage) ; [image] télécharge et décode une image de référence ; [now]
 * donne l'heure (budget de la pause). Les appels se suivent (la file de [RealFaceRepository]).
 */
class CharRecognizer(
    private val nets: suspend () -> CharNets,
    private val image: suspend (String) -> Pixels?,
    private val now: () -> Long,
) {
    private class Memory {
        /** Écrit aussi depuis l'interface ([learn]) : carte immuable remplacée d'un coup. */
        @Volatile var prints: Map<String, List<FloatArray>> = emptyMap()
        val done = HashSet<String>()

        fun add(key: String, more: List<FloatArray>) {
            prints = prints + (key to (prints[key].orEmpty() + more))
        }
    }

    @Volatile private var memory = Memory()

    /** Empreintes d'une image de référence : image entière et tête principale ; image du titre : seulement si une seule tête. */
    private fun imagePrints(n: CharNets, img: Pixels, named: Boolean): List<FloatArray> {
        val heads = headsIn(n, img)
        if (!named) return if (heads.size == 1) listOf(embed(n, img, CharModel.headSquare(heads[0].box, img.width, img.height))) else emptyList()
        return listOfNotNull(embed(n, img, null), heads.firstOrNull()?.let { embed(n, img, CharModel.headSquare(it.box, img.width, img.height)) })
    }

    private fun embed(n: CharNets, src: Pixels, zone: FaceBox?): FloatArray {
        val out = n.embed(CharModel.rgbPlanes(CharModel.embedInput(src, zone), true))
        val tokens = out.dims.getOrNull(1) ?: (out.values.size / CharModel.HIDDEN)
        return CharModel.pooled(out.values, tokens)
    }

    private fun headsIn(n: CharNets, src: Pixels): List<CharHead> {
        val (sq, scale) = CharModel.square(src)
        val out = n.heads(CharModel.rgbPlanes(sq, false))
        val count = out.dims.getOrNull(2) ?: (out.values.size / 5)
        return CharModel.parseHeads(out.values, count, scale)
    }

    /** Images [images] d'un personnage pas encore traitées ; [inTime] faux : on s'arrête. */
    private suspend fun warmOne(ref: CharRef, images: List<CharImage>, mem: Memory, inTime: () -> Boolean) {
        val n = nets()
        for (img in images) {
            val id = ref.key + " " + img.url
            if (id in mem.done) continue
            coroutineContext.ensureActive()
            if (!inTime() || mem !== memory) return
            val got = image(img.url)?.let { runCatching { imagePrints(n, it, img.named) }.getOrDefault(emptyList()) }.orEmpty()
            mem.done += id
            if (got.isNotEmpty()) mem.add(ref.key, got)
            yield()
        }
    }

    private fun isWarm(ref: CharRef, mem: Memory) = ref.images.take(MAX_IMAGES).all { (ref.key + " " + it.url) in mem.done }

    /** Personnages préparés : au moins une empreinte (un film en prises de vues réelles ne compare que ceux-là). */
    fun ready(refs: List<CharRef>): Boolean = refs.any { memory.prints[it.key].orEmpty().isNotEmpty() }

    /** Pendant la lecture : empreintes des images de chaque personnage, une image à la fois ([pause] entre deux). */
    suspend fun warm(refs: List<CharRef>, pause: suspend () -> Unit) {
        val mem = memory
        for (ref in refs) {
            for (img in ref.images.take(MAX_IMAGES)) {
                warmOne(ref, listOf(img), mem) { true }
                pause()
            }
        }
    }

    /**
     * Têtes de [frame] comparées aux personnages : nom donné seulement si le personnage devance nettement le 2e, sinon
     * « non identifié » avec ceux qui lui ressemblent le plus. [skip] : visages humains déjà analysés. [warmCold] :
     * personnages pas encore préparés calculés maintenant (dessin animé), dans la limite de [COLD_BUDGET_MS].
     */
    suspend fun identify(frame: Pixels, refs: List<CharRef>, skip: List<FaceBox>, warmCold: Boolean, progress: (Int, Int) -> Unit = { _, _ -> }): CharResult {
        val mem = memory
        val n = nets()
        if (warmCold) warmCold(refs, mem, progress)
        val known = refs.associate { it.key to mem.prints[it.key].orEmpty() }.filterValues { it.isNotEmpty() }
        val byKey = refs.associate { it.key to it.person }
        if (known.isEmpty()) return CharResult(emptyList(), emptyList())
        val heads = headsIn(n, frame).filter { h -> skip.none { FaceGeometry.overlapRatio(h.box, it) > FACE_OVERLAP } }.take(MAX_PAUSE_HEADS)
        val matches = heads.map { h ->
            coroutineContext.ensureActive()
            val v = embed(n, frame, CharModel.headSquare(h.box, frame.width, frame.height))
            matchOf(h, v, CharModel.rank(v, known), byKey)
        }
        val ranking = if (heads.isEmpty()) CharModel.rank(embed(n, frame, null), known).mapNotNull { byKey[it.key] } else emptyList()
        return CharResult(matches.sortedBy { it.box.x }, ranking)
    }

    private suspend fun warmCold(refs: List<CharRef>, mem: Memory, progress: (Int, Int) -> Unit) {
        val cold = refs.filter { !isWarm(it, mem) }
        val until = now() + COLD_BUDGET_MS
        val inTime = { now() < until }
        // D'abord une image par personnage (tout le monde a sa chance), puis les autres, tant que le temps le permet.
        for (pass in listOf(1, MAX_IMAGES)) {
            for ((i, ref) in cold.withIndex()) {
                if (!inTime()) return
                progress(i, cold.size)
                warmOne(ref, ref.images.take(pass), mem, inTime)
            }
        }
    }

    private fun matchOf(h: CharHead, v: FloatArray, ranked: List<CharScore>, byKey: Map<String, CastFace>): FaceMatch {
        val pick = CharModel.verdict(ranked)
        val candidates = ranked.take(MAX_CANDIDATES).mapNotNull { c -> byKey[c.key]?.let { Candidate(it, 1f - c.score, CharModel.likeness(c.score)) } }
        return FaceMatch(
            box = h.box,
            person = pick.key?.let { byKey[it] },
            likely = pick.likely,
            distance = ranked.firstOrNull()?.let { 1f - it.score } ?: 1f,
            candidates = candidates,
            prints = listOf(v),
        )
    }

    /** Choix fait à la main : la tête de l'image devient une référence du personnage pour le reste de la lecture. */
    fun learn(key: String, prints: List<FloatArray>) {
        if (prints.isEmpty()) return
        memory.add(key, prints)
    }

    /** Fermeture du lecteur : empreintes oubliées. */
    fun forget() {
        memory = Memory()
    }

    companion object {
        /** Têtes comparées au plus sur une image en pause (les plus sûres). */
        const val MAX_PAUSE_HEADS = 4
        /** Images par personnage au plus. */
        const val MAX_IMAGES = 8
        /** Au plus ce temps à préparer les personnages manquants à la pause (réponse en moins de 10 s). */
        const val COLD_BUDGET_MS = 6_000L
        /** Tête qui recouvre un visage humain déjà analysé : laissée à la reconnaissance des visages. */
        const val FACE_OVERLAP = 0.3f
        const val MAX_CANDIDATES = 4
    }
}
