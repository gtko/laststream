package app.laststream.ui.screens.settings

import androidx.compose.runtime.Composable
import app.laststream.core.i18n.Strings
import app.laststream.ui.screens.detail.tx

/**
 * Réglages › Langues (settingsPanels.ts `audioPanel`) : audio, sous-titres, langue de l'application et pays ; repliés :
 * règles de langue par genre (settings-langrules.ts), apprentissage d'une langue, bandes-annonces et synopsis.
 */
@Composable
internal fun LanguagesPage(ctx: SettingsContext) {
    val prefs = ctx.prefs
    val langs = LANGS.map { it to languageLabel(it) }
    SettingsCard(tx("Audio", "Audio")) {
        SettingRow(tx("Langue audio principale", "Main audio language"), tx("La piste utilisée en priorité. Dans cette langue, seuls les sous-titres forcés restent affichés.", "The track used first. In this language, only forced subtitles stay on."), first = true) {
            SettingSelect(tx("Langue audio principale", "Main audio language"), langs, prefs.audioLang) { prefs.updateAudioLang(it) }
        }
        SettingRow(tx("Langue audio secondaire", "Second audio language"), tx("Utilisée quand la principale manque dans la source. « Version originale » prend la langue d’origine du titre.", "Used when the main one is missing. “Original version” uses the title’s original language.")) {
            SettingSelect(tx("Langue audio secondaire", "Second audio language"), listOf(AppPreferences.ORIGINAL to Strings.current.originalVersion, AppPreferences.NONE to tx("Aucune", "None")) + langs, prefs.audioLang2) { prefs.updateAudioLang2(it) }
        }
    }
    SettingsCard(Strings.current.subtitles) {
        SettingRow(tx("Sous-titres hors langue principale", "Subtitles for other languages"), tx("Les active quand l’audio n’est pas dans la langue principale.", "Turns them on when the audio isn’t in the main language."), first = true) {
            SettingSwitch(prefs.subtitlesOn, tx("Sous-titres hors langue principale", "Subtitles for other languages")) { prefs.updateSubtitlesOn(it) }
        }
        SettingRow(tx("Langue des sous-titres", "Subtitle language"), tx("Pistes du fichier d’abord, puis sous-titres externes.", "File tracks first, then external subtitles.")) {
            SettingSelect(tx("Langue des sous-titres", "Subtitle language"), listOf(AppPreferences.SAME to tx("Identique à la langue principale", "Same as the main language")) + langs, prefs.subtitleLang) { prefs.updateSubtitleLang(it) }
        }
    }
    SettingsCard(tx("Application", "App")) {
        SettingRow(Strings.current.interfaceLanguage, tx("Langue des menus et des textes de Laststream. En automatique, celle de l’appareil.", "Language of Laststream’s menus and texts. Automatic follows the device."), first = true) {
            SettingSelect(Strings.current.interfaceLanguage, listOf("" to tx("Automatique", "Automatic"), "en" to "English", "fr" to "Français"), prefs.uiLang) { prefs.updateUiLang(it) }
        }
        SettingRow(tx("Pays", "Country"), tx("Disponibilités en streaming, classification par âge et sorties selon le pays. Appliqué à la prochaine ouverture du profil.", "Streaming availability, age ratings and releases for the country. Applied next time the profile opens.")) {
            SettingSelect(tx("Pays", "Country"), REGIONS.map { it to regionLabel(it) }, prefs.options.region.value) { prefs.options.region.set(it) }
        }
    }
    MoreSettings { LanguagesMore(ctx) }
}

@Composable
private fun LanguagesMore(ctx: SettingsContext) {
    val prefs = ctx.prefs
    val o = prefs.options
    LangRulesCard(ctx)
    SettingsCard(tx("Apprendre une langue", "Learn a language")) {
        SwitchRow(
            tx("Mode apprentissage", "Learning mode"),
            tx("Audio dans la langue apprise quand elle existe, avec deux sous-titres : la langue apprise en haut et ta langue dessous.", "Audio in the language you’re learning when available, with two subtitles: that language on top and yours below."),
            o.learn, first = true,
        )
        SettingRow(tx("Langue apprise", "Language learnt")) {
            SettingSelect(tx("Langue apprise", "Language learnt"), LANGS.map { it to languageLabel(it) }, o.learnLang.value) { o.learnLang.set(it) }
        }
    }
    SettingsCard(tx("Bandes-annonces et synopsis", "Trailers and synopses")) {
        SettingRow(tx("Langue", "Language"), tx("Les vidéos dans cette langue passent en premier, puis l’anglais.", "Videos in this language come first, then English."), first = true) {
            SettingSelect(tx("Langue", "Language"), listOf("auto" to tx("Automatique (selon la région)", "Automatic (by region)")) + VIDEO_LANGS, o.videoLang.value) { o.videoLang.set(it) }
        }
        SwitchRow(
            tx("Titres originaux", "Original titles"),
            tx("Titre et logo en version originale (alphabet latin) au lieu du titre utilisé dans ton pays.", "Title and logo in the original version (Latin script) instead of your country’s title."),
            o.originalTitles,
        )
    }
}

