package app.laststream.ui.screens.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.Profile
import app.laststream.core.model.ProfileDraft
import app.laststream.core.model.ProfilePrefs
import app.laststream.core.repo.AccountRepository
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsRings
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.auth.errorText
import app.laststream.ui.screens.detail.tx
import kotlinx.coroutines.launch

/**
 * Éditeur de profil (profile-editor.ts) : aperçu, nom, avatar (collections ou initiale), couleur, profil enfant et âge,
 * version française seulement, code PIN ; suppression avec confirmation. [profile] null : création. [owner] : profil
 * principal (gère tout) ; sinon seuls l'apparence et le code changent. [main] : profil principal, pour le code parental.
 */
@Composable
internal fun ProfileEditor(profile: Profile?, owner: Boolean, main: Profile?, onClose: () -> Unit) {
    val name = rememberTextFieldState(profile?.name.orEmpty())
    val pin = rememberTextFieldState()
    val parental = rememberTextFieldState()
    var form by remember { mutableStateOf(ProfileForm.of(profile)) }
    var dubOnly by remember { mutableStateOf(false) }
    var picking by remember { mutableStateOf(false) }
    var pickedUrl by remember { mutableStateOf(profile?.avatarUrl) }
    var error by remember { mutableStateOf<String?>(null) }
    val title = if (profile == null) Strings.current.addProfile else tx("Modifier le profil", "Edit profile")
    if (picking) {
        OverlayPage(tx("Choisir un avatar", "Choose an avatar"), { picking = false }) {
            AvatarPicker(form.kid, form.avatar) { a -> form = form.copy(avatar = a?.value); pickedUrl = a?.imageUrl; picking = false }
        }
        return
    }
    val canKid = owner && profile?.isMain != true
    val needsParental = canKid && profile == null && form.kid && main?.hasPin != true
    OverlayPage(title, onClose) {
        val preview = (profile ?: Profile(id = "", name = "")).copy(name = name.text.toString().ifBlank { "?" }, color = form.color, avatarUrl = pickedUrl)
        ProfileAvatar(preview, 96.dp)
        if (owner) SettingTextField(tx("Nom", "Name"), name, invalid = error != null && name.text.isBlank())
        SettingAction(tx("Changer d’avatar", "Change avatar"), { picking = true })
        ColorChoices(form.color) { form = form.copy(color = it) }
        if (canKid) KidOptions(form, dubOnly, { form = it }, { dubOnly = it })
        PinFields(profile, form, pin, if (needsParental) parental else null) { form = it }
        if (owner && profile != null && !profile.isMain) DeleteProfileRow(profile, onClose)
        SettingMessage(error, error = true)
        SaveButtons(profile, owner, main, dubOnly, onClose, onError = { error = it }) {
            val f = form.copy(name = name.text.toString(), pin = pin.text.toString(), parentalPin = parental.text.toString())
            val e = profileFormError(f, needsParental)
            error = e
            f.takeIf { e == null }
        }
    }
}

/** Pastilles de couleur (`.pe-colors`) : 36 dp, anneau blanc sur la couleur choisie. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ColorChoices(selected: String, onPick: (String) -> Unit) {
    SettingRow(tx("Couleur", "Colour"), first = true, stack = true) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            for (hex in PROFILE_COLORS) {
                val i = rememberLsInteraction()
                val on = hex.equals(selected, ignoreCase = true)
                Box(
                    Modifier.size(36.dp).ring(LsRings.control(), 18.dp) { if (i.state.ringVisible) 1f else 0f }
                        .clip(CircleShape).background(Color(0xFF000000 or hex.removePrefix("#").toLong(16)))
                        .border(if (on) 3.dp else 0.dp, if (on) Ls.colors.textHi else Color.Transparent, CircleShape)
                        .lsClickable(i, { onPick(hex) }, label = hex),
                )
            }
        }
    }
}

/** Profil enfant : interrupteur, âge maximal, version française seulement. */
@Composable
private fun KidOptions(form: ProfileForm, dubOnly: Boolean, onForm: (ProfileForm) -> Unit, onDub: (Boolean) -> Unit) {
    SettingsCard(null) {
        SettingRow(Strings.current.kidsProfile, tx("Catalogue limité à l’âge choisi, sans réglages ni sources.", "Catalogue limited to the chosen age, without settings or sources."), first = true) {
            SettingSwitch(form.kid, Strings.current.kidsProfile) { onForm(form.copy(kid = it)) }
        }
        if (form.kid) {
            SettingRow(tx("Âge maximal", "Maximum age")) {
                SettingSegmented(KID_AGES.map { it to tx("$it ans", "$it") }, form.kidMaxAge) { onForm(form.copy(kidMaxAge = it)) }
            }
            SettingRow(tx("Version française seulement", "Dubbed only"), tx("Pour un enfant qui ne lit pas encore les sous-titres.", "For a child who can’t read subtitles yet.")) {
                SettingSwitch(dubOnly, tx("Version française seulement", "Dubbed only"), onDub)
            }
        }
    }
}

