package app.laststream.ui.design

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.TextUnitType
import androidx.compose.ui.unit.dp

/** Forme résolue d'un avatar pour le rendu UI (image distante/SVG, héros vectoriel local, glyphe ou initiale). */
sealed interface LsAvatarSpec {
    data class Remote(val url: String) : LsAvatarSpec
    data class Hero(val family: String, val seed: String) : LsAvatarSpec
    data class Glyph(val text: String) : LsAvatarSpec
    data class Initial(val letter: String) : LsAvatarSpec
}

private val HERO_RE = Regex("^hero:(heros|vilains|scifi|fantasy):([A-Za-z0-9_-]{1,40})$")
private val DICEBEAR_RE = Regex("^dicebear:([a-z][a-z0-9-]{1,23}):([A-Za-z0-9_-]{1,40})$")
private const val DICEBEAR_BG = "ff5a36,7b5bf5,19c3a6,f5b700,3b82f6,ec4899,22c55e,94a3b8"

private val DICEBEAR_ALLOWED = setOf(
    "lorelei", "notionists", "notionists-neutral", "open-peeps", "personas", "micah",
    "avataaars", "avataaars-neutral", "adventurer", "big-ears", "dylan",
    "lorelei-neutral", "adventurer-neutral", "big-ears-neutral", "big-smile",
    "croodles", "croodles-neutral", "toon-head", "miniavs",
    "bottts", "bottts-neutral", "pixel-art", "pixel-art-neutral",
    "fun-emoji", "thumbs", "shapes", "glass", "rings", "identicon",
)

/** Résout un identifiant ou une URL d'avatar en spécification de rendu UI. */
fun resolveAvatarSpec(name: String, avatar: String?): LsAvatarSpec {
    val raw = avatar?.trim().orEmpty()
    HERO_RE.matchEntire(raw)?.let { return LsAvatarSpec.Hero(it.groupValues[1], it.groupValues[2]) }
    DICEBEAR_RE.matchEntire(raw)?.let { m ->
        val style = m.groupValues[1]
        if (style in DICEBEAR_ALLOWED) {
            return LsAvatarSpec.Remote("https://api.dicebear.com/9.x/$style/svg?seed=${m.groupValues[2]}&scale=70&backgroundColor=$DICEBEAR_BG")
        }
    }
    if (raw.startsWith("https://") || raw.startsWith("http://") || raw.startsWith("file://")) {
        return LsAvatarSpec.Remote(raw)
    }
    val isGlyph = raw.isNotEmpty() && !raw.startsWith("col:") && !raw.startsWith("dicebear:") &&
        !raw.startsWith("hero:") && !raw.contains("://") && raw.length <= 4
    if (isGlyph) return LsAvatarSpec.Glyph(raw)
    return LsAvatarSpec.Initial(name.trim().take(1).uppercase().ifEmpty { "?" })
}

/**
 * Avatar d'un profil ou d'un ami (`.avatar`, `.pf-av`, `.ss-av`) : supporte les URL http(s)/SVG (dont DiceBear et
 * collections `col:` résolues), les héros vectoriels locaux `hero:<famille>:<graine>`, les glyphes courts et le repli
 * initiale sur la couleur du profil avec reflet discret.
 */
@Composable
fun LsAvatar(
    name: String,
    color: Color,
    modifier: Modifier = Modifier,
    size: Dp = 44.dp,
    round: Boolean = false,
    cornerRadius: Dp? = null,
    avatarUrl: String? = null,
) {
    val shape = when {
        round -> CircleShape
        cornerRadius != null -> RoundedCornerShape(cornerRadius)
        else -> RoundedCornerShape(size * 12f / 44f)
    }
    val spec = remember(name, avatarUrl) { resolveAvatarSpec(name, avatarUrl) }
    val initial = remember(name) { name.trim().take(1).uppercase().ifEmpty { "?" } }
    Box(
        modifier.size(size).clip(shape).background(color).avatarSheen(),
        contentAlignment = Alignment.Center,
    ) {
        when (spec) {
            is LsAvatarSpec.Remote -> LsImage(
                url = platformAvatarUrl(spec.url),
                contentDescription = null,
                modifier = Modifier.fillMaxSize(),
                fallback = { AvatarInitial(initial, size) },
            )
            is LsAvatarSpec.Hero -> HeroAvatarCanvas(spec.family, spec.seed, Modifier.fillMaxSize())
            is LsAvatarSpec.Glyph -> AvatarGlyph(spec.text, size)
            is LsAvatarSpec.Initial -> AvatarInitial(spec.letter, size)
        }
    }
}

private fun Modifier.avatarSheen(): Modifier = drawBehind {
    drawRect(
        Brush.radialGradient(
            colors = listOf(Color.White.copy(alpha = 0.22f), Color.Transparent),
            center = Offset(size.width * 0.26f, size.height * 0.22f),
            radius = size.maxDimension * 0.85f,
        ),
    )
}

