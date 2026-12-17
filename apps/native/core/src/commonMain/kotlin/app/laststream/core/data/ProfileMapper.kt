package app.laststream.core.data

import app.laststream.core.api.ProfileDto
import app.laststream.core.model.Profile

/**
 * Profil du serveur → modèle. Résout tous les formats d'avatar stockés par le serveur (`apps/web/src/data/avatars.ts`) :
 * - `https://…` / `http://…` (dont SVG) : conservé tel quel ;
 * - `col:<collection>:<personnage>` : image WebP servie par `<base>/avatars/i/<collection>/<personnage>.webp` ;
 * - `dicebear:<style>:<graine>` : URL SVG DiceBear 9.x avec la palette et l'échelle (70 %) du web ;
 * - `hero:<famille>:<graine>` : conservé tel quel pour le rendu vectoriel local sans requête réseau.
 */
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
    private val DICEBEAR = Regex("^dicebear:([a-z][a-z0-9-]{1,23}):([A-Za-z0-9_-]{1,40})$")
    private val HERO = Regex("^hero:(heros|vilains|scifi|fantasy):([A-Za-z0-9_-]{1,40})$")

    /** Palette de fond des avatars DiceBear (identique à `AVATAR_BACKGROUNDS` du web). */
    private const val DICEBEAR_BG = "ff5a36,7b5bf5,19c3a6,f5b700,3b82f6,ec4899,22c55e,94a3b8"

    /** Styles DiceBear dont la licence autorise l'usage (identique à `AVATAR_STYLES` du web). */
    private val DICEBEAR_STYLES: Set<String> = setOf(
        "lorelei", "notionists", "notionists-neutral", "open-peeps", "personas", "micah",
        "avataaars", "avataaars-neutral", "adventurer", "big-ears", "dylan",
        "lorelei-neutral", "adventurer-neutral", "big-ears-neutral", "big-smile",
        "croodles", "croodles-neutral", "toon-head", "miniavs",
        "bottts", "bottts-neutral", "pixel-art", "pixel-art-neutral",
        "fun-emoji", "thumbs", "shapes", "glass", "rings", "identicon",
    )

    /** URL ou référence résolue d'un avatar (`https://…`, `col:…`, `dicebear:…`, `hero:…`), ou null si non reconnu. */
    fun avatarUrl(avatar: String?, base: String): String? {
        val raw = avatar?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        if (raw.startsWith("https://") || raw.startsWith("http://")) return raw
        if (HERO.matches(raw)) return raw
        DICEBEAR.matchEntire(raw)?.let { m ->
            val style = m.groupValues[1]
            if (style in DICEBEAR_STYLES) {
                return "https://api.dicebear.com/9.x/$style/svg?seed=${m.groupValues[2]}&scale=70&backgroundColor=$DICEBEAR_BG"
            }
            return null
        }
        val m = COL.matchEntire(raw) ?: return null
        val root = base.trim().trimEnd('/')
        if (root.isEmpty()) return null
        return "$root/avatars/i/${m.groupValues[1]}/${m.groupValues[2]}.webp"
    }
}
