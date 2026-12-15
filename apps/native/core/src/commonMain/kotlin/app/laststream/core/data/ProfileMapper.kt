package app.laststream.core.data

import app.laststream.core.api.ProfileDto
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

    private val COL = Regex("^col:([a-z0-9][a-z0-9-]{0,47}):([a-z0-9][a-z0-9-]{0,47})$")

    /** Seuls les avatars de collection ont une image sur le serveur ; DiceBear et Héros sont dessinés par l'app web. */
    fun avatarUrl(avatar: String?, base: String): String? {
        val m = avatar?.let { COL.find(it) } ?: return null
        return base.trimEnd('/') + "/avatars/i/" + m.groupValues[1] + "/" + m.groupValues[2] + ".webp"
    }
}
