package app.laststream.ui.screens.player

import app.laststream.core.model.FriendNote

/** Groupe de notes proches sur la barre : position moyenne (fraction 0..1) et notes. */
data class NoteCluster(val at: Float, val notes: List<FriendNote>)

/**
 * Réactions et notes horodatées sur la barre (player/notesTimeline.ts du web) : regroupement des marqueurs, notes franchies
 * par la lecture (bulle « Camille 😂 »), règles de saisie. Fonctions pures, testées par propriétés.
 */
object NotesLogic {
    /** Saut maximal (s) entre deux relevés pour compter un franchissement (au-delà : un saut, pas une lecture). */
    const val MAX_JUMP = 3.0
    /** Écart (fraction de la durée) sous lequel deux notes forment un même marqueur (1 % du web). */
    const val CLUSTER_GAP = 0.01f
    /** Rangée d'emojis rapides du popover « Réagir ici ». */
    val QUICK = listOf("😂", "🔥", "😱", "❤️", "🤯", "😭", "👏")
    /** Emojis derrière le « + ». */
    val MORE = listOf("👍", "😮", "😢", "🥹", "😍", "🙌", "💀", "🍿")
    const val MAX_TEXT = 140

    /** Notes sans doublon d'identifiant (la première gagne), triées par position. */
    fun unique(notes: List<FriendNote>): List<FriendNote> = notes.distinctBy { it.id }.sortedBy { it.positionSec }

    /** Ajoute ou remplace (même identifiant) des notes, triées par position. */
    fun upsert(list: List<FriendNote>, incoming: List<FriendNote>): List<FriendNote> =
        (list.associateBy { it.id } + incoming.associateBy { it.id }).values.sortedBy { it.positionSec }

    /** Marqueurs : notes groupées quand elles sont à moins de [gap] l'une de l'autre ; rien sans durée. */
    fun clusters(notes: List<FriendNote>, durationSec: Double, gap: Float = CLUSTER_GAP): List<NoteCluster> {
        if (durationSec <= 0 || !durationSec.isFinite()) return emptyList()
        val out = mutableListOf<MutableList<Pair<Float, FriendNote>>>()
        for (n in unique(notes)) {
            val f = (n.positionSec / durationSec).toFloat().coerceIn(0f, 1f)
            val cur = out.lastOrNull()
            if (cur != null && f - cur.last().first <= gap) cur += f to n else out += mutableListOf(f to n)
        }
        return out.map { g -> NoteCluster(g.map { it.first }.average().toFloat(), g.map { it.second }) }
    }

    /**
     * Notes franchies entre deux relevés : `prev < pos <= cur`, seulement en lecture normale (pas de recul, pas de saut
     * de plus de [MAX_JUMP] s), sans celles déjà montrées ([fired]) ni les siennes ([mePid]).
     */
    fun crossing(prev: Double, cur: Double, notes: List<FriendNote>, fired: Set<String>, mePid: String? = null): List<FriendNote> {
        if (!prev.isFinite() || !cur.isFinite()) return emptyList()
        val step = cur - prev
        if (step <= 0 || step > MAX_JUMP) return emptyList()
        return unique(notes).filter { it.positionSec > prev && it.positionSec <= cur && it.id !in fired && (mePid == null || it.authorPid != mePid) }
    }

    /** Longueur d'une note en points de code (un emoji compte pour un). */
    fun length(text: String): Int {
        var n = 0
        var i = 0
        while (i < text.length) { i += if (text[i].isHighSurrogate() && i + 1 < text.length) 2 else 1; n++ }
        return n
    }

    /** Texte saisi publiable : non vide, 140 caractères au plus. */
    fun canPost(text: String): Boolean = text.isNotBlank() && length(text.trim()) <= MAX_TEXT

    /** « Camille, Léo et 2 autres » : auteurs distincts d'un marqueur. */
    fun authors(notes: List<FriendNote>, more: (Int) -> String): String {
        val names = notes.map { it.authorName }.distinct()
        val shown = names.take(2).joinToString(", ")
        return if (names.size > 2) shown + " " + more(names.size - 2) else shown
    }
}
