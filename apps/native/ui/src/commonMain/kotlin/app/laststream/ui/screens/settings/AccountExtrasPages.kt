package app.laststream.ui.screens.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.auth.errorText
import app.laststream.ui.screens.detail.tx
import kotlinx.coroutines.launch

/** Filtre de la page Nouveautés / Découvrir (`featuresPage.ts`). */
internal enum class FeatureDiscoveryFilter { All, Todo, Done }

/** Entrée du catalogue de fonctionnalités découvrables. */
internal data class DiscoverableFeature(
    val id: String,
    val group: String,
    val titleFr: String,
    val titleEn: String,
    val descFr: String,
    val descEn: String,
    val howFr: String,
    val howEn: String,
)

/** Logique pure des badges de fonctionnalités (testable unitairement). */
internal object AccountExtrasLogic {
    val FEATURES: List<DiscoverableFeature> = listOf(
        DiscoverableFeature("lang-rules", "Langues", "Règles de langue avancées", "Advanced language rules", "Choisis VF ou VOSTFR selon le type et l’origine.", "Choose dub or sub by type and origin.", "Réglages › Langues › Plus de réglages", "Settings › Languages › More settings"),
        DiscoverableFeature("avatar-studio", "Profils", "Studio d’avatar", "Avatar studio", "Crée un avatar Héros vectoriel ou DiceBear.", "Create a vector Hero or DiceBear avatar.", "Réglages › Compte › Profils › Studio d’avatar", "Settings › Account › Profiles › Avatar studio"),
        DiscoverableFeature("migration", "Sync", "Assistant de migration", "Migration assistant", "Importe ton historique depuis Stremio, Simkl ou Nuvio.", "Import your history from Stremio, Simkl or Nuvio.", "Réglages › Compte › Importer depuis une autre app", "Settings › Account › Import from another app"),
        DiscoverableFeature("trakt-simkl", "Sync", "Synchro Trakt & Simkl", "Trakt & Simkl sync", "Synchronise automatiquement tes films et séries vus.", "Automatically sync your watched movies and shows.", "Réglages › Compte › Suivi Trakt et Simkl", "Settings › Account › Trakt and Simkl tracking"),
        DiscoverableFeature("household", "Foyer", "Partage de foyer", "Household sharing", "Invite un proche sur un profil avec son propre identifiant.", "Invite someone to a profile with their own login.", "Réglages › Compte › Foyer", "Settings › Account › Household"),
        DiscoverableFeature("hidden-titles", "Accueil", "Titres masqués", "Hidden titles", "Retire un titre de l’accueil et réaffiche-le quand tu veux.", "Hide a title from Home and restore it anytime.", "Réglages › Accueil › Titres masqués", "Settings › Home › Hidden titles"),
    )

    fun decodeBadges(raw: String): Set<String> = raw.split(',').map { it.trim() }.filter { it.isNotEmpty() }.toSet()

    fun encodeBadges(ids: Set<String>): String = ids.sorted().joinToString(",")

    fun toggleBadge(ids: Set<String>, id: String): Set<String> = if (id in ids) ids - id else ids + id

    fun progressPct(badges: Set<String>): Int {
        val total = FEATURES.size
        val done = FEATURES.count { it.id in badges }
        return if (total == 0) 0 else (done * 100) / total
    }

    fun filterFeatures(badges: Set<String>, filter: FeatureDiscoveryFilter): List<DiscoverableFeature> = when (filter) {
        FeatureDiscoveryFilter.All -> FEATURES
        FeatureDiscoveryFilter.Todo -> FEATURES.filter { it.id !in badges }
        FeatureDiscoveryFilter.Done -> FEATURES.filter { it.id in badges }
    }

    fun validateDeleteConfirmation(password: String, confirmWord: String, requireWord: Boolean): String? = when {
        password.isEmpty() -> tx("Saisis ton mot de passe.", "Type your password.")
        requireWord && !confirmWord.trim().equals("SUPPRIMER", ignoreCase = true) && !confirmWord.trim().equals("DELETE", ignoreCase = true) ->
            tx("Tape SUPPRIMER pour confirmer.", "Type DELETE to confirm.")
        else -> null
    }
}

