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

    /** URL d'image d'un avatar (`https://…` directe ou `col:<collection>:<personnage>` servie par `/avatars/i/…`). */
    fun avatarUrl(avatar: String?, base: String): String? {
        val raw = avatar?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        if (raw.startsWith("https://") || raw.startsWith("http://")) return raw
        val m = COL.find(raw) ?: return null
        val root = base.trimEnd('/')
        if (root.isEmpty()) return null
        return "$root/avatars/i/${m.groupValues[1]}/${m.groupValues[2]}.webp"
    }
}
