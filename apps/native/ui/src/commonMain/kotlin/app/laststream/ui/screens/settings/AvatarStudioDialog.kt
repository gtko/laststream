package app.laststream.ui.screens.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.Strings
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsAvatar
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsRings
import app.laststream.ui.design.LsText
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring
import app.laststream.ui.screens.detail.tx

/** Catégorie du studio d'avatar : Héros vectoriels locaux, styles DiceBear ou Initiale. */
internal enum class AvatarStudioTab { Heroes, DiceBear, Initial }

/** Familles de héros vectoriels locaux (`hero:<id>:<graine>`, cf. `LsAvatar.kt`). */
internal val HERO_STUDIO_FAMILIES: List<Pair<String, Pair<String, String>>> = listOf(
    "heros" to ("Héros" to "Heroes"),
    "vilains" to ("Vilains" to "Villains"),
    "scifi" to ("Sci-Fi" to "Sci-Fi"),
    "fantasy" to ("Fantasy" to "Fantasy"),
)

/** Styles DiceBear proposés dans le studio (`dicebear:<style>:<graine>`). */
internal val DICEBEAR_STUDIO_STYLES: List<Pair<String, String>> = listOf(
    "lorelei" to "Lorelei",
    "adventurer" to "Adventurer",
    "notionists" to "Notionists",
    "open-peeps" to "Open Peeps",
    "avataaars" to "Avataaars",
    "micah" to "Micah",
    "big-smile" to "Big Smile",
    "bottts" to "Bottts",
    "pixel-art" to "Pixel Art",
    "fun-emoji" to "Fun Emoji",
    "thumbs" to "Thumbs",
    "shapes" to "Shapes",
)

/** Couleurs de fond du studio d'avatar (profil + pastels du studio web). */
internal val STUDIO_BG_COLORS: List<String> = PROFILE_COLORS + listOf("#ffd9cf", "#d6e4ff", "#d9f2ea", "#e8dcff")

private val RANDOM_SEEDS = listOf(
    "Nova", "Orion", "Luna", "Atlas", "Lyra", "Sora", "Zelda", "Milo",
    "Kira", "Echo", "Vega", "Nyx", "Aria", "Felix", "Cyrus", "Iris",
)

/** État pur d'édition dans le studio d'avatar (testable sans Compose). */
internal data class AvatarStudioState(
    val tab: AvatarStudioTab,
    val heroFamily: String,
    val dicebearStyle: String,
    val seed: String,
    val color: String,
    val selectedValue: String?,
) {
    /** Identifiant d'avatar actuellement sélectionné (`hero:…`, `dicebear:…`, ou null pour l'initiale). */
    fun resolvedAvatar(): String? = when (tab) {
        AvatarStudioTab.Initial -> null
        AvatarStudioTab.Heroes -> selectedValue?.takeIf { it.startsWith("hero:") } ?: buildHeroValue(heroFamily, seed)
        AvatarStudioTab.DiceBear -> selectedValue?.takeIf { it.startsWith("dicebear:") } ?: buildDiceBearValue(dicebearStyle, seed)
    }

    companion object {
        fun initial(current: String?, color: String, profileName: String): AvatarStudioState {
            val clean = current?.trim().orEmpty()
            val fallbackSeed = sanitizeAvatarSeed(profileName).ifEmpty { "Nova" }
            return when {
                clean.startsWith("hero:") -> {
                    val parts = clean.split(':')
                    val fam = parts.getOrNull(1)?.takeIf { f -> HERO_STUDIO_FAMILIES.any { it.first == f } } ?: "heros"
                    val s = parts.getOrNull(2)?.ifBlank { fallbackSeed } ?: fallbackSeed
                    AvatarStudioState(AvatarStudioTab.Heroes, fam, "lorelei", s, color, clean)
                }
                clean.startsWith("dicebear:") -> {
                    val parts = clean.split(':')
                    val st = parts.getOrNull(1)?.takeIf { s -> DICEBEAR_STUDIO_STYLES.any { it.first == s } } ?: "lorelei"
                    val s = parts.getOrNull(2)?.ifBlank { fallbackSeed } ?: fallbackSeed
                    AvatarStudioState(AvatarStudioTab.DiceBear, "heros", st, s, color, clean)
                }
                else -> AvatarStudioState(AvatarStudioTab.Heroes, "heros", "lorelei", fallbackSeed, color, current)
            }
        }
    }
}

