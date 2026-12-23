package app.laststream.core.data

import app.laststream.core.api.ApiClient
import app.laststream.core.model.FeedbackKind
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
import io.ktor.http.HttpMethod
import io.ktor.http.encodeURLParameter
import io.ktor.http.encodeURLPathPart
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** Adaptateur HTTP du forum communautaire (`/user/forum/…`, réf. `apps/web/src/data/forumApi.ts`). */
class RealForumRepository(private val api: ApiClient, private val profileState: ProfileState) : ForumRepository {
    private suspend fun <T> call(path: String, ser: KSerializer<T>, method: HttpMethod = HttpMethod.Get, body: kotlinx.serialization.json.JsonElement? = null): T {
        val pid = profileState.profile?.id
        val headers = if (pid != null) mapOf(SocialHttp.PROFILE_HEADER to pid) else emptyMap()
        return api.user("/forum$path", ser, method, body, profileId = pid, headers = headers)
    }

    override suspend fun home(): ForumHome = call("", ForumHomeDto.serializer()).toDomain()

    override suspend fun topics(categoryId: String): List<ForumTopic> =
        call("/categories/${categoryId.encodeURLPathPart()}/topics", ForumTopicsDto.serializer()).topics.map { it.toDomain() }

    override suspend fun search(query: String): List<ForumTopic> =
        call("/search?q=${query.encodeURLParameter()}", ForumTopicsDto.serializer()).topics.map { it.toDomain() }

    override suspend fun topic(id: String): ForumTopicDetail =
        call("/topics/${id.encodeURLPathPart()}", ForumTopicWrapperDto.serializer()).topic.toDomain()

    override suspend fun createTopic(categoryId: String, title: String, body: String): Result<ForumTopic> = runCatching {
        val payload = api.encode(CreateTopicBodyDto.serializer(), CreateTopicBodyDto(categoryId, title, body))
        call("/topics", CreatedTopicDto.serializer(), HttpMethod.Post, payload).topic.toDomain()
    }.rethrowCancellation()

    override suspend fun reply(topicId: String, body: String): Result<ForumPost> = runCatching {
        val payload = api.encode(ReplyBodyDto.serializer(), ReplyBodyDto(body))
        call("/topics/${topicId.encodeURLPathPart()}/posts", CreatedPostDto.serializer(), HttpMethod.Post, payload).post.toDomain()
    }.rethrowCancellation()

    override suspend fun react(postId: String, emoji: String, on: Boolean): Result<List<ForumReaction>> = runCatching {
        val payload = api.encode(ReactBodyDto.serializer(), ReactBodyDto(emoji, on))
        call("/posts/${postId.encodeURLPathPart()}/reactions", ReactionsDto.serializer(), HttpMethod.Put, payload).reactions.map { it.toDomain() }
    }.rethrowCancellation()

    override suspend fun feedback(report: FeedbackReport): Result<ForumTopic> = runCatching {
        val payload = buildJsonObject {
            put("kind", if (report.kind == FeedbackKind.Idea) "idea" else "bug")
            put("message", report.message)
            report.version?.let { put("version", it) }
            report.platform?.let { put("platform", it) }
        }
        call("/feedback", CreatedTopicDto.serializer(), HttpMethod.Post, payload).topic.toDomain()
    }.rethrowCancellation()
}

@Serializable private data class ForumHandleDto(val name: String = "", val tag: String = "")
@Serializable private data class ForumAuthorDto(
    val pid: String = "",
    val handle: ForumHandleDto? = null,
    val avatarColor: String? = null,
    val avatar: String? = null,
    val role: String = "member",
) {
    fun toDomain() = ForumAuthor(
        pid = pid,
        name = handle?.name?.ifBlank { "Membre" } ?: "Membre",
        tag = handle?.tag.orEmpty(),
        avatarColor = avatarColorOf(avatarColor),
        avatar = avatar,
        role = when (role) {
            "owner" -> ForumRole.Owner
            "mod" -> ForumRole.Mod
            else -> ForumRole.Member
        },
    )
}

