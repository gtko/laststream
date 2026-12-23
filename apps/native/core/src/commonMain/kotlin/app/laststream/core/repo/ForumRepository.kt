package app.laststream.core.repo

import app.laststream.core.model.FeedbackReport
import app.laststream.core.model.ForumHome
import app.laststream.core.model.ForumPost
import app.laststream.core.model.ForumReaction
import app.laststream.core.model.ForumTopic
import app.laststream.core.model.ForumTopicDetail

/**
 * Port du forum communautaire (`/user/forum/…`, réf. `apps/web/src/data/forumApi.ts`).
 * Implémentations : [app.laststream.core.data.RealForumRepository] et [app.laststream.core.demo.DemoForum].
 */
interface ForumRepository {
    suspend fun home(): ForumHome
    suspend fun topics(categoryId: String): List<ForumTopic>
    suspend fun search(query: String): List<ForumTopic>
    suspend fun topic(id: String): ForumTopicDetail
    suspend fun createTopic(categoryId: String, title: String, body: String): Result<ForumTopic>
    suspend fun reply(topicId: String, body: String): Result<ForumPost>
    suspend fun react(postId: String, emoji: String, on: Boolean): Result<List<ForumReaction>>

    /** Retour envoyé depuis l'app : ouvre un sujet, ou rejoint celui du même signalement. */
    suspend fun feedback(report: FeedbackReport): Result<ForumTopic>
}

/** Implémentation vide par défaut (pour les graphes de test sans forum). */
object EmptyForumRepository : ForumRepository {
    override suspend fun home(): ForumHome = ForumHome(emptyList(), emptyList(), canWrite = false)
    override suspend fun topics(categoryId: String): List<ForumTopic> = emptyList()
    override suspend fun search(query: String): List<ForumTopic> = emptyList()
    override suspend fun topic(id: String): ForumTopicDetail = throw NoSuchElementException("topic_not_found")
    override suspend fun createTopic(categoryId: String, title: String, body: String): Result<ForumTopic> =
        Result.failure(UnsupportedOperationException("forum"))
    override suspend fun reply(topicId: String, body: String): Result<ForumPost> =
        Result.failure(UnsupportedOperationException("forum"))
    override suspend fun react(postId: String, emoji: String, on: Boolean): Result<List<ForumReaction>> =
        Result.failure(UnsupportedOperationException("forum"))
    override suspend fun feedback(report: FeedbackReport): Result<ForumTopic> =
        Result.failure(UnsupportedOperationException("forum"))
}