/** Nettoie une graine d'avatar pour respecter `[A-Za-z0-9_-]{1,40}`. */
internal fun sanitizeAvatarSeed(raw: String): String =
    raw.trim().replace(Regex("[^A-Za-z0-9_-]"), "").take(40)

internal fun buildHeroValue(family: String, seed: String): String =
    "hero:$family:${sanitizeAvatarSeed(seed).ifEmpty { "Nova" }}"

internal fun buildDiceBearValue(style: String, seed: String): String =
    "dicebear:$style:${sanitizeAvatarSeed(seed).ifEmpty { "Nova" }}"

/** Graine suivante déterministe pour le bouton « Au hasard ». */
internal fun nextRandomSeed(step: Int, current: String): String {
    val idx = ((step.coerceAtLeast(0)) % RANDOM_SEEDS.size)
    val candidate = RANDOM_SEEDS[idx]
    return if (candidate.equals(current, ignoreCase = true)) RANDOM_SEEDS[(idx + 1) % RANDOM_SEEDS.size] else candidate
}

/** Variations proposées dans la grille du studio autour de la graine courante. */
internal fun studioVariants(state: AvatarStudioState): List<String> {
    val base = sanitizeAvatarSeed(state.seed).ifEmpty { "Nova" }
    val suffixes = listOf("", "2", "3", "4", "Star", "Pro", "Max", "Zen")
    return when (state.tab) {
        AvatarStudioTab.Heroes -> suffixes.map { s -> buildHeroValue(state.heroFamily, "$base$s") }
        AvatarStudioTab.DiceBear -> suffixes.map { s -> buildDiceBearValue(state.dicebearStyle, "$base$s") }
        AvatarStudioTab.Initial -> emptyList()
    }
}

/** Libellé lisible d'un avatar pour l'aperçu du studio (`describeAvatarSync` du web). */
internal fun describeAvatarValue(value: String?): Pair<String, String> = when {
    value.isNullOrBlank() -> tx("Initiale", "Initial") to tx("Sur la couleur du profil", "On the profile colour")
    value.startsWith("hero:") -> {
        val parts = value.split(':')
        val fam = HERO_STUDIO_FAMILIES.firstOrNull { it.first == parts.getOrNull(1) }?.second
        (parts.getOrNull(2) ?: tx("Héros", "Hero")) to (fam?.let { tx(it.first, it.second) } ?: tx("Héros", "Hero"))
    }
    value.startsWith("dicebear:") -> {
        val parts = value.split(':')
        val style = DICEBEAR_STUDIO_STYLES.firstOrNull { it.first == parts.getOrNull(1) }?.second ?: "DiceBear"
        (parts.getOrNull(2) ?: "Avatar") to style
    }
    else -> tx("Collection", "Collection") to value.removePrefix("col:")
}

/**
 * Studio d'avatar complet (avatar-studio.ts + avatar-picker.ts) : aperçu en direct via [LsAvatar], choix Héros vectoriels
 * ou styles DiceBear, graine personnalisée ou aléatoire, palette de couleurs de fond, grille de variantes.
 */
@Composable
internal fun AvatarStudioDialog(
    profileName: String,
    currentAvatar: String?,
    currentColor: String,
    onApply: (avatar: String?, color: String) -> Unit,
    onClose: () -> Unit,
) {
    var state by remember { mutableStateOf(AvatarStudioState.initial(currentAvatar, currentColor, profileName)) }
    val seedField = remember(state.seed) { TextFieldState(state.seed) }
    var randomStep by remember { mutableIntStateOf(0) }
    val previewAvatar = state.resolvedAvatar()

    OverlayPage(tx("Studio d’avatar", "Avatar studio"), onClose) {
        StudioPreviewHeader(profileName, previewAvatar, state.color)
        SettingSegmented(
            listOf(
                AvatarStudioTab.Heroes to tx("Héros", "Heroes"),
                AvatarStudioTab.DiceBear to "DiceBear",
                AvatarStudioTab.Initial to tx("Initiale", "Initial"),
            ),
            state.tab,
        ) { tab ->
            state = state.copy(tab = tab, selectedValue = null)
        }
        if (state.tab != AvatarStudioTab.Initial) {
            StudioStylePicker(state) { state = it }
            StudioSeedBar(
                seedField = seedField,
                onSeedChanged = { raw ->
                    val s = sanitizeAvatarSeed(raw)
                    state = state.copy(seed = s.ifEmpty { "Nova" }, selectedValue = null)
                },
                onRandom = {
                    val next = nextRandomSeed(randomStep++, state.seed)
                    state = state.copy(seed = next, selectedValue = null)
                },
            )
            StudioVariantGrid(state, previewAvatar) { picked ->
                state = state.copy(selectedValue = picked)
            }
        }
        StudioColorPalette(state.color) { c -> state = state.copy(color = c) }
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            LsButton(Strings.current.cancel, onClose, kind = LsButtonKind.Ghost)
            LsButton(tx("Appliquer", "Apply"), { onApply(state.resolvedAvatar(), state.color) })
        }
    }
}

