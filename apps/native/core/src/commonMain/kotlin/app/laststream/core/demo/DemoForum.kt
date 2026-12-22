package app.laststream.core.demo

import app.laststream.core.model.FORUM_REACTIONS
import app.laststream.core.model.FeedbackReport
import app.laststream.core.model.ForumAuthor
import app.laststream.core.model.ForumCategory
import app.laststream.core.model.ForumHome
import app.laststream.core.model.ForumPost
import app.laststream.core.model.ForumReaction
import app.laststream.core.model.ForumRole
import app.laststream.core.model.ForumStats
import app.laststream.core.model.ForumTopic
import app.laststream.core.model.ForumTopicDetail
import app.laststream.core.repo.ForumRepository

private const val HOUR_MS = 3_600_000L
private const val MIN_MS = 60_000L
private const val MIN_TITLE_LEN = 3
private const val MAX_TITLE_LEN = 120

/** Forum communautaire de démonstration (en mémoire, aucun réseau) pour parcourir et tester le forum hors ligne. */
class DemoForum(private val clock: () -> Long) : ForumRepository {
    private val start = clock()
    private val me = ForumAuthor("p1", "Démo", "D3M0", "#7C5CFF", role = ForumRole.Member)
    private val camille = ForumAuthor("f1", "Camille", "7KQ2", "#7C5CFF", avatar = "🦊", role = ForumRole.Mod)
    private val hugo = ForumAuthor("f2", "Hugo", "M4XP", "#19C3A6", avatar = "🎬", role = ForumRole.Member)
    private val team = ForumAuthor("staff", "Équipe", "TEAM", "#FF5A36", role = ForumRole.Owner)

    private val baseCategories = listOf(
        ForumCategory("cinema", "Cinéma & Séries", "Coups de cœur, analyses et débats sans spoiler.", "🎬"),
        ForumCategory("entraide", "Entraide", "Questions, réglages lecteur, extensions et appareils.", "🛠️"),
        ForumCategory("idees", "Idées & Retours", "Suggestions de fonctionnalités pour Laststream.", "💡"),
        ForumCategory("watch-parties", "Watch parties", "Séances communautaires planifiées ensemble.", "🍿"),
    )

    private val topicsList = mutableListOf(
        ForumTopic(
            id = "t1", categoryId = "cinema", title = "Vos meilleures découvertes SF de l'année ?",
            author = camille, createdAt = start - 18 * HOUR_MS, lastPostAt = start - 25 * MIN_MS,
            lastPoster = hugo, replyCount = 2, pinned = true,
            excerpt = "Partagez vos coups de cœur en utilisant ||spoiler|| si besoin !",
        ),
        ForumTopic(
            id = "t2", categoryId = "entraide", title = "Astuces pour synchroniser les sous-titres en Watch Party",
            author = team, createdAt = start - 48 * HOUR_MS, lastPostAt = start - 3 * HOUR_MS,
            lastPoster = camille, replyCount = 1,
            excerpt = "Petit guide rapide pour garder la même piste sur tous les appareils.",
        ),
        ForumTopic(
            id = "t3", categoryId = "idees", title = "Mode soirée à thème automatique",
            author = hugo, createdAt = start - 72 * HOUR_MS, lastPostAt = start - 6 * HOUR_MS,
            lastPoster = hugo, replyCount = 0,
            excerpt = "Et si on pouvait tirer au sort une trilogie entière pour le week-end ?",
        ),
        ForumTopic(
            id = "t4", categoryId = "watch-parties", title = "Séance Blender Night ce vendredi à 21 h",
            author = camille, createdAt = start - 10 * HOUR_MS, lastPostAt = start - 2 * HOUR_MS,
            lastPoster = camille, replyCount = 0,
            excerpt = "Au programme : **Sintel** puis **Tears of Steel** en VOSTFR.",
        ),
    )

    private val postsByTopic = mutableMapOf(
        "t1" to mutableListOf(
            ForumPost(
                id = "p1", author = camille, createdAt = start - 18 * HOUR_MS,
                body = "Quels films de **science-fiction** vous ont marqués récemment ?\n> Pensez à masquer les fins avec ||le dragon est en fait son propre ami|| !\nVoir aussi [le catalogue](https://laststream.app).",
                reactions = listOf(ForumReaction("🎬", 4, mine = false), ForumReaction("❤️", 2, mine = true)),
            ),
            ForumPost(
                id = "p2", author = hugo, createdAt = start - 25 * MIN_MS,
                body = "Gros coup de cœur pour **Tears of Steel** et **Cosmos Laundromat**. La fin m'a scotché : ||tout recommence sur l'île||.",
                reactions = listOf(ForumReaction("🔥", 3, mine = false)),
            ),
        ),
        "t2" to mutableListOf(
            ForumPost(
                id = "p3", author = team, createdAt = start - 48 * HOUR_MS,
                body = "Chacun lit avec **sa propre source** : choisissez la même langue (VF ou VOSTFR) depuis le salon d'attente pour éviter tout décalage.",
                reactions = listOf(ForumReaction("🙏", 5, mine = false)),
            ),
            ForumPost(
                id = "p4", author = camille, createdAt = start - 3 * HOUR_MS,
                body = "> Choisissez la même langue\nTesté hier à 4, synchro parfaite à moins de 100 ms !",
            ),
        ),
        "t3" to mutableListOf(
            ForumPost(
                id = "p5", author = hugo, createdAt = start - 72 * HOUR_MS,
                body = "Ce serait génial d'enchaîner automatiquement deux films d'une même collection dans une **Watch Party**.",
                reactions = listOf(ForumReaction("👍", 6, mine = false)),
            ),
        ),
        "t4" to mutableListOf(
            ForumPost(
                id = "p6", author = camille, createdAt = start - 10 * HOUR_MS,
                body = "Rendez-vous vendredi à **21 h** ! Ouverture du salon 15 minutes avant.",
                reactions = listOf(ForumReaction("🎬", 3, mine = false)),
            ),
        ),
    )

