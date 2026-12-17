package app.laststream.ui.screens.settings

import app.laststream.core.model.Profile
import app.laststream.core.model.ProfileDraft
import app.laststream.ui.screens.detail.tx

/** Couleurs proposées pour l'avatar (profile-editor.ts `COLORS`). */
internal val PROFILE_COLORS = listOf("#ff5a36", "#7b5bf5", "#19c3a6", "#f5b700", "#3b82f6", "#ec4899", "#22c55e", "#94a3b8")

/** Âges proposés pour un profil enfant. */
internal val KID_AGES = listOf(10, 12, 16, 18)

/**
 * Saisie de l'éditeur de profil (profile-editor.ts) : [avatar] = `col:…` choisi, null pour l'initiale ; [pin] = nouveau
 * code (vide : inchangé) ; [parentalPin] = code parental demandé à la création d'un premier profil enfant.
 */
internal data class ProfileForm(
    val name: String,
    val color: String,
    val avatar: String?,
    val kid: Boolean,
    val kidMaxAge: Int,
    val pin: String = "",
    val clearPin: Boolean = false,
    val parentalPin: String = "",
) {
    companion object {
        /** Saisie de départ : le profil existant, sinon un profil adulte à la première couleur. */
        fun of(p: Profile?): ProfileForm = ProfileForm(
            name = p?.name.orEmpty(),
            color = p?.color ?: PROFILE_COLORS.first(),
            avatar = p?.avatar?.takeIf { it.startsWith("col:") } ?: p?.avatar,
            kid = p?.kid == true,
            kidMaxAge = p?.kidMaxAge ?: 12,
        )
    }
}

private val PIN = Regex("^\\d{4}$")

/** Erreur de saisie à afficher, null si le formulaire peut partir. [needsParental] : code parental exigé. */
internal fun profileFormError(f: ProfileForm, needsParental: Boolean): String? = when {
    f.name.isBlank() -> tx("Donne un nom au profil.", "Give the profile a name.")
    f.name.trim().length > 24 -> tx("Le nom compte 24 caractères au plus.", "The name has 24 characters at most.")
    f.pin.isNotEmpty() && !PIN.matches(f.pin) -> tx("Le code PIN compte 4 chiffres.", "The PIN has 4 digits.")
    needsParental && !PIN.matches(f.parentalPin) -> tx("Choisis un code parental à 4 chiffres pour protéger le profil enfant.", "Choose a 4-digit parental code to protect the kids’ profile.")
    else -> null
}

/**
 * Corps envoyé au serveur : tout à la création, seulement ce qui change sinon (un profil non principal ne touche qu'à
 * son apparence et à son code, [owner] = false).
 */
internal fun profileDraftOf(original: Profile?, f: ProfileForm, owner: Boolean): ProfileDraft {
    val name = f.name.trim()
    if (original == null) {
        return ProfileDraft(name = name, color = f.color, avatar = f.avatar, kid = f.kid, kidMaxAge = if (f.kid) f.kidMaxAge else null, pin = f.pin.ifEmpty { null })
    }
    val clearAvatar = f.avatar == null && original.avatar != null
    return ProfileDraft(
        name = name.takeIf { owner && it != original.name },
        color = f.color.takeIf { !it.equals(original.color, ignoreCase = true) },
        avatar = f.avatar.takeIf { it != original.avatar },
        clearAvatar = clearAvatar,
        kid = f.kid.takeIf { owner && it != original.kid },
        kidMaxAge = f.kidMaxAge.takeIf { owner && f.kid && it != original.kidMaxAge },
        pin = f.pin.ifEmpty { null },
        clearPin = f.clearPin && f.pin.isEmpty() && original.hasPin,
    )
}

/** Vrai si le brouillon ne change rien (rien à envoyer). */
internal fun ProfileDraft.isEmpty(): Boolean = this == ProfileDraft()

/** Le profil principal règle « enfant » et supprime les autres profils, jamais le sien. */
internal fun canEditKid(profile: Profile?, owner: Boolean): Boolean = owner && profile?.isMain != true

/** Code parental exigé : création d'un profil enfant alors que le profil principal n'a pas de code. */
internal fun needsParentalPin(profile: Profile?, owner: Boolean, main: Profile?, kid: Boolean): Boolean =
    canEditKid(profile, owner) && profile == null && kid && main?.hasPin != true

/** Aperçu de l'avatar avec la saisie en cours. */
internal fun previewOf(profile: Profile?, name: String, color: String, avatarUrl: String?, avatar: String? = profile?.avatar): Profile =
    (profile ?: Profile(id = "", name = "")).copy(name = name.ifBlank { "?" }, color = color, avatar = avatar, avatarUrl = avatarUrl)