/** Code PIN du profil (nouveau, ou retirer) et code parental quand il est exigé. */
@Composable
private fun PinFields(profile: Profile?, form: ProfileForm, pin: TextFieldState, parental: TextFieldState?, onForm: (ProfileForm) -> Unit) {
    if (form.kid) {
        if (parental != null) {
            SettingHint(tx("Un code parental protège la sortie du profil enfant.", "A parental code protects leaving the kids’ profile."))
            SettingTextField(tx("Code parental (4 chiffres)", "Parental code (4 digits)"), parental, Modifier.widthIn(max = 280.dp), kind = FieldKind.Pin)
        }
        return
    }
    SettingTextField(
        if (profile?.hasPin == true) tx("Nouveau code PIN", "New PIN code") else tx("Code PIN (facultatif)", "PIN code (optional)"),
        pin, Modifier.widthIn(max = 280.dp), kind = FieldKind.Pin,
    )
    if (profile?.hasPin == true) {
        SettingRow(tx("Retirer le code", "Remove the code"), first = true) {
            SettingSwitch(form.clearPin, tx("Retirer le code", "Remove the code")) { onForm(form.copy(clearPin = it)) }
        }
    }
}

/** Supprimer un profil : deux temps (« Supprimer », puis « Supprimer définitivement »). */
@Composable
private fun DeleteProfileRow(profile: Profile, onClose: () -> Unit) {
    val accounts = LocalAppGraph.current.accounts
    val scope = rememberCoroutineScope()
    var confirm by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    SettingRow(
        tx("Supprimer le profil", "Delete the profile"),
        if (confirm) tx("Sa bibliothèque, sa progression et ses réglages seront effacés.", "Its library, progress and settings will be erased.") else null,
        first = true,
    ) {
        SettingAction(if (confirm) tx("Supprimer définitivement", "Delete for good") else tx("Supprimer", "Delete"), {
            if (!confirm) { confirm = true; return@SettingAction }
            scope.launch {
                val r = accounts.deleteProfile(profile.id)
                if (r.isSuccess) onClose() else error = errorText(r.exceptionOrNull())
            }
        }, kind = if (confirm) LsButtonKind.Primary else LsButtonKind.Ghost)
    }
    SettingMessage(error, error = true)
}

/** « Annuler » et « Enregistrer » : [prepare] valide la saisie (null : erreur affichée), puis crée ou modifie et ferme. */
@Composable
private fun SaveButtons(profile: Profile?, owner: Boolean, main: Profile?, dubOnly: Boolean, onClose: () -> Unit, onError: (String) -> Unit, prepare: () -> ProfileForm?) {
    val accounts = LocalAppGraph.current.accounts
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        LsButton(Strings.current.cancel, onClose, kind = LsButtonKind.Ghost)
        LsButton(tx("Enregistrer", "Save"), save@{
            if (busy) return@save
            val f = prepare() ?: return@save
            busy = true
            scope.launch {
                val r = saveProfile(accounts, profile, owner, main, f, dubOnly)
                busy = false
                r.exceptionOrNull()?.let { onError(errorText(it)) } ?: onClose()
            }
        }, enabled = !busy)
    }
}

private suspend fun saveProfile(
    accounts: AccountRepository,
    profile: Profile?,
    owner: Boolean,
    main: Profile?,
    f: ProfileForm,
    dubOnly: Boolean,
): Result<Unit> = runCatching {
    if (main != null && f.parentalPin.isNotEmpty()) accounts.updateProfile(main.id, ProfileDraft(pin = f.parentalPin)).getOrThrow()
    val draft = profileDraftOf(profile, f, owner)
    val saved = when {
        profile == null -> accounts.createProfile(draft).getOrThrow()
        draft.isEmpty() -> profile
        else -> accounts.updateProfile(profile.id, draft).getOrThrow()
    }
    if (f.kid && dubOnly) accounts.savePrefs(saved.id, ProfilePrefs(langDubOnly = true)).getOrThrow()
}
