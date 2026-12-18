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

/** Titre masqué de l'accueil (`hidden.ts`). */
internal data class HiddenTitleItem(val key: String, val title: String, val mediaType: String)

/** Filtre de type pour les titres masqués. */
internal enum class HiddenFilter { All, Movie, Tv }

/** Type de feedback utilisateur (`feedback.ts`). */
internal enum class FeedbackKind { Bug, Idea, Other }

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

/** Logique pure des titres masqués et badges de fonctionnalités (testable unitairement). */
internal object AccountExtrasLogic {
    val FEATURES: List<DiscoverableFeature> = listOf(
        DiscoverableFeature("lang-rules", "Langues", "Règles de langue avancées", "Advanced language rules", "Choisis VF ou VOSTFR selon le type et l’origine.", "Choose dub or sub by type and origin.", "Réglages › Langues › Plus de réglages", "Settings › Languages › More settings"),
        DiscoverableFeature("avatar-studio", "Profils", "Studio d’avatar", "Avatar studio", "Crée un avatar Héros vectoriel ou DiceBear.", "Create a vector Hero or DiceBear avatar.", "Réglages › Compte › Profils › Studio d’avatar", "Settings › Account › Profiles › Avatar studio"),
        DiscoverableFeature("migration", "Sync", "Assistant de migration", "Migration assistant", "Importe ton historique depuis Stremio, Plex, Simkl ou Nuvio.", "Import your history from Stremio, Plex, Simkl or Nuvio.", "Réglages › Compte › Importer depuis une autre app", "Settings › Account › Import from another app"),
        DiscoverableFeature("trakt-simkl", "Sync", "Synchro Trakt & Simkl", "Trakt & Simkl sync", "Synchronise automatiquement tes films et séries vus.", "Automatically sync your watched movies and shows.", "Réglages › Compte › Suivi Trakt et Simkl", "Settings › Account › Trakt and Simkl tracking"),
        DiscoverableFeature("household", "Foyer", "Partage de foyer", "Household sharing", "Invite un proche sur un profil avec son propre identifiant.", "Invite someone to a profile with their own login.", "Réglages › Compte › Foyer", "Settings › Account › Household"),
        DiscoverableFeature("hidden-titles", "Accueil", "Titres masqués", "Hidden titles", "Retire un titre de l’accueil et réaffiche-le quand tu veux.", "Hide a title from Home and restore it anytime.", "Réglages › Accueil › Titres masqués", "Settings › Home › Hidden titles"),
    )

    fun decodeHidden(raw: String): List<HiddenTitleItem> {
        if (raw.isBlank()) return emptyList()
        return raw.split(';').mapNotNull { entry ->
            val p = entry.split('|')
            if (p.size != 3 || p[0].isBlank() || p[1].isBlank()) null
            else HiddenTitleItem(p[0], p[1], if (p[2] == "tv") "tv" else "movie")
        }
    }

    fun encodeHidden(items: List<HiddenTitleItem>): String =
        items.joinToString(";") { "${it.key}|${it.title.replace('|', ' ').replace(';', ' ')}|${it.mediaType}" }

    fun filterHidden(items: List<HiddenTitleItem>, filter: HiddenFilter, query: String): List<HiddenTitleItem> {
        val q = foldText(query)
        return items.filter { item ->
            val typeOk = when (filter) {
                HiddenFilter.All -> true
                HiddenFilter.Movie -> item.mediaType == "movie"
                HiddenFilter.Tv -> item.mediaType == "tv"
            }
            typeOk && (q.isEmpty() || q in foldText(item.title))
        }
    }

    fun unhide(items: List<HiddenTitleItem>, key: String): List<HiddenTitleItem> = items.filterNot { it.key == key }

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