@Composable
private fun StudioPreviewHeader(profileName: String, avatar: String?, colorHex: String) {
    val bgColor = Color(PrefsMapping.argbOf(colorHex) ?: 0xFFFF5A36)
    val (title, subtitle) = describeAvatarValue(avatar)
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(Ls.colors.surface).padding(16.dp),
        horizontalArrangement = Arrangement.spacedBy(18.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        LsAvatar(name = profileName.ifBlank { "?" }, color = bgColor, size = 88.dp, avatarUrl = avatar)
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            LsText(title, style = Ls.type.rowTitle.copy(fontSize = 20.sp), color = Ls.colors.textHi)
            LsText(subtitle, style = Ls.type.bodySmall, color = Ls.colors.dim)
            LsText(colorHex.uppercase(), style = Ls.type.eyebrow, color = Ls.colors.dim)
        }
    }
}

@Composable
private fun StudioStylePicker(state: AvatarStudioState, onUpdate: (AvatarStudioState) -> Unit) {
    if (state.tab == AvatarStudioTab.Heroes) {
        val options = HERO_STUDIO_FAMILIES.map { (id, label) -> id to tx(label.first, label.second) }
        SettingChips(options, selected = { it == state.heroFamily }) { fam ->
            onUpdate(state.copy(heroFamily = fam, selectedValue = null))
        }
    } else {
        SettingChips(DICEBEAR_STUDIO_STYLES, selected = { it == state.dicebearStyle }) { style ->
            onUpdate(state.copy(dicebearStyle = style, selectedValue = null))
        }
    }
}

@Composable
private fun StudioSeedBar(
    seedField: androidx.compose.foundation.text.input.TextFieldState,
    onSeedChanged: (String) -> Unit,
    onRandom: () -> Unit,
) {
    Row(
        verticalAlignment = Alignment.Bottom,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        SettingTextField(
            tx("Graine personnalisée", "Custom seed"),
            seedField,
            Modifier.widthIn(max = 260.dp),
            placeholder = tx("Un prénom ou un mot…", "A name or word…"),
        )
        SettingAction(tx("Mettre à jour", "Update"), { onSeedChanged(seedField.text.toString()) })
        SettingAction(tx("Au hasard", "Random"), onRandom, kind = LsButtonKind.Primary)
    }
}

@Composable
private fun StudioVariantGrid(state: AvatarStudioState, current: String?, onPick: (String) -> Unit) {
    val variants = remember(state.tab, state.heroFamily, state.dicebearStyle, state.seed) { studioVariants(state) }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        LsText(tx("Variantes", "Variants"), style = Ls.type.eyebrow, color = Ls.colors.dim, uppercase = true)
        SettingChips(
            options = variants.map { v -> v to v.substringAfterLast(':') },
            selected = { it == current },
            onToggle = onPick,
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun StudioColorPalette(selected: String, onPick: (String) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        LsText(tx("Couleur de fond", "Background colour"), style = Ls.type.eyebrow, color = Ls.colors.dim, uppercase = true)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            for (hex in STUDIO_BG_COLORS) {
                val i = rememberLsInteraction()
                val on = hex.equals(selected, ignoreCase = true)
                Box(
                    Modifier.size(34.dp)
                        .ring(LsRings.control(), 17.dp) { if (i.state.ringVisible) 1f else 0f }
                        .clip(CircleShape)
                        .background(Color(PrefsMapping.argbOf(hex) ?: 0xFF94A3B8))
                        .border(3.dp, if (on) Ls.colors.textHi else Color.Transparent, CircleShape)
                        .lsClickable(i, { onPick(hex) }, label = hex),
                )
            }
        }
    }
}
