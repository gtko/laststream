package app.laststream.ui.screens.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.Profile
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsText
import app.laststream.ui.design.onBackKey
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.auth.errorText
import app.laststream.ui.screens.auth.profileColor
import app.laststream.ui.screens.detail.tx
import kotlinx.coroutines.launch

/**
 * Réglages › Compte (settings.ts `accountPanel`) : compte et profil actif (changer de profil, déconnexion, suppression du
 * compte), profils du compte (créer, modifier, avatar, supprimer), Trakt / Simkl, invitations au foyer.
 */
@Composable
internal fun AccountPage(ctx: SettingsContext) {
    val graph = LocalAppGraph.current
    val scope = rememberCoroutineScope()
    val overlay = LocalSettingsOverlay.current
    val s = Strings.current
    val profile = ctx.profile
    SettingsCard(tx("Compte et profils", "Account and profiles")) {
        SettingRow(tx("Connecté en tant que", "Signed in as"), first = true) { SettingValue(ctx.account?.email ?: "—") }
        SettingRow(tx("Profil actif", "Active profile"), if (profile?.kid == true) s.kidsProfile else null) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                ProfileAvatar(profile, 36.dp)
                SettingValue(profile?.name ?: "—")
                if (ctx.account?.locked != true) SettingAction(s.switchProfile, { scope.launch { graph.auth.leaveProfile() } })
            }
        }
        SettingRow(tx("Session", "Session"), tx("Ferme la session sur cet appareil. Ta bibliothèque reste sur ton compte.", "Ends the session on this device. Your library stays on your account.")) {
            LsButton(s.signOut, { scope.launch { graph.auth.signOut() } }, kind = LsButtonKind.Outline, size = LsButtonSize.Small, icon = LsIcons.Logout)
        }
        if (ctx.owner) SettingRow(tx("Supprimer le compte", "Delete the account"), tx("Efface le compte, ses profils et toutes leurs données.", "Erases the account, its profiles and all their data.")) {
            SettingAction(tx("Supprimer", "Delete"), { overlay.show { DeleteAccountPage(onClose = overlay::close) } })
        }
    }
    ProfilesCard(ctx)
    SyncCard(profile?.id)
    if (ctx.owner) ReferralCard()
    if (ctx.owner) HouseholdCard(ctx.account?.profiles.orEmpty())
}

/** Profils du compte : le principal les gère tous ; un autre profil modifie seulement son apparence. */
@Composable
private fun ProfilesCard(ctx: SettingsContext) {
    val overlay = LocalSettingsOverlay.current
    val profiles = if (ctx.owner) ctx.account?.profiles.orEmpty() else listOfNotNull(ctx.profile)
    SettingsCard(Strings.current.profiles, if (ctx.owner) tx("Jusqu’à 5 profils, chacun avec sa bibliothèque, sa progression et ses réglages.", "Up to 5 profiles, each with its own library, progress and settings.") else null) {
        profiles.forEachIndexed { i, p ->
            SettingRow(p.name, profileLine(p), first = i == 0) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    ProfileAvatar(p, 40.dp)
                    SettingAction(tx("Modifier", "Edit"), { overlay.show { ProfileEditor(p, ctx.owner, ctx.main, onClose = overlay::close) } })
                }
            }
        }
        if (ctx.owner && profiles.size < MAX_PROFILES) Box(Modifier.padding(top = 12.dp)) {
            LsButton(Strings.current.addProfile, { overlay.show { ProfileEditor(null, ctx.owner, ctx.main, onClose = overlay::close) } }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small, icon = LsIcons.Plus)
        }
    }
}

private const val MAX_PROFILES = 5

private fun profileLine(p: Profile): String = listOfNotNull(
    if (p.isMain) tx("Profil principal", "Main profile") else null,
    if (p.kid) tx("Enfant, jusqu’à ${p.kidMaxAge ?: 12} ans", "Kid, up to ${p.kidMaxAge ?: 12}") else null,
    if (p.hasPin) tx("Code PIN", "PIN code") else null,
).joinToString(" · ").ifEmpty { tx("Profil adulte", "Adult profile") }

/** Avatar d'un profil : vignette de la collection, sinon l'initiale sur sa couleur. */
@Composable
internal fun ProfileAvatar(p: Profile?, size: Dp) {
    val shape = RoundedCornerShape(size * 12f / 44f)
    Box(Modifier.size(size).clip(shape).background(profileColor(p)), contentAlignment = Alignment.Center) {
        val url = p?.avatarUrl
        if (url != null) LsImage(url, null, Modifier.size(size))
        else LsText(p?.name?.trim()?.take(1)?.uppercase()?.ifEmpty { "?" } ?: "?", style = Ls.type.button, color = Ls.colors.textHi, maxLines = 1)
    }
}

/** Suppression du compte (account-delete.ts) : mot de passe exigé, puis retour à la connexion. */
@Composable
internal fun DeleteAccountPage(onClose: () -> Unit) {
    val accounts = LocalAppGraph.current.accounts
    val scope = rememberCoroutineScope()
    val password = rememberTextFieldState()
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    OverlayPage(tx("Supprimer le compte", "Delete the account"), onClose) {
        SettingHint(tx("Le compte, tous ses profils, leur bibliothèque, leur progression et leurs réglages sont effacés définitivement. L’abonnement de soutien s’arrête.", "The account, all its profiles, their library, progress and settings are erased for good. The support subscription stops."))
        SettingTextField(Strings.current.password, password, kind = FieldKind.Password, invalid = error != null)
        SettingMessage(error, error = true)
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            LsButton(Strings.current.cancel, onClose, kind = LsButtonKind.Ghost)
            LsButton(tx("Supprimer définitivement", "Delete for good"), {
                if (password.text.isEmpty()) { error = tx("Saisis ton mot de passe.", "Type your password."); return@LsButton }
                busy = true
                scope.launch {
                    val r = accounts.deleteAccount(password.text.toString())
                    busy = false
                    r.exceptionOrNull()?.let { error = errorText(it) }
                }
            }, enabled = !busy)
        }
    }
}

/** Page plein écran par-dessus les Réglages : retour, titre, contenu limité à 640 dp. Retour ou Échap ferme. */
@Composable
internal fun OverlayPage(title: String, onClose: () -> Unit, content: @Composable () -> Unit) {
    val metrics = Ls.metrics
    Column(
        Modifier.fillMaxSize().onBackKey { onClose() }
            .verticalScroll(rememberScrollState())
            .padding(start = metrics.gutter, end = metrics.gutter, top = if (metrics.isMobile) 12.dp else 40.dp, bottom = 80.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        app.laststream.ui.design.LsRoundButton(LsIcons.Back, onClose, Strings.current.back)
        LsText(title, style = Ls.type.pageTitle.copy(fontSize = if (metrics.isMobile) 28.sp else 36.sp))
        Column(Modifier.widthIn(max = 640.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(16.dp)) { content() }
    }
}