@Composable
private fun AvatarInitial(letter: String, size: Dp) {
    LsText(
        letter,
        style = LocalLsType.current.button.copy(fontSize = TextUnit(size.value * 0.42f, TextUnitType.Sp)),
        color = LocalLsColors.current.textHi,
        maxLines = 1,
    )
}

@Composable
private fun AvatarGlyph(glyph: String, size: Dp) {
    LsText(
        glyph,
        style = LocalLsType.current.button.copy(fontSize = TextUnit(size.value * 0.46f, TextUnitType.Sp)),
        color = LocalLsColors.current.textHi,
        maxLines = 1,
    )
}

/** Convertit une URL SVG DiceBear en variante PNG raster lorsque le décodeur SVG n'est pas embarqué. */
internal fun dicebearSvgToPng(url: String): String =
    if (url.startsWith("https://api.dicebear.com/")) url.replaceFirst("/svg?", "/png?") else url

/** Paramètres graphiques déterministes d'un avatar héros partagés entre Canvas et SVG. */
internal data class HeroAppearance(
    val family: String,
    val main: Long,
    val dark: Long,
    val acc: Long,
    val skin: Long,
    val hair: Long,
    val mask: Int,
    val emblem: Int,
)

/**
 * Générateur vectoriel déterministe local pour les avatars `hero:<famille>:<graine>` (inspiré de
 * `apps/web/src/data/heroes/render.ts`) : rendu direct sur Canvas sans requête réseau ni parseur SVG.
 */
object HeroAvatarSvg {
    private val FAMILIES = mapOf(
        "heros" to listOf(
            Triple(0xFFE63946L, 0xFF1D3557L, 0xFFFFD166L),
            Triple(0xFF2563EBL, 0xFF0F172AL, 0xFF38BDF8L),
            Triple(0xFFFF5A36L, 0xFF1E1B4BL, 0xFFFDE047L),
            Triple(0xFF10B981L, 0xFF064E3BL, 0xFFA7F3D0L),
        ),
        "vilains" to listOf(
            Triple(0xFF7C3AEDL, 0xFF1E102EL, 0xFFF43F5EL),
            Triple(0xFFDC2626L, 0xFF180A0AL, 0xFFFB923CL),
            Triple(0xFF059669L, 0xFF071E17L, 0xFFA3E635L),
            Triple(0xFF4338CAL, 0xFF0E0B24L, 0xFFC084FCL),
        ),
        "scifi" to listOf(
            Triple(0xFF0EA5E9L, 0xFF0B192CL, 0xFF22D3EEL),
            Triple(0xFF6366F1L, 0xFF11132AL, 0xFFF472B6L),
            Triple(0xFF14B8A6L, 0xFF0A2024L, 0xFFFACC15L),
            Triple(0xFFF97316L, 0xFF1F130BL, 0xFF38BDF8L),
        ),
        "fantasy" to listOf(
            Triple(0xFFB45309L, 0xFF24160AL, 0xFFFCD34DL),
            Triple(0xFF6D28D9L, 0xFF1B1033L, 0xFF34D399L),
            Triple(0xFF0F766EL, 0xFF0B1F1EL, 0xFFFBBF24L),
            Triple(0xFF9F1239L, 0xFF260B14L, 0xFFFDA4AFL),
        ),
    )

    private val SKINS = listOf(0xFFF5CBA7L, 0xFFE5B28AL, 0xFFC68642L, 0xFF8D5524L, 0xFFFDE2C8L, 0xFFA56B46L)
    private val HAIRS = listOf(0xFF1B1D29L, 0xFF4A2C1DL, 0xFFD9A441L, 0xFFA83232L, 0xFFE2E8F0L, 0xFF3B82F6L)

    internal fun appearance(family: String, seed: String): HeroAppearance {
        val h = hash("$family:$seed")
        val palette = (FAMILIES[family] ?: FAMILIES.getValue("heros"))[pick(h, 0, 4)]
        val skin = if (family == "scifi" && pick(h, 1, 5) == 0) 0xFF93C5FDL else SKINS[pick(h, 2, SKINS.size)]
        val hair = HAIRS[pick(h, 3, HAIRS.size)]
        return HeroAppearance(family, palette.first, palette.second, palette.third, skin, hair, pick(h, 4, 3), pick(h, 5, 3))
    }

