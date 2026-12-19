package app.laststream.core.data

import app.laststream.core.api.*
import app.laststream.core.model.*
import app.laststream.core.data.SocialHttp.Companion.seg
import app.laststream.core.repo.SocialRepository
import io.ktor.http.HttpMethod
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject

/**
 * API sociale de services/core (`/user/social/…`, clients socialV2Api.ts et socialV3Api.ts du web) au nom du profil actif :
 * son identifiant part en `X-Profile-Id` (exigé par le serveur) et son jeton de profil en `X-Profile-Token`.
 */
class RealSocialRepository(private val http: SocialHttp) : SocialRepository {
    private val snapshot = MutableStateFlow(FriendsSnapshot())
    private val current = MutableStateFlow<SocialMe?>(null)
    override val friends: StateFlow<FriendsSnapshot> = snapshot
    override val me: StateFlow<SocialMe?> = current

    override val messages = RealMessagesRepository(http)
    override val evenings = RealEveningsRepository(http)
    override val notes = RealNotesRepository(http)

    private suspend fun <T> read(path: String, ser: KSerializer<T>): T = http.read(path, ser)

    override suspend fun refresh() {
        if (http.activePid == null) {
            snapshot.value = FriendsSnapshot(); current.value = null; return
        }
        current.value = read("/me", SocialMeDto.serializer()).toMe()
        snapshot.value = read("/friends", FriendsResponseDto.serializer()).toSnapshot()
    }

    override suspend fun setStatus(status: MyStatus): Result<Unit> =
        http.command("/status", HttpMethod.Put, http.encode(StatusWriteDto.serializer(), StatusWriteDto(status.wire()))).onSuccess {
            current.value = current.value?.copy(status = status)
        }

    override suspend fun setCustomStatus(status: CustomStatus?): Result<Unit> {
        val value = status?.let { http.encode(CustomStatusDto.serializer(), it.toDto()) } ?: JsonNull
        return http.command("/profile", HttpMethod.Put, JsonObject(mapOf("customStatus" to value))).onSuccess {
            current.value = current.value?.copy(custom = status)
        }
    }

    override suspend fun addFriend(handle: String): Result<Boolean> = runCatching {
        val h = validateHandle(handle) ?: throw ApiException("invalid_handle", 400)
        val out = http.write("/requests", RequestOutcomeDto.serializer(), HttpMethod.Post, http.encode(HandleWriteDto.serializer(), HandleWriteDto(h.full)))
        runCatching { refreshFriends() }.rethrowCancellation()
        out.friend != null
    }.rethrowCancellation()

    override suspend fun acceptRequest(pid: String): Result<Unit> =
        http.command("/requests/${seg(pid)}/accept", HttpMethod.Post).onSuccess { runCatching { refreshFriends() }.rethrowCancellation() }

    override suspend fun declineRequest(pid: String): Result<Unit> =
        http.command("/requests/${seg(pid)}", HttpMethod.Delete).onSuccess { drop(pid) }

    override suspend fun removeFriend(pid: String): Result<Unit> =
        http.command("/friends/${seg(pid)}", HttpMethod.Delete).onSuccess { drop(pid) }

    override suspend fun requestJoin(pid: String): Result<Unit> =
        http.command("/friends/${seg(pid)}/join-request", HttpMethod.Post)

    override suspend fun setFavorite(pid: String, favorite: Boolean): Result<Unit> =
        http.command("/friends/${seg(pid)}/relation", HttpMethod.Put, http.encode(RelationWriteDto.serializer(), RelationWriteDto(favorite))).onSuccess {
            snapshot.value = snapshot.value.copy(friends = snapshot.value.friends.map { if (it.pid == pid) it.copy(favorite = favorite) else it })
        }

    private suspend fun refreshFriends() {
        snapshot.value = read("/friends", FriendsResponseDto.serializer()).toSnapshot()
    }

    private fun drop(pid: String) {
        val s = snapshot.value
        snapshot.value = s.copy(
            friends = s.friends.filter { it.pid != pid }, incoming = s.incoming.filter { it.pid != pid }, outgoing = s.outgoing.filter { it.pid != pid },
        )
    }

    override suspend fun profileOf(pid: String): SocialProfile =
        if (pid == current.value?.pid || pid == http.activePid) read("/profile", SocialProfileDto.serializer()).toProfile()
        else read("/friends/${seg(pid)}/profile", SocialProfileDto.serializer()).toProfile()

    override suspend fun friendNotes(pid: String): List<FriendNote> =
        read("/friends/${seg(pid)}/notes?limit=$NOTES_PAGE", FriendNotesDto.serializer()).notes.map { it.toNote() }

    override suspend fun friendHistory(pid: String): List<FriendWatch> {
        val friend = snapshot.value.circle.firstOrNull { it.pid == pid } ?: Friend(pid, Handle("", ""), avatarColorOf(null))
        return read("/friends/${seg(pid)}/history?limit=$HISTORY_PAGE", HistoryDto.serializer()).items.map { it.toWatch(friend) }
    }

    override suspend fun activity(): List<ActivityEntry> =
        read("/activity?limit=$ACTIVITY_PAGE", ActivityDto.serializer()).items.mapNotNull { it.toActivity() }

    override suspend fun homeWatching(): List<FriendWatch> =
        read("/home/watching", HomeWatchingDto.serializer()).items.map { it.toWatch() }

    override suspend fun homeRecommendations(): List<FriendReco> =
        read("/home/recommendations?limit=$RECO_PAGE", HomeRecommendationsDto.serializer()).items.mapNotNull { it.toReco() }

    companion object {
        const val NOTES_PAGE = 30
        const val HISTORY_PAGE = 20
        const val ACTIVITY_PAGE = 24
        const val RECO_PAGE = 12
    }
}