/** Carte « Feedback et nouveautés » affichée dans Réglages › Compte. */
@Composable
internal fun AccountExtrasCard(ctx: SettingsContext) {
    val overlay = LocalSettingsOverlay.current
    val badges = AccountExtrasLogic.decodeBadges(ctx.prefs.options.discoveredFeatures.value)
    val pct = AccountExtrasLogic.progressPct(badges)
    SettingsCard(
        tx("Découvrir et améliorer Laststream", "Discover and improve Laststream"),
        tx("Partage un retour avec l’équipe ou explore toutes les fonctionnalités disponibles.", "Share feedback with the team or explore all available features."),
    ) {
        if (!ctx.kid) {
            SettingRow(
                tx("Envoyer un feedback", "Send feedback"),
                tx("Signaler un bug ou proposer une idée à l’équipe, sur le forum.", "Report a bug or suggest an idea to the team, on the forum."),
                first = true,
            ) {
                SettingAction(tx("Écrire", "Write"), { overlay.show { FeedbackPage(onClose = overlay::close) } })
            }
            SettingRow(
                tx("Nouveautés et fonctionnalités", "What’s new & features"),
                tx("$pct % des fonctionnalités découvertes (${badges.size}/${AccountExtrasLogic.FEATURES.size}).", "$pct% of features discovered (${badges.size}/${AccountExtrasLogic.FEATURES.size})."),
            ) {
                SettingAction(
                    tx("Découvrir", "Explore"),
                    { overlay.show { FeaturesDiscoveryPage(ctx.prefs.options.discoveredFeatures, onClose = overlay::close) } },
                    kind = LsButtonKind.Primary,
                )
            }
        }
    }
}

/** Dialogue de suppression de compte avec confirmation sécurisée (`account-delete.ts`). */
@Composable
internal fun SecureDeleteAccountPage(onClose: () -> Unit, requireConfirmWord: Boolean = false) {
    val accounts = LocalAppGraph.current.accounts
    val scope = rememberCoroutineScope()
    val password = rememberTextFieldState()
    val confirmWord = rememberTextFieldState()
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }

    OverlayPage(tx("Supprimer le compte", "Delete the account"), onClose) {
        SettingHint(
            tx(
                "Le compte, tous ses profils, leur bibliothèque, leur progression et leurs réglages sont effacés définitivement. L’abonnement de soutien s’arrête.",
                "The account, all its profiles, their library, progress and settings are erased for good. The support subscription stops.",
            ),
        )
        SettingTextField(Strings.current.password, password, kind = FieldKind.Password, invalid = error != null)
        if (requireConfirmWord) {
            SettingTextField(tx("Tape SUPPRIMER pour confirmer", "Type DELETE to confirm"), confirmWord, invalid = error != null)
        }
        SettingMessage(error, error = true)
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            LsButton(Strings.current.cancel, onClose, kind = LsButtonKind.Ghost)
            LsButton(tx("Supprimer définitivement", "Delete for good"), {
                val err = AccountExtrasLogic.validateDeleteConfirmation(password.text.toString(), confirmWord.text.toString(), requireConfirmWord)
                if (err != null) { error = err; return@LsButton }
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

/** Page « Nouveautés / Découvrir les fonctionnalités » (`featuresPage.ts`). */
@Composable
internal fun FeaturesDiscoveryPage(badgesPref: Pref, onClose: () -> Unit) {
    var filter by remember { mutableStateOf(FeatureDiscoveryFilter.All) }
    val badges = AccountExtrasLogic.decodeBadges(badgesPref.value)
    val shown = AccountExtrasLogic.filterFeatures(badges, filter)
    val pct = AccountExtrasLogic.progressPct(badges)

    OverlayPage(tx("Ce que Laststream sait faire", "What Laststream can do"), onClose) {
        SettingsCard(tx("Progression · $pct %", "Progress · $pct%")) {
            SettingHint(tx("${badges.size} / ${AccountExtrasLogic.FEATURES.size} fonctionnalités découvertes.", "${badges.size} / ${AccountExtrasLogic.FEATURES.size} features discovered."))
        }
        SettingSegmented(
            listOf(FeatureDiscoveryFilter.All to tx("Toutes", "All"), FeatureDiscoveryFilter.Todo to tx("À découvrir", "To discover"), FeatureDiscoveryFilter.Done to tx("Débloquées", "Unlocked")),
            filter,
        ) { filter = it }
        FeaturesListCard(shown, badges) { id ->
            badgesPref.set(AccountExtrasLogic.encodeBadges(AccountExtrasLogic.toggleBadge(badges, id)))
        }
    }
}

@Composable
private fun FeaturesListCard(shown: List<DiscoverableFeature>, badges: Set<String>, onToggle: (String) -> Unit) {
    SettingsCard(null) {
        if (shown.isEmpty()) {
            SettingHint(tx("Aucune fonctionnalité dans cette vue.", "No feature in this view."))
            return@SettingsCard
        }
        shown.forEachIndexed { i, feat ->
            val unlocked = feat.id in badges
            val desc = tx(feat.descFr, feat.descEn) + " · " + tx(feat.howFr, feat.howEn)
            SettingRow(tx(feat.titleFr, feat.titleEn), desc, first = i == 0) {
                SettingAction(
                    if (unlocked) tx("Débloqué ✓", "Unlocked ✓") else tx("Marquer découvert", "Mark discovered"),
                    { onToggle(feat.id) },
                    kind = if (unlocked) LsButtonKind.Ghost else LsButtonKind.Primary,
                )
            }
        }
    }
}