    fun render(family: String, seed: String): String {
        val a = appearance(family, seed)
        val main = a.main.svgHex()
        val dark = a.dark.svgHex()
        val acc = a.acc.svgHex()
        val skin = a.skin.svgHex()
        val hair = a.hair.svgHex()
        return buildString {
            append("""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128">""")
            append("""<defs><radialGradient id="bg" cx="64" cy="54" r="90" gradientUnits="userSpaceOnUse">""")
            append("""<stop offset="0" stop-color="$main"/><stop offset="1" stop-color="$dark"/></radialGradient></defs>""")
            append("""<rect width="128" height="128" fill="url(#bg)"/>""")
            append("""<circle cx="64" cy="54" r="46" fill="none" stroke="$acc" stroke-width="1.5" opacity="0.22"/>""")
            // Cape / épaules / buste
            append("""<path d="M18 128 C20 96, 36 86, 64 86 C92 86, 108 96, 110 128 Z" fill="$dark"/>""")
            append("""<path d="M28 128 C30 98, 42 90, 64 90 C86 90, 98 98, 100 128 Z" fill="$main" stroke="#12141D" stroke-width="2.5"/>""")
            append(emblemSvg(a.emblem, acc))
            // Cou & tête
            append("""<rect x="55" y="76" width="18" height="18" rx="6" fill="$skin" stroke="#12141D" stroke-width="2"/>""")
            append("""<ellipse cx="64" cy="56" rx="23" ry="26" fill="$skin" stroke="#12141D" stroke-width="2.5"/>""")
            append(headgearSvg(a.family, a.mask, main, acc, hair))
            append(eyesSvg(a.family, a.mask, acc))
            append("""<path d="M56 70 Q64 75 72 70" fill="none" stroke="#12141D" stroke-width="2.4" stroke-linecap="round"/>""")
            append("</svg>")
        }
    }

    private fun Long.svgHex(): String = "#" + (this and 0xFFFFFFL).toString(16).uppercase().padStart(6, '0')

    private fun emblemSvg(kind: Int, acc: String): String = when (kind) {
        0 -> """<polygon points="64,96 71,109 64,122 57,109" fill="$acc"/>"""
        1 -> """<polygon points="64,95 67,104 76,104 69,110 72,119 64,113 56,119 59,110 52,104 61,104" fill="$acc"/>"""
        else -> """<circle cx="64" cy="109" r="9" fill="none" stroke="$acc" stroke-width="3"/><circle cx="64" cy="109" r="3.5" fill="$acc"/>"""
    }

    private fun headgearSvg(family: String, mask: Int, main: String, acc: String, hair: String): String = when {
        family == "vilains" -> """<path d="M41 44 L34 22 L52 36 Z M87 44 L94 22 L76 36 Z" fill="$acc" stroke="#12141D" stroke-width="2"/>""" +
            """<path d="M41 50 C42 32, 86 32, 87 50 C78 44, 50 44, 41 50 Z" fill="$hair" stroke="#12141D" stroke-width="2"/>"""
        family == "scifi" -> """<path d="M39 54 C39 28, 89 28, 89 54" fill="none" stroke="$acc" stroke-width="4" stroke-linecap="round"/>""" +
            """<rect x="44" y="47" width="40" height="14" rx="7" fill="#0F172A" stroke="$acc" stroke-width="2"/>"""
        family == "fantasy" -> """<polygon points="40,42 50,24 64,34 78,24 88,42" fill="$acc" stroke="#12141D" stroke-width="2"/>"""
        mask == 1 -> """<path d="M40 48 C42 28, 86 28, 88 48 C78 40, 50 40, 40 48 Z" fill="$hair" stroke="#12141D" stroke-width="2"/>""" +
            """<path d="M42 50 Q64 44 86 50 L84 61 Q64 57 44 61 Z" fill="$main" stroke="#12141D" stroke-width="2"/>"""
        else -> """<path d="M40 48 C42 26, 86 26, 88 48 C76 38, 52 38, 40 48 Z" fill="$hair" stroke="#12141D" stroke-width="2"/>"""
    }

    private fun eyesSvg(family: String, mask: Int, acc: String): String = when {
        family == "scifi" -> """<rect x="50" y="52" width="28" height="4" rx="2" fill="$acc"/>"""
        family == "vilains" || mask == 1 -> """<circle cx="54" cy="56" r="3.4" fill="$acc"/><circle cx="74" cy="56" r="3.4" fill="$acc"/>"""
        else -> """<circle cx="54" cy="56" r="3.2" fill="#12141D"/><circle cx="74" cy="56" r="3.2" fill="#12141D"/>""" +
            """<circle cx="55" cy="55" r="1.1" fill="#FFFFFF"/><circle cx="75" cy="55" r="1.1" fill="#FFFFFF"/>"""
    }

    private fun hash(s: String): Int {
        var h = 2166136261L
        for (c in s) {
            h = h xor c.code.toLong()
            h = (h * 16777619L) and 0xFFFFFFFFL
        }
        return h.toInt()
    }

    private fun pick(hash: Int, shift: Int, mod: Int): Int = ((hash ushr (shift * 5)) and 0x7FFFFFFF) % mod
}