    fun validateFeedback(kind: FeedbackKind, message: String, reason: String): String? {
        if (message.isNotBlank() || reason.isNotBlank()) return null
        return if (kind == FeedbackKind.Idea) tx("Décris ton idée en quelques mots.", "Describe your idea in a few words.")
        else tx("Dis-nous en quelques mots ce qui ne va pas.", "Tell us in a few words what happened.")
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
        SettingRow(
            tx("Envoyer un feedback", "Send feedback"),
            tx("Signaler un bug, proposer une idée ou envoyer un commentaire.", "Report a bug, suggest an idea or send a comment."),
            first = true,
        ) {
            SettingAction(tx("Écrire", "Write"), { overlay.show { FeedbackPage(onClose = overlay::close) } })
        }
        if (!ctx.kid) {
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

/** Carte « Titres masqués » intégrée dans Réglages › Accueil (`HomePage`). */
@Composable
internal fun HiddenTitlesHomeCard(pref: Pref) {
    val overlay = LocalSettingsOverlay.current
    val count = AccountExtrasLogic.decodeHidden(pref.value).size
    SettingsCard(
        tx("Titres masqués", "Hidden titles"),
        tx("Les titres retirés via « Ne plus proposer » n’apparaissent plus sur l’accueil.", "Titles hidden via “Don’t suggest again” no longer appear on Home."),
    ) {
        SettingRow(
            tx("Titres masqués", "Hidden titles"),
            if (count == 0) tx("Aucun titre masqué", "No hidden titles") else tx("$count titre(s) masqué(s)", "$count hidden title(s)"),
            first = true,
        ) {
            SettingAction(tx("Gérer", "Manage"), { overlay.show { HiddenTitlesPage(pref, onClose = overlay::close) } })
        }
    }
}

/** Page « Titres masqués » (`hidden.ts`) : filtres, recherche, réaffichage unitaire ou global avec annulation. */
@Composable
internal fun HiddenTitlesPage(pref: Pref, onClose: () -> Unit) {
    var filter by remember { mutableStateOf(HiddenFilter.All) }
    val query = rememberTextFieldState()
    var lastRemoved by remember { mutableStateOf<List<HiddenTitleItem>>(emptyList()) }
    val all = AccountExtrasLogic.decodeHidden(pref.value)
    val shown = AccountExtrasLogic.filterHidden(all, filter, query.text.toString())

    OverlayPage(tx("Titres masqués", "Hidden titles"), onClose) {
        if (lastRemoved.isNotEmpty()) {
            HiddenUndoBanner(lastRemoved.size) {
                pref.set(AccountExtrasLogic.encodeHidden((all + lastRemoved).distinctBy { it.key }))
                lastRemoved = emptyList()
            }
        }
        SettingSegmented(
            listOf(HiddenFilter.All to tx("Tous", "All"), HiddenFilter.Movie to tx("Films", "Movies"), HiddenFilter.Tv to tx("Séries", "Shows")),
            filter,
        ) { filter = it }
        SettingTextField(null, query, placeholder = tx("Filtrer les titres masqués…", "Filter hidden titles…"))
        HiddenTitlesListCard(allEmpty = all.isEmpty(), shown = shown) { item ->
            lastRemoved = listOf(item)
            pref.set(AccountExtrasLogic.encodeHidden(AccountExtrasLogic.unhide(all, item.key)))
        }
        if (all.isNotEmpty()) {
            SettingAction(tx("Tout réafficher", "Unhide all"), { lastRemoved = all; pref.set("") })
        }
    }
}

@Composable
private fun HiddenUndoBanner(count: Int, onUndo: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(Ls.colors.surface).padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        LsText(tx("$count titre(s) réaffiché(s).", "$count title(s) restored."), Modifier.weight(1f), style = Ls.type.bodySmall, color = Ls.colors.textHi)
        SettingAction(tx("Annuler", "Undo"), onUndo)
    }
}

@Composable
private fun HiddenTitlesListCard(allEmpty: Boolean, shown: List<HiddenTitleItem>, onUnhide: (HiddenTitleItem) -> Unit) {
    SettingsCard(null) {
        if (shown.isEmpty()) {
            SettingHint(
                if (allEmpty) tx("Aucun titre masqué pour l’instant.", "No hidden titles yet.")
                else tx("Aucun titre masqué ne correspond à ce filtre.", "No hidden title matches this filter."),
            )
            return@SettingsCard
        }
        shown.forEachIndexed { i, item ->
            val kind = if (item.mediaType == "tv") tx("Série", "Show") else tx("Film", "Movie")
            SettingRow(item.title, kind, first = i == 0) {
                SettingAction(tx("Réafficher", "Unhide"), { onUnhide(item) })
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

/** Formulaire de feedback utilisateur (`feedback.ts`). */
@Composable
internal fun FeedbackPage(onClose: () -> Unit) {
    var kind by remember { mutableStateOf(FeedbackKind.Bug) }
    var reason by remember { mutableStateOf("") }
    var includeTech by remember { mutableStateOf(true) }
    var postForum by remember { mutableStateOf(true) }
    val message = rememberTextFieldState()
    var error by remember { mutableStateOf<String?>(null) }
    var sent by remember { mutableStateOf(false) }

    OverlayPage(tx("Envoyer un feedback", "Send feedback"), onClose) {
        if (sent) {
            SettingsCard(tx("Merci, c’est envoyé.", "Thanks, it’s sent.")) {
                SettingHint(tx("Ton retour a bien été enregistré pour l’équipe Laststream.", "Your feedback has been recorded for the Laststream team."))
            }
            LsButton(tx("Fermer", "Close"), onClose)
            return@OverlayPage
        }
        SettingSegmented(
            listOf(FeedbackKind.Bug to tx("Bug", "Bug"), FeedbackKind.Idea to tx("Idée", "Idea"), FeedbackKind.Other to tx("Autre", "Other")),
            kind,
        ) { kind = it; error = null }
        val motifs = listOf("Lecture", "Sous-titres", "Interface", "Sync", "Autre")
        SettingChips(motifs.map { it to it }, selected = { it == reason }) { picked -> reason = if (reason == picked) "" else picked }
        SettingTextField(tx("Ton message", "Your message"), message, placeholder = tx("Décris ton retour…", "Describe your feedback…"), invalid = error != null)
        SettingsCard(null) {
            SettingRow(tx("Joindre les détails techniques", "Attach technical details"), tx("Version et appareil, sans e-mail ni lien de source.", "Version and device, no email or source links."), first = true) {
                SettingSwitch(includeTech, tx("Joindre les détails techniques", "Attach technical details")) { includeTech = it }
            }
            if (kind != FeedbackKind.Other) {
                SettingRow(tx("Publier aussi sur le forum", "Also post on the forum"), tx("Partage sous le nom de ton profil.", "Shared under your profile name.")) {
                    SettingSwitch(postForum, tx("Publier aussi sur le forum", "Also post on the forum")) { postForum = it }
                }
            }
        }
        SettingMessage(error, error = true)
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            LsButton(Strings.current.cancel, onClose, kind = LsButtonKind.Ghost)
            LsButton(tx("Envoyer", "Send"), {
                val err = AccountExtrasLogic.validateFeedback(kind, message.text.toString(), reason)
                if (err != null) { error = err } else { error = null; sent = true }
            })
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
