package app.laststream.ui.screens.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.laststream.core.model.ProfileDraft
import app.laststream.core.model.SourceMode
import app.laststream.core.repo.AccountRepository
import app.laststream.core.repo.SensitiveScenes
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.auth.errorText
import app.laststream.ui.screens.detail.tx
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/** Genres proposés à l'exclusion (data/homeFilters.ts `GENRE_OPTIONS`) : libellé et identifiants TMDB (film, série). */
internal val GENRE_OPTIONS: List<Pair<List<String>, Pair<String, String>>> = listOf(
    listOf("28", "10759") to ("Action" to "Action"), listOf("12") to ("Aventure" to "Adventure"), listOf("16") to ("Animation" to "Animation"),
    listOf("anime") to ("Anime" to "Anime"), listOf("35") to ("Comédie" to "Comedy"), listOf("80") to ("Crime" to "Crime"),
    listOf("99") to ("Documentaire" to "Documentary"), listOf("18") to ("Drame" to "Drama"), listOf("10751") to ("Familial" to "Family"),
    listOf("10762") to ("Enfants" to "Kids"), listOf("14") to ("Fantastique" to "Fantasy"), listOf("36") to ("Histoire" to "History"),
    listOf("27") to ("Horreur" to "Horror"), listOf("10402") to ("Musique" to "Music"), listOf("9648") to ("Mystère" to "Mystery"),
    listOf("10749") to ("Romance" to "Romance"), listOf("878", "10765") to ("Science-fiction" to "Science fiction"),
    listOf("10752", "10768") to ("Guerre et politique" to "War and politics"), listOf("53") to ("Thriller" to "Thriller"),
    listOf("37") to ("Western" to "Western"), listOf("10770") to ("Téléfilm" to "TV movie"), listOf("10766") to ("Feuilleton" to "Soap"),
    listOf("telenovela") to ("Télénovelas" to "Telenovelas"), listOf("10767") to ("Talk-show" to "Talk show"), listOf("10764") to ("Téléréalité" to "Reality"),
)

