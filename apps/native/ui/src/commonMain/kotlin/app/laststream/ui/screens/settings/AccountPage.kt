package app.laststream.ui.screens.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.laststream.core.repo.AuthState
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.Profile
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsText
import app.laststream.ui.design.onBackKey
import app.laststream.ui.nav.LocalAppGraph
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
    MigrationEntryCard()
    if (ctx.owner) ReferralCard()
    if (ctx.owner) HouseholdCard(ctx.account?.profiles.orEmpty())
    AccountExtrasCard(ctx)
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

/** Avatar d'un profil : vignette de la collection, héros vectoriel, DiceBear ou initiale sur sa couleur. */
@Composable
internal fun ProfileAvatar(p: Profile?, size: Dp) {
    app.laststream.ui.design.LsAvatar(
        name = p?.name.orEmpty(),
        color = profileColor(p),
        size = size,
        avatarUrl = p?.avatarUrl ?: p?.avatar,
    )
}

/** Suppression du compte (account-delete.ts) : mot de passe exigé, puis retour à la connexion. */
@Composable
internal fun DeleteAccountPage(onClose: () -> Unit) {
    SecureDeleteAccountPage(onClose = onClose, requireConfirmWord = false)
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

/** Route autonome « Fonctions et badges » (`#/fonctions`, ouverte depuis le menu du profil du rail). */
@Composable
internal fun FeaturesRouteScreen(onClose: () -> Unit) {
    val auth by LocalAppGraph.current.auth.state.collectAsState()
    val pid = (auth as? AuthState.SignedIn)?.profile?.id
    val prefs = rememberAppPreferences()
    LaunchedEffect(pid) { if (prefs.profileId != pid) prefs.load(pid) }
    Box(Modifier.fillMaxSize().background(Ls.colors.bg)) {
        FeaturesDiscoveryPage(prefs.options.discoveredFeatures, onClose = onClose)
    }
}

/** Route autonome « Envoyer un feedback » (ouverte depuis le menu du profil du rail). */
@Composable
internal fun FeedbackRouteScreen(onClose: () -> Unit) {
    Box(Modifier.fillMaxSize().background(Ls.colors.bg)) {
        FeedbackPage(onClose = onClose)
    }
}