@Serializable private data class ForumMeDto(val guest: Boolean = false, val bannedUntil: Long? = null)
@Serializable private data class ForumCategoryDto(
    val id: String,
    val name: String,
    val description: String = "",
    val icon: String = "💬",
    val staffOnly: Boolean = false,
    val paidOnly: Boolean = false,
    val topicCount: Int = 0,
    val postCount: Int = 0,
    val lastPostAt: Long? = null,
) {
    fun toDomain() = ForumCategory(id, name, description, icon, staffOnly, paidOnly, topicCount, postCount, lastPostAt)
}

@Serializable private data class ForumReactionDto(val emoji: String, val count: Int, val mine: Boolean = false) {
    fun toDomain() = ForumReaction(emoji, count, mine)
}

@Serializable private data class ForumPostDto(
    val id: String,
    val author: ForumAuthorDto = ForumAuthorDto(),
    val body: String = "",
    val createdAt: Long = 0L,
    val editedAt: Long? = null,
    val hidden: String = "",
    val reactions: List<ForumReactionDto> = emptyList(),
    val canEdit: Boolean = false,
) {
    fun toDomain() = ForumPost(id, author.toDomain(), body, createdAt, editedAt, hidden.isNotEmpty(), reactions.map { it.toDomain() }, canEdit)
}

@Serializable private data class ForumTopicDto(
    val id: String,
    val categoryId: String,
    val title: String = "",
    val author: ForumAuthorDto = ForumAuthorDto(),
    val createdAt: Long = 0L,
    val lastPostAt: Long = 0L,
    val lastPoster: ForumAuthorDto = ForumAuthorDto(),
    val replyCount: Int = 0,
    val pinned: Boolean = false,
    val locked: Boolean = false,
    val excerpt: String = "",
) {
    fun toDomain() = ForumTopic(id, categoryId, title, author.toDomain(), createdAt, lastPostAt, lastPoster.toDomain(), replyCount, pinned, locked, excerpt)
}

@Serializable private data class ForumTopicDetailDto(
    val id: String,
    val categoryId: String,
    val title: String = "",
    val author: ForumAuthorDto = ForumAuthorDto(),
    val createdAt: Long = 0L,
    val lastPostAt: Long = 0L,
    val lastPoster: ForumAuthorDto = ForumAuthorDto(),
    val replyCount: Int = 0,
    val pinned: Boolean = false,
    val locked: Boolean = false,
    val posts: List<ForumPostDto> = emptyList(),
    val more: Boolean = false,
) {
    fun toDomain() = ForumTopicDetail(
        ForumTopic(id, categoryId, title, author.toDomain(), createdAt, lastPostAt, lastPoster.toDomain(), replyCount, pinned, locked),
        posts.map { it.toDomain() },
        more,
    )
}

@Serializable private data class ForumStatsDto(val topics: Int = 0, val posts: Int = 0, val members: Int = 0, val postsToday: Int = 0)
@Serializable private data class ForumPulseDto(val stats: ForumStatsDto = ForumStatsDto(), val recent: List<ForumTopicDto> = emptyList())
@Serializable private data class ForumHomeDto(val me: ForumMeDto = ForumMeDto(), val categories: List<ForumCategoryDto> = emptyList(), val pulse: ForumPulseDto = ForumPulseDto()) {
    fun toDomain() = ForumHome(
        categories = categories.map { it.toDomain() },
        recent = pulse.recent.map { it.toDomain() },
        stats = ForumStats(pulse.stats.topics, pulse.stats.posts, pulse.stats.members, pulse.stats.postsToday),
        canWrite = !me.guest && me.bannedUntil == null,
    )
}

@Serializable private data class ForumTopicsDto(val topics: List<ForumTopicDto> = emptyList())
@Serializable private data class ForumTopicWrapperDto(val topic: ForumTopicDetailDto)
@Serializable private data class CreateTopicBodyDto(val categoryId: String, val title: String, val body: String)
@Serializable private data class CreatedTopicDto(val topic: ForumTopicDto)
@Serializable private data class ReplyBodyDto(val body: String)
@Serializable private data class CreatedPostDto(val post: ForumPostDto)
@Serializable private data class ReactBodyDto(val emoji: String, val on: Boolean)
@Serializable private data class ReactionsDto(val reactions: List<ForumReactionDto> = emptyList())
