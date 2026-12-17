package app.laststream.core.model

import kotlinx.serialization.Serializable

/** Réactions disponibles sur les messages du forum (`FORUM_REACTIONS` de forumApi.ts). */
val FORUM_REACTIONS: List<String> = listOf("👍", "❤️", "😂", "😮", "🎬", "🙏", "🔥", "👀")

/** Rôle d'un membre sur le forum communautaire. */
@Serializable
enum class ForumRole { Owner, Mod, Member }

/** Auteur d'un sujet ou d'une réponse du forum. */
@Serializable
data class ForumAuthor(
    val pid: String,
    val name: String,
    val tag: String = "",
    val avatarColor: String = "#7C5CFF",
    val avatar: String? = null,
    val role: ForumRole = ForumRole.Member,
) {
    val fullHandle: String get() = if (tag.isNotBlank()) "$name#$tag" else name
}

/** Catégorie du forum (ex. Entraide, Cinéma & Séries, Idées, Watch parties). */
@Serializable
data class ForumCategory(
    val id: String,
    val name: String,
    val description: String,
    val icon: String,
    val staffOnly: Boolean = false,
    val paidOnly: Boolean = false,
    val topicCount: Int = 0,
    val postCount: Int = 0,
    val lastPostAt: Long? = null,
)

/** Compteur d'une réaction emoji sur un message du forum. */
@Serializable
data class ForumReaction(
    val emoji: String,
    val count: Int,
    val mine: Boolean = false,
)

/** Message (premier message ou réponse) dans un fil du forum. */
@Serializable
data class ForumPost(
    val id: String,
    val author: ForumAuthor,
    val body: String,
    val createdAt: Long,
    val editedAt: Long? = null,
    val hidden: Boolean = false,
    val reactions: List<ForumReaction> = emptyList(),
    val canEdit: Boolean = false,
)

/** Fil de discussion du forum. */
@Serializable
data class ForumTopic(
    val id: String,
    val categoryId: String,
    val title: String,
    val author: ForumAuthor,
    val createdAt: Long,
    val lastPostAt: Long,
    val lastPoster: ForumAuthor,
    val replyCount: Int = 0,
    val pinned: Boolean = false,
    val locked: Boolean = false,
    val excerpt: String = "",
)

/** Détail complet d'un sujet : métadonnées et liste des messages. */
@Serializable
data class ForumTopicDetail(
    val topic: ForumTopic,
    val posts: List<ForumPost>,
    val more: Boolean = false,
)

/** Compteurs globaux de la communauté. */
@Serializable
data class ForumStats(
    val topics: Int = 0,
    val posts: Int = 0,
    val members: Int = 0,
    val postsToday: Int = 0,
)

/** Accueil du forum : catégories, dernières discussions, statistiques et droit d'écriture. */
@Serializable
data class ForumHome(
    val categories: List<ForumCategory>,
    val recent: List<ForumTopic>,
    val stats: ForumStats = ForumStats(),
    val canWrite: Boolean = true,
)
