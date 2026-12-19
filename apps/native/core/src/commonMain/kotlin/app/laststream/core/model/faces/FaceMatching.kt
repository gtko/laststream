package app.laststream.core.model.faces

/**
 * Rapprochement des visages d'une image avec le casting du titre (web : faces/match.ts, `matchFaces`, et identify.ts,
 * `peopleToRefine`). On ne cherche pas qui est une personne parmi tout le monde, seulement lequel des acteurs du casting
 * lui ressemble le plus. Un nom n'est donné que si l'acteur le plus proche est assez proche et nettement devant le suivant ;
 * sinon le visage reste « non identifié » avec les acteurs qui lui ressemblent le plus. Pur.
 */
object FaceMatching {
    /** Distance maximale pour nommer quelqu'un avec certitude. */
    const val MAX_DISTANCE = 0.55f
    /** Avance minimale de l'acteur le plus proche sur le suivant. */
    const val MIN_MARGIN = 0.1f
    /** Un peu plus loin, mais très nettement devant le suivant : on nomme aussi (photo ancienne, lumière différente). */
    const val LOOSE_DISTANCE = 0.6f
    const val LOOSE_MARGIN = 0.15f
    /** Au-delà, l'acteur ne ressemble pas assez pour être proposé. */
    const val CANDIDATE_DISTANCE = 0.78f
    /** Nom seulement probable (affiché avec son score) : assez ressemblant et nettement devant le suivant. */
    const val LIKELY_DISTANCE = 0.58f
    const val LIKELY_MARGIN = 0.048f
    const val MAX_CANDIDATES = 3
    /**
     * Confiance du détecteur sous laquelle un visage sans nom n'est pas montré (motif du décor pris pour un visage,
     * LAST-1732) ; un acteur reconnu reste affiché. Échelle de YuNet (ses vrais visages sont au-dessus de 0,8).
     */
    const val UNNAMED_MIN_SCORE = 0.75f
    /** Acteurs dont on va chercher d'autres photos, au plus, pour l'ensemble des visages incertains. */
    const val MAX_EXTRA_PEOPLE = 8
    /** Sur une image du titre, le visage retenu doit ressembler aux portraits de l'acteur au moins à ce point… */
    const val STILL_DISTANCE = 0.68f
    /** … et nettement plus que les autres visages de l'image. */
    const val STILL_MARGIN = 0.06f

    /** Distance d'un visage (toutes ses prises) à un acteur (toutes ses photos) : la plus petite. */
    fun distanceTo(face: List<FloatArray>, ref: FaceRef): Float {
        var best = Float.POSITIVE_INFINITY
        for (f in face) for (d in ref.prints) best = minOf(best, FaceVectors.distance(f, d))
        return best
    }

    /**
     * Nomme les visages : chaque visage reçoit l'acteur le plus proche s'il est sûr (ou probable), un acteur ne nomme qu'un
     * visage (le plus proche, un nom sûr passe avant un nom probable). Résultat trié de gauche à droite.
     */
    fun matchFaces(faces: List<FaceFound>, refs: List<FaceRef>): List<FaceMatch> {
        val usable = refs.filter { it.prints.isNotEmpty() }
        val weak = HashSet<Int>()
        val out = faces.mapIndexed { i, f ->
            if (f.score < UNNAMED_MIN_SCORE) weak += i
            matchOne(f, usable)
        }.toMutableList()
        dedupePeople(out)
        return out.filterIndexed { i, m -> m.person != null || i !in weak }.sortedBy { it.box.x }
    }

