package app.laststream.core.model

import kotlinx.serialization.Serializable

/** Côté choisi dans le duel. */
enum class DuelSide { Left, Right }

/** Un duel : deux titres, un tour sur [rounds] ; le gagnant reste et affronte un nouveau challenger (data/pick.ts). */
@Serializable
data class DuelState(
    val pool: List<PickTitle>,
    val left: PickTitle,
    val right: PickTitle,
    val round: Int,
    val rounds: Int,
    val winners: List<PickTitle> = emptyList(),
    val losers: List<PickTitle> = emptyList(),
)

/** Fin du duel : le titre retenu, trois autres « dans la même veine », et les genres qui ont guidé le choix. */
data class DuelResult(val winner: PickTitle, val also: List<PickTitle>, val genres: List<Int>)

object Duel {
    /**
     * Score d'affinité : +2 par genre partagé avec un titre préféré, -1,5 par genre partagé avec un titre écarté, petit
     * bonus de note. Le challenger suivant est le meilleur score : le duel resserre vers ce qui plaît.
     */
    fun affinity(cand: PickTitle, winners: List<PickTitle>, losers: List<PickTitle>): Double {
        var s = 0.0
        for (w in winners) for (g in cand.genreIds) if (g in w.genreIds) s += 2
        for (l in losers) for (g in cand.genreIds) if (g in l.genreIds) s -= 1.5
        return s + (cand.title.rating ?: 0.0) / 10
    }

    /** Premier tour : deux titres populaires de genres différents ; null s'il y a moins de deux titres. */
    fun start(pool: List<PickTitle>, rounds: Int = 5): DuelState? {
        if (pool.size < 2) return null
        val left = pool[0]
        val right = pool.drop(1).firstOrNull { c -> c.genreIds.none { it in left.genreIds } } ?: pool[1]
        return DuelState(pool, left, right, 1, minOf(rounds, pool.size - 1))
    }

    /** Choix d'un côté : le gagnant reste à sa place, le challenger prend celle du perdant. null : duel fini. */
    fun choose(s: DuelState, side: DuelSide): DuelState? {
        val (winner, loser) = if (side == DuelSide.Left) s.left to s.right else s.right to s.left
        val winners = s.winners + winner
        val losers = s.losers + loser
        if (s.round >= s.rounds) return null
        val taken = (winners + losers).map { it.key }.toSet()
        val best = s.pool.filter { it.key !in taken }.maxByOrNull { affinity(it, winners, losers) } ?: return null
        return s.copy(
            winners = winners, losers = losers, round = s.round + 1,
            left = if (side == DuelSide.Left) winner else best,
            right = if (side == DuelSide.Left) best else winner,
        )
    }

    fun result(s: DuelState, side: DuelSide): DuelResult {
        val (winner, loser) = if (side == DuelSide.Left) s.left to s.right else s.right to s.left
        val winners = s.winners + winner
        val losers = s.losers + loser
        val taken = (winners + losers).map { it.key }.toSet()
        val also = s.pool.filter { it.key !in taken }.sortedByDescending { affinity(it, winners, losers) }.take(3)
        val count = LinkedHashMap<Int, Int>()
        for (w in winners) for (g in w.genreIds) count[g] = (count[g] ?: 0) + 1
        val genres = count.entries.sortedByDescending { it.value }.take(2).map { it.key }
        return DuelResult(winner, also, genres)
    }
}

/** Swipe « Garder ou passer », seul : la pile, la position, et ce qui a été gardé (ui/pickSwipe.ts). */
@Serializable
data class SwipeState(val deck: List<PickTitle>, val at: Int = 0, val kept: List<PickTitle> = emptyList()) {
    val current: PickTitle? get() = deck.getOrNull(at)
    val done: Boolean get() = at >= deck.size

    fun keep(): SwipeState = current?.let { copy(at = at + 1, kept = kept + it) } ?: this
    fun pass(): SwipeState = if (done) this else copy(at = at + 1)
}