    private var seq = 100

    override suspend fun home(): ForumHome {
        val cats = baseCategories.map { cat ->
            val inCat = topicsList.filter { it.categoryId == cat.id }
            val postCount = inCat.sumOf { postsByTopic[it.id].orEmpty().size }
            cat.copy(topicCount = inCat.size, postCount = postCount, lastPostAt = inCat.maxOfOrNull { it.lastPostAt })
        }
        val allPosts = postsByTopic.values.sumOf { it.size }
        val sortedRecent = topicsList.sortedWith(compareByDescending<ForumTopic> { it.pinned }.thenByDescending { it.lastPostAt })
        return ForumHome(
            categories = cats,
            recent = sortedRecent,
            stats = ForumStats(topics = topicsList.size, posts = allPosts, members = 18, postsToday = 4),
            canWrite = true,
        )
    }

    override suspend fun topics(categoryId: String): List<ForumTopic> =
        topicsList.filter { it.categoryId == categoryId }
            .sortedWith(compareByDescending<ForumTopic> { it.pinned }.thenByDescending { it.lastPostAt })

    override suspend fun search(query: String): List<ForumTopic> {
        val q = query.trim().lowercase()
        if (q.length < 2) return emptyList()
        return topicsList.filter { t ->
            q in t.title.lowercase() || q in t.excerpt.lowercase() ||
                postsByTopic[t.id].orEmpty().any { q in it.body.lowercase() }
        }.sortedByDescending { it.lastPostAt }
    }

    override suspend fun topic(id: String): ForumTopicDetail {
        val t = topicsList.firstOrNull { it.id == id } ?: throw NoSuchElementException("topic_not_found")
        return ForumTopicDetail(t, postsByTopic[id].orEmpty().toList(), more = false)
    }

    override suspend fun feedback(report: FeedbackReport): Result<ForumTopic> =
        createTopic("idees", report.message.take(MAX_TITLE_LEN), report.message)

    override suspend fun createTopic(categoryId: String, title: String, body: String): Result<ForumTopic> {
        val cleanTitle = title.trim()
        val cleanBody = body.trim()
        if (cleanTitle.length !in MIN_TITLE_LEN..MAX_TITLE_LEN || cleanBody.isEmpty()) {
            return Result.failure(IllegalArgumentException("invalid_topic"))
        }
        if (baseCategories.none { it.id == categoryId }) {
            return Result.failure(NoSuchElementException("category_not_found"))
        }
        val now = clock()
        val id = "t${++seq}"
        val post = ForumPost("p${++seq}", me, cleanBody, now, canEdit = true)
        val created = ForumTopic(
            id = id, categoryId = categoryId, title = cleanTitle, author = me,
            createdAt = now, lastPostAt = now, lastPoster = me, replyCount = 0,
            excerpt = cleanBody.take(120),
        )
        topicsList.add(0, created)
        postsByTopic[id] = mutableListOf(post)
        return Result.success(created)
    }

    override suspend fun reply(topicId: String, body: String): Result<ForumPost> {
        val cleanBody = body.trim()
        if (cleanBody.isEmpty()) return Result.failure(IllegalArgumentException("empty_reply"))
        val idx = topicsList.indexOfFirst { it.id == topicId }
        if (idx < 0) return Result.failure(NoSuchElementException("topic_not_found"))
        val current = topicsList[idx]
        if (current.locked) return Result.failure(IllegalStateException("topic_locked"))
        val now = clock()
        val post = ForumPost("p${++seq}", me, cleanBody, now, canEdit = true)
        postsByTopic.getOrPut(topicId) { mutableListOf() }.add(post)
        topicsList[idx] = current.copy(replyCount = current.replyCount + 1, lastPostAt = now, lastPoster = me)
        return Result.success(post)
    }

    override suspend fun react(postId: String, emoji: String, on: Boolean): Result<List<ForumReaction>> {
        if (emoji !in FORUM_REACTIONS) return Result.failure(IllegalArgumentException("invalid_emoji"))
        for (list in postsByTopic.values) {
            val i = list.indexOfFirst { it.id == postId }
            if (i < 0) continue
            val post = list[i]
            val updated = toggleReaction(post.reactions, emoji, on)
            list[i] = post.copy(reactions = updated)
            return Result.success(updated)
        }
        return Result.failure(NoSuchElementException("post_not_found"))
    }
}

private fun toggleReaction(current: List<ForumReaction>, emoji: String, on: Boolean): List<ForumReaction> {
    val existing = current.firstOrNull { it.emoji == emoji }
    if (existing == null) return if (on) current + ForumReaction(emoji, 1, mine = true) else current
    if (existing.mine == on) return current
    val nextCount = existing.count + if (on) 1 else -1
    return if (nextCount <= 0) current.filterNot { it.emoji == emoji }
    else current.map { if (it.emoji == emoji) it.copy(count = nextCount, mine = on) else it }
}
