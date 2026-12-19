package app.laststream.core.data

import app.laststream.core.api.ProfileDto
import app.laststream.core.model.AvatarArt
import app.laststream.core.model.Profile

/** Profil du serveur → modèle. L'avatar `col:<collection>:<personnage>` devient l'image servie par `/avatars/i/…`. */
object ProfileMapper {
    fun toModel(dto: ProfileDto, base: String): Profile = Profile(
        id = dto.id,
        name = dto.name,
        avatarUrl = avatarUrl(dto.avatar, base),
        color = dto.avatarColor,
        kid = dto.isKid,
        avatar = dto.avatar,
        hasPin = dto.hasPin,
        isMain = dto.isMainProfile == true,
        kidMaxAge = if (dto.isKid) dto.kidMaxAge ?: 12 else null,
    )

    /** Vignette de collection servie par le serveur, ou dessin DiceBear ([AvatarArt]) ; null pour l'initiale. */
    fun avatarUrl(avatar: String?, base: String): String? = AvatarArt.imageUrl(avatar, base)
}
