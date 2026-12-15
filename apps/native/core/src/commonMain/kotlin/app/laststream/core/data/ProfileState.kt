package app.laststream.core.data

import app.laststream.core.i18n.Strings
import app.laststream.core.i18n.UI_LANG_SETTING
import app.laststream.core.i18n.UiStrings
import app.laststream.core.model.Profile
import app.laststream.core.repo.Settings
import app.laststream.core.tmdb.LocaleContext

/**
 * Profil actif et réglages qui en découlent (langue des textes TMDB, région, langue de l'interface), partagés par les
 * dépôts. Mis à jour par l'authentification à l'ouverture d'un profil.
 */
class ProfileState(private val settings: Settings) {
    var profile: Profile? = null
        private set
    var locale: LocaleContext = localeFor(region = DEFAULT_REGION)
        private set
    val strings: UiStrings get() = Strings.current

    /** Âge maximal du profil enfant actif, null pour un adulte. */
    val kidMaxAge: Int? get() = profile?.takeIf { it.kid }?.let { it.kidMaxAge ?: 12 }

    fun activate(profile: Profile?, region: String?) {
        this.profile = profile
        locale = localeFor(region?.takeIf { it in REGIONS } ?: DEFAULT_REGION)
        val uiLang = profile?.let { settings.get(UI_LANG_KEY + "." + it.id) } ?: settings.get(UI_LANG_KEY)
        Strings.current = Strings.resolve(uiLang)
    }

    /**
     * Langue des textes TMDB (réglage de l'appareil `laststream.videolang`, français par défaut, comme `getVideoLang` du
     * web) : variante du pays (fr-CA au Canada, fr-FR sinon).
     */
    private fun localeFor(region: String): LocaleContext {
        val chosen = settings.get(VIDEO_LANG_KEY)?.takeIf { it in VIDEO_LANGS } ?: "fr"
        val country = if (chosen == "fr") (if (region == "CA") "CA" else "FR") else COUNTRY_OF[chosen] ?: "US"
        return LocaleContext(chosen, country, region, settings.get(ORIGINAL_TITLES_KEY) == "1")
    }

    companion object {
        const val DEFAULT_REGION = "FR"
        val REGIONS = setOf("FR", "CH", "BE", "CA", "LU")
        private val VIDEO_LANGS = setOf("fr", "en", "es", "de", "it")
        private val COUNTRY_OF = mapOf("en" to "US", "es" to "ES", "de" to "DE", "it" to "IT")
        const val VIDEO_LANG_KEY = "laststream.videolang"
        const val ORIGINAL_TITLES_KEY = "laststream.originalTitles"
        /** Langue d'interface choisie (`fr`, `en`), par profil (`laststream.uiLang.<id>`) ou pour l'appareil. */
        const val UI_LANG_KEY = UI_LANG_SETTING
    }
}
