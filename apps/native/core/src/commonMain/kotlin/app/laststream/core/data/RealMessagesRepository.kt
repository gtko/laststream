package app.laststream.core.data

import app.laststream.core.api.*
import app.laststream.core.data.SocialHttp.Companion.seg
import app.laststream.core.model.*
import app.laststream.core.repo.EveningsRepository
import app.laststream.core.repo.MessagesRepository
import io.ktor.http.HttpMethod

/** Conversations et messages v3 (`/user/social/conversations`, `/conv/:conv/messages`), comme socialV3Api.ts. */
class RealMessagesRepository(private val http: SocialHttp) : MessagesRepository {
    override suspend fun conversations(): List<Conversation> {
        val me = http.activePid
        return http.read("/conversations", ConversationsDto.serializer()).conversations.map { it.toConversation(me, http.api.base) }
    }

    override suspend fun messages(conv: String): List<ChatMessage> {
        val me = http.activePid
        return http.read("/conv/${seg(conv)}/messages", MessagesDto.serializer()).messages.map { it.toMessage(me) }.sortedBy { it.createdAt }
    }

    override suspend fun sendMessage(conv: String, text: String): Result<ChatMessage> = runCatching {
        val body = cleanMessage(text) ?: throw ApiException("empty_message", 400)
        val out = http.write("/conv/${seg(conv)}/messages", MessageEnvelopeDto.serializer(), HttpMethod.Post, http.encode(NewMessageDto.serializer(), NewMessageDto(body = body)))
        out.message.toMessage(http.activePid)
    }.rethrowCancellation()

    override suspend fun markRead(conv: String): Result<Unit> = http.command("/conv/${seg(conv)}/read", HttpMethod.Put)
}

/** Soirées planifiées (`/user/social/evenings*`), comme la fin de socialV3Api.ts. */
class RealEveningsRepository(private val http: SocialHttp) : EveningsRepository {
    override suspend fun evenings(scope: EveningScope): List<Evening> =
        http.read("/evenings?scope=${scope.name.lowercase()}", EveningPageDto.serializer()).items.map { it.toEvening(http.api.base) }

    override suspend fun createEvening(evening: NewEvening): Result<Evening> = runCatching {
        http.write("/evenings", EveningDto.serializer(), HttpMethod.Post, http.encode(CreateEveningDto.serializer(), evening.toDto())).toEvening(http.api.base)
    }.rethrowCancellation()

    override suspend fun respondEvening(id: String, response: EveningResponse): Result<Unit> =
        http.command("/evenings/${seg(id)}/response", HttpMethod.Put, http.encode(EveningResponseWriteDto.serializer(), EveningResponseWriteDto(response.wire())))

    override suspend fun cancelEvening(id: String): Result<Unit> = http.command("/evenings/${seg(id)}?scope=occurrence", HttpMethod.Delete)

    override suspend fun openEvening(id: String): Result<String> = runCatching {
        http.write("/evenings/${seg(id)}/open", EveningDto.serializer(), HttpMethod.Post).party?.partyId ?: throw ApiException(ApiException.INVALID_RESPONSE)
    }.rethrowCancellation()
}