/** Réglages › Accueil (homeprefs.ts) : ce qui n'est plus proposé, médiathèque seule, genres à ne jamais proposer. Absent d'un profil enfant. */
@Composable
internal fun HomePage(o: ProfileOptions) {
    val sources = LocalAppGraph.current.sourceList
    val ownedOnly by sources.ownedOnly.collectAsState()
    val mode by sources.mode.collectAsState()
    val scope = rememberCoroutineScope()
    val banned = PrefsMapping.genresOf(o.homeGenres.value).toSet()
    val count = GENRE_OPTIONS.count { (ids, _) -> ids.any { it in banned } }
    SettingsCard(null) {
        SettingHint(tx("Les films déjà vus ne sont plus proposés sur l’accueil. Ils restent dans la bibliothèque, la recherche et la fiche.", "Movies you’ve watched are no longer suggested on the home page. They stay in the library, search and title page."))
    }
    SettingsCard(null) {
        val open = mode == SourceMode.Open
        val label = tx("Seulement ce que je possède", "Only what I own")
        val desc = if (open) {
            tx("Une extension Stremio est active : tout le catalogue reste affiché. Sans extension, l’accueil ne montre que les films et séries de ta médiathèque (Plex, Jellyfin…).", "A Stremio add-on is active: the whole catalogue stays visible. Without add-ons, the home page only shows titles from your media library (Plex, Jellyfin…).")
        } else {
            tx("L’accueil ne montre que les films et séries présents dans ta médiathèque (Plex, Jellyfin…).", "The home page only shows films and shows from your media library (Plex, Jellyfin…).")
        }
        SettingRow(label, desc, first = true) {
            SettingSwitch(ownedOnly, label) { on -> scope.launch { sources.setOwnedOnly(on) } }
        }
    }
    SettingsCard(tx("Genres à ne jamais proposer", "Genres never to suggest"), tx("Les titres de ces genres sortent de l’accueil (films et séries).", "Titles of these genres leave the home page (movies and shows).")) {
        Row(Modifier.padding(vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            SettingValue(if (count == 0) tx("Aucun genre exclu", "No genre excluded") else tx("$count genre(s) exclu(s)", "$count genre(s) excluded"))
            SettingAction(tx("Tout réinitialiser", "Reset all"), { o.homeGenres.set("") }, enabled = count > 0)
        }
        val options = GENRE_OPTIONS.map { (ids, label) -> ids.joinToString(",") to tx(label.first, label.second) }
        SettingChips(options, selected = { key -> key.split(',').any { it in banned } }) { key ->
            val ids = key.split(',')
            o.homeGenres.set(PrefsMapping.toggleGenres(o.homeGenres.value, ids, banned = ids.none { it in banned }))
        }
    }
    HiddenTitlesHomeCard()
}

/** Réglages › Famille (settings.ts `familyPanel`) : code parental à définir, puis les scènes sensibles à masquer. */
@Composable
internal fun FamilyPage(ctx: SettingsContext) {
    val profiles = ctx.account?.profiles.orEmpty()
    val main = profiles.firstOrNull { it.isMain }
    if (ctx.owner && !ctx.kid && main != null) ParentalCard(main.id, main.hasPin, profiles.any { it.kid })
    SensitiveCard(ctx.prefs.options)
}

@Composable
private fun ParentalCard(mainId: String, hasPin: Boolean, hasKid: Boolean) {
    val accounts = LocalAppGraph.current.accounts
    val scope = rememberCoroutineScope()
    val pin = rememberTextFieldState()
    var msg by remember { mutableStateOf<Pair<String, Boolean>?>(null) }
    val title = if (hasPin) tx("Code parental", "Parental code") else tx("Définis un code parental", "Set a parental code")
    val hint = when {
        hasPin -> tx("Le code à 4 chiffres du profil principal est demandé pour sortir d’un profil enfant et changer de profil. Saisis-en un nouveau pour le changer.", "The main profile’s 4-digit code is asked to leave a kids’ profile and switch profiles. Type a new one to change it.")
        hasKid -> tx("Un profil enfant existe, mais rien n’empêche de le quitter. Choisis un code à 4 chiffres : il sera demandé pour sortir d’un profil enfant, changer de profil ou ouvrir les réglages.", "A kids’ profile exists, but nothing stops leaving it. Choose a 4-digit code: it will be asked to leave a kids’ profile, switch profiles or open settings.")
        else -> tx("Facultatif. Ce code à 4 chiffres protégera les profils enfants que tu crées.", "Optional. This 4-digit code will protect the kids’ profiles you create.")
    }
    SettingsCard(title) {
        Column(Modifier.padding(vertical = 10.dp).widthIn(max = 420.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            SettingHint(hint)
            SettingTextField(tx("Code parental (4 chiffres)", "Parental code (4 digits)"), pin, kind = FieldKind.Pin, invalid = msg?.second == true)
            msg?.let { SettingMessage(it.first, it.second) }
            SettingAction(tx("Définir le code", "Set the code"), {
                scope.launch {
                    msg = saveParentalPin(accounts, mainId, pin.text.toString())
                    if (msg?.second == false) pin.clearText()
                }
            }, kind = LsButtonKind.Primary)
        }
    }
}

/** Enregistre le code parental du profil principal ; message à afficher (texte, erreur ?). */
internal suspend fun saveParentalPin(accounts: AccountRepository, mainId: String, code: String): Pair<String, Boolean> {
    if (!Regex("^\\d{4}$").matches(code)) return tx("Le code PIN compte 4 chiffres.", "The PIN has 4 digits.") to true
    val r = accounts.updateProfile(mainId, ProfileDraft(pin = code))
    return if (r.isSuccess) tx("Code parental enregistré.", "Parental code saved.") to false else errorText(r.exceptionOrNull()) to true
}

/** Scènes sensibles (settingsPanels.ts `sensitiveCard`) : une catégorie à la fois, propre au profil ; flouter ou cacher. */
@Composable
private fun SensitiveCard(o: ProfileOptions) {
    val scenes = LocalAppGraph.current.sensitive
    val (cats, mode) = PrefsMapping.sensitiveOf(o.sensitive.value)
    val status = sensitivePreparation(scenes, cats.isNotEmpty())
    SettingsCard(tx("Scènes sensibles", "Sensitive scenes"), sensitiveHint(scenes)) {
        PrefsMapping.SENSITIVE_CATEGORIES.forEachIndexed { i, c ->
            val (label, desc) = sensitiveLabel(c)
            SettingRow(label, desc, first = i == 0) {
                SettingSwitch(c in cats, label) { on -> o.sensitive.set(PrefsMapping.sensitiveJson(if (on) cats + c else cats - c, mode)) }
            }
        }
        SettingRow(tx("Masquage", "Masking"), tx("Flouter garde les couleurs et les formes ; cacher remplace l’image par du noir.", "Blur keeps colours and shapes; hide replaces the picture with black.")) {
            SettingSelect(tx("Masquage", "Masking"), listOf("blur" to tx("Flouter", "Blur"), "hide" to tx("Cacher", "Hide")), mode) { o.sensitive.set(PrefsMapping.sensitiveJson(cats, it)) }
        }
        status?.let { SettingMessage(it.first, it.second) }
    }
}

/** Modèle téléchargé dès le premier choix, pour que la prochaine lecture soit protégée sans attendre ; message d'avancement. */
@Composable
private fun sensitivePreparation(scenes: SensitiveScenes, active: Boolean): Pair<String, Boolean>? {
    var status by remember { mutableStateOf<Pair<String, Boolean>?>(null) }
    LaunchedEffect(active) {
        status = null
        if (!active || !scenes.supported) return@LaunchedEffect
        status = runCatching {
            scenes.prepare { done, total -> status = tx("Préparation de l’analyse : ${done * 100 / total} %", "Preparing the analysis: ${done * 100 / total}%") to false }
            scenes.close()
        }.fold(
            { tx("Prêt : les scènes choisies seront masquées pendant la lecture.", "Ready: the chosen scenes will be hidden during playback.") to false },
            { e ->
                if (e is CancellationException) throw e
                tx("L’analyse n’a pas pu être préparée. Vérifie la connexion ; un nouvel essai aura lieu à la prochaine lecture.", "The analysis could not be prepared. Check the connection; it will be tried again at the next playback.") to true
            },
        )
    }
    return status
}

private fun sensitiveHint(scenes: SensitiveScenes): String = if (scenes.supported) {
    val mb = scenes.downloadBytes / 1_000_000
    tx(
        "Pendant la lecture, l’image est analysée sur cet appareil et masquée quand une scène choisie apparaît. Rien n’est envoyé. Le premier choix télécharge environ $mb Mo. Aucune analyse n’est parfaite : une scène peut lui échapper.",
        "During playback, the picture is analysed on this device and hidden when a chosen scene appears. Nothing is sent. The first choice downloads about $mb MB. No analysis is perfect: a scene can slip through.",
    )
} else {
    tx(
        "Cet appareil ne peut pas analyser l’image : aucune scène n’y sera masquée. Tes choix sont gardés pour tes autres appareils.",
        "This device cannot analyse the picture: no scene will be hidden here. Your choices are kept for your other devices.",
    )
}

private fun sensitiveLabel(c: String): Pair<String, String> = when (c) {
    "nudity" -> tx("Nudité", "Nudity") to tx("Corps nus, scènes de sexe.", "Naked bodies, sex scenes.")
    "suggestive" -> tx("Scènes suggestives", "Suggestive scenes") to tx("Sous-vêtements, maillots, scènes de lit sans nudité.", "Underwear, swimsuits, bed scenes without nudity.")
    "blood" -> tx("Sang et blessures", "Blood and injuries") to tx("Plaies, sang, scènes gore.", "Wounds, blood, gore.")
    else -> tx("Monstres", "Monsters") to tx("Créatures et visages effrayants.", "Scary creatures and faces.")
}