    private fun matchOne(f: FaceFound, usable: List<FaceRef>): FaceMatch {
        val prints = listOf(f.print) + f.alt
        val ranked = usable.map { it to distanceTo(prints, it) }.sortedBy { it.second }
        val first = ranked.getOrNull(0)
        val second = ranked.getOrNull(1)
        val sure = isSure(first?.second, second?.second)
        // De profil : seul un nom sûr passe (visage déjà vu de ce côté) ; ni nom probable ni ressemblants.
        val likely = !f.profile && !sure && isLikely(first?.second, second?.second)
        val candidates = if (f.profile) emptyList() else ranked.filter { it.second <= CANDIDATE_DISTANCE }.take(MAX_CANDIDATES)
            .map { Candidate(it.first.person, it.second, FaceVectors.likeness(it.second)) }
        return FaceMatch(
            box = f.box,
            person = if (sure || likely) first?.first?.person else null,
            likely = likely,
            distance = first?.second ?: Float.POSITIVE_INFINITY,
            candidates = candidates,
            prints = prints,
            profile = f.profile,
            landmarks = f.landmarks,
        )
    }

    /** Nom sûr : le plus proche assez proche et nettement devant le suivant (ou un peu plus loin, très nettement devant). */
    private fun isSure(best: Float?, next: Float?): Boolean {
        if (best == null) return false
        if (next == null) return best <= MAX_DISTANCE
        val gap = next - best
        return (best <= MAX_DISTANCE && gap >= MIN_MARGIN) || (best <= LOOSE_DISTANCE && gap >= LOOSE_MARGIN)
    }

    /** Nom seulement probable : assez ressemblant et devant le suivant (il faut un suivant pour en juger). */
    private fun isLikely(best: Float?, next: Float?): Boolean =
        best != null && next != null && best <= LIKELY_DISTANCE && next - best >= LIKELY_MARGIN

    /** Un même acteur sur deux visages : seul le plus proche le garde (un nom sûr passe avant un nom probable). */
    private fun dedupePeople(out: MutableList<FaceMatch>) {
        val byPerson = HashMap<String, Int>()
        for (i in out.indices) {
            val person = out[i].person ?: continue
            val prevIndex = byPerson[person.id]
            if (prevIndex == null) { byPerson[person.id] = i; continue }
            val prev = out[prevIndex]
            val cur = out[i]
            val prevFirst = if (prev.likely == cur.likely) prev.distance <= cur.distance else !prev.likely
            val loser = if (prevFirst) i else prevIndex
            if (!prevFirst) byPerson[person.id] = i
            out[loser] = out[loser].copy(person = null, likely = false)
        }
    }

    /** Acteurs proposés pour les visages incertains, du plus ressemblant au moins ressemblant, sans doublon. */
    fun peopleToRefine(matches: List<FaceMatch>, max: Int = MAX_EXTRA_PEOPLE): List<CastFace> {
        val out = mutableListOf<CastFace>()
        val seen = HashSet<String>()
        val unsure = matches.filter { it.person == null || it.likely }
        for (rank in 0 until MAX_CANDIDATES) {
            for (m in unsure) {
                val c = m.candidates.getOrNull(rank) ?: continue
                if (seen.add(c.person.id)) out += c.person
            }
        }
        return out.take(max)
    }

    /**
     * Sur une image du titre où l'acteur est identifié : le visage qui ressemble le plus à ses portraits ([anchors]), s'il
     * leur ressemble assez et nettement plus que les autres visages de l'image ; sinon aucun (on ne sait pas lequel c'est).
     */
    fun stillPrint(faces: List<FloatArray>, anchors: List<FloatArray>): FloatArray? {
        if (anchors.isEmpty()) return null
        val ranked = faces.map { f -> f to anchors.minOf { FaceVectors.distance(f, it) } }.sortedBy { it.second }
        val best = ranked.firstOrNull() ?: return null
        val next = ranked.getOrNull(1)
        return best.first.takeIf { best.second <= STILL_DISTANCE && (next == null || next.second - best.second >= STILL_MARGIN) }
    }

    /** Des visages restent sans nom sûr : la deuxième passe (reste du casting, autres photos) peut changer la réponse. */
    fun unsure(matches: List<FaceMatch>): Boolean = matches.any { it.person == null || it.likely }
}
