package app.laststream.core.api

import kotlinx.serialization.Serializable

// Formes JSON de l'API /user de services/core (voir services/core/src/user/routes.ts et apps/web/src/data/userApi.ts).

@Serializable
data class TokenDto(val token: String, val expiresAt: String = "")

@Serializable
data class AccountDto(
    val id: String,
    val username: String = "",
    val isOwner: Boolean? = null,
    val role: String? = null,
)

@Serializable
data class MeDto(
    val account: AccountDto,
    val lockedProfileId: String? = null,
    val subscription: SubscriptionDto? = null,
    val community: Boolean? = null,
)

@Serializable
data class SubscriptionDto(val enabled: Boolean = false, val required: Boolean = false)

@Serializable
data class ProfileDto(
    val id: String,
    val name: String,
    val avatarColor: String? = null,
    val avatar: String? = null,
    val isKid: Boolean = false,
    val kidMaxAge: Int? = null,
    val hasPin: Boolean = false,
    val allowedCatalogs: List<String> = emptyList(),
    val isAdminProfile: Boolean? = null,
    val isMainProfile: Boolean? = null,
    val createdAt: String? = null,
)

@Serializable
data class ProfilesDto(val profiles: List<ProfileDto> = emptyList())

@Serializable
data class DeviceLoginStartDto(val code: String, val poll: String, val expiresAt: String, val interval: Int = 5)

@Serializable
data class DeviceLoginPollDto(
    val status: String,
    val token: String? = null,
    val expiresAt: String? = null,
    val profileId: String? = null,
)

@Serializable
data class AccountConfigDto(val config: String? = null)

@Serializable
data class EncodedConfigDto(val config: String? = null)

@Serializable
data class LibraryItemDto(
    val type: String,
    val tmdbId: Long? = null,
    val imdbId: String? = null,
    val title: String = "",
    val poster: String? = null,
    val addedAt: String = "",
)

@Serializable
data class LibraryDto(val items: List<LibraryItemDto> = emptyList())

@Serializable
data class LibraryWriteDto(val title: String, val poster: String? = null, val imdbId: String? = null)

@Serializable
data class ContinueItemDto(
    val type: String,
    val tmdbId: Long? = null,
    val imdbId: String? = null,
    val season: Int? = null,
    val episode: Int? = null,
    val positionSec: Double = 0.0,
    val durationSec: Double? = null,
    val updatedAt: String = "",
    val suggested: Boolean = false,
)

@Serializable
data class ContinueDto(val items: List<ContinueItemDto> = emptyList())

@Serializable
data class ProgressWriteDto(
    val type: String,
    val tmdbId: Long,
    val season: Int? = null,
    val episode: Int? = null,
    val positionSec: Long,
    val durationSec: Long,
)

@Serializable
data class TitleProgressItemDto(
    val season: Int? = null,
    val episode: Int? = null,
    val positionSec: Double = 0.0,
    val durationSec: Double = 0.0,
    val finished: Boolean = false,
)

@Serializable
data class TitleProgressDto(val items: List<TitleProgressItemDto> = emptyList())

@Serializable
data class PinDto(val pin: String)

@Serializable
data class LoginDto(val username: String, val password: String)

@Serializable
data class NameDto(val name: String)

@Serializable
data class PollDto(val poll: String)

@Serializable
data class ConfigWriteDto(val config: String?)