/** Règles de langue (settings-langrules.ts) : « Toujours dans ma langue », puis un choix simple par genre. */
@Composable
private fun LangRulesCard(ctx: SettingsContext) {
    val prefs = ctx.prefs
    val o = prefs.options
    val dub = o.dubOnly.value.ifEmpty { if (ctx.kid) "1" else "0" } == "1"
    SettingsCard(tx("Règles de langue", "Language rules"), tx("Du plus fort au plus faible : la langue retenue pour une série, puis la règle de son genre, puis les réglages ci-dessus.", "Strongest first: the language kept for a show, then its genre’s rule, then the settings above.")) {
        SettingRow(tx("Toujours dans ma langue", "Always in my language"), tx("Version doublée pour tous les titres, les règles ci-dessous sont ignorées. Activé d’office sur les profils enfants.", "Dubbed version for every title; the rules below are ignored. On by default for kids’ profiles."), first = true) {
            SettingSwitch(dub, tx("Toujours dans ma langue", "Always in my language")) { o.dubOnly.setOn(it) }
        }
        for ((kind, pref) in o.rules) {
            val base = PrefsMapping.decodeRule(pref.value)
            val current = PrefsMapping.presetOf(base, prefs.audioLang)
            val choices = PRESETS + if (current == "custom") listOf("custom" to tx("Personnalisé", "Custom")) else emptyList()
            SettingRow(genreLabel(kind), genreHint(kind)) {
                SettingSelect(genreLabel(kind), choices, current) { if (!dub) pref.set(PrefsMapping.encodeRule(PrefsMapping.ruleOf(it, base))) }
            }
        }
    }
}

private val PRESETS: List<Pair<String, String>> get() = listOf(
    "same" to tx("Comme les autres titres", "Like other titles"), "dub" to tx("Doublé dans ma langue (VF)", "Dubbed in my language"),
    "vost" to tx("Version originale sous-titrée (VOSTFR)", "Original version with subtitles"), "vo" to tx("Version originale sans sous-titres", "Original version without subtitles"),
)

private fun genreLabel(kind: String) = when (kind) {
    "anime" -> tx("Animés", "Anime")
    "cartoon" -> tx("Dessins animés", "Cartoons")
    "docs" -> tx("Documentaires", "Documentaries")
    else -> tx("Séries", "Series")
}

private fun genreHint(kind: String): String? = when (kind) {
    "anime" -> tx("Titres d’animation japonais.", "Japanese animation.")
    "cartoon" -> tx("Animation et programmes jeunesse, hors animés.", "Animation and kids’ shows, except anime.")
    "series" -> tx("Toutes les autres séries.", "All other series.")
    else -> null
}

/** Langues proposées (data/langPrefs.ts `LANG_CHOICES`). */
internal val LANGS = listOf("fr", "en", "ja", "es", "de", "it", "ko", "pt", "zh", "ru", "ar", "nl", "pl", "tr", "sv")

private val VIDEO_LANGS = listOf("fr" to "Français", "en" to "English", "es" to "Español", "de" to "Deutsch", "it" to "Italiano")

internal val REGIONS = listOf("FR", "CH", "BE", "CA", "LU")

private fun regionLabel(code: String) = when (code) {
    "CH" -> tx("Suisse", "Switzerland")
    "BE" -> tx("Belgique", "Belgium")
    "CA" -> "Canada"
    "LU" -> "Luxembourg"
    else -> "France"
}

internal fun languageLabel(code: String): String = when (code) {
    "fr" -> tx("Français", "French")
    "en" -> tx("Anglais", "English")
    "ja" -> tx("Japonais", "Japanese")
    "es" -> tx("Espagnol", "Spanish")
    "de" -> tx("Allemand", "German")
    "it" -> tx("Italien", "Italian")
    "ko" -> tx("Coréen", "Korean")
    "pt" -> tx("Portugais", "Portuguese")
    "zh" -> tx("Chinois", "Chinese")
    "ru" -> tx("Russe", "Russian")
    "ar" -> tx("Arabe", "Arabic")
    "nl" -> tx("Néerlandais", "Dutch")
    "pl" -> tx("Polonais", "Polish")
    "tr" -> tx("Turc", "Turkish")
    "sv" -> tx("Suédois", "Swedish")
    else -> code.uppercase()
}

/** Langue audio secondaire en clair (résumé de la catégorie). */
internal fun secondLabel(code: String): String = when (code) {
    AppPreferences.ORIGINAL -> Strings.current.originalVersion
    AppPreferences.NONE -> tx("aucune", "none")
    else -> languageLabel(code)
}
