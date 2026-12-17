package app.laststream.ui.screens.settings

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.laststream.core.repo.Settings

/**
 * Réglage observable (texte ; interrupteurs en `1` / `0`) gardé dans [Settings] : par profil (`<clé>.<idProfil>`, repli
 * sur la clé de l'appareil) quand [perProfile], sinon pour l'appareil. Un changement d'un réglage du profil appelle
 * [onChange] (envoi au compte).
 */
@Stable
class Pref internal constructor(
    private val settings: Settings,
    val key: String,
    val default: String,
    val perProfile: Boolean,
    private val onChange: () -> Unit,
) {
    var value: String by mutableStateOf(default)
        private set
    private var profileId: String? = null

    val on: Boolean get() = value == "1"

    fun load(profileId: String?) {
        this.profileId = profileId
        val pid = profileId.takeIf { perProfile }
        value = (pid?.let { settings.get("$key.$it") } ?: settings.get(key)) ?: default
    }

    /** Enregistre (et prévient le compte pour un réglage du profil). */
    fun set(v: String) {
        write(v)
        if (perProfile) onChange()
    }

    fun setOn(v: Boolean) = set(if (v) "1" else "0")

    /** Valeur venue du compte : enregistrée sans renvoi. null : retour à la valeur par défaut. */
    fun receive(v: String?) {
        if (v == null) {
            value = default
            settings.set(storageKey(), null)
        } else write(v)
    }

    private fun write(v: String) {
        value = v
        settings.set(storageKey(), v)
    }

    private fun storageKey() = profileId?.takeIf { perProfile }?.let { "$key.$it" } ?: key
}

/**
 * Réglages ajoutés par la refonte complète (Lecture, Langues, Accueil, Famille, Cet appareil), mêmes clés locales que le
 * web (`laststream.*`). Les réglages du profil partent au compte ; ceux de l'appareil restent sur l'appareil.
 */
@Stable
class ProfileOptions(private val settings: Settings, private val onChange: () -> Unit) {
    private val all = mutableListOf<Pref>()
    private fun profile(key: String, default: String) = Pref(settings, key, default, true, onChange).also { all += it }
    private fun device(key: String, default: String) = Pref(settings, key, default, false, onChange).also { all += it }

    // Lecture (profil)
    val skipIntro = profile("laststream.skipIntro", "0")
    val skipRecap = profile("laststream.skipRecap", "0")
    val lateNight = profile("laststream.lateNight", "1")
    val skipFiller = profile("laststream.skipFiller", "0")
    val hideSpoilers = profile("laststream.hideSpoilers", "0")
    /** Vide : défaut du profil (coupé pour un enfant). */
    val trailerAutoplay = profile("laststream.trailerAutoplay", "")
    val bandwidth = profile("laststream.bandwidth", "auto")

    // Lecture (appareil)
    val maxResolution = device("laststream.maxResolution", "auto")
    val bufferLevel = device("laststream.bufferLevel", "standard")
    val ambient = device("laststream.ambient", "1")

    // Langues
    val learn = profile("laststream.learn", "0")
    val learnLang = profile("laststream.learnLang", "en")
    val ruleAnime = profile("laststream.rule.anime", PrefsMapping.encodeRule(PrefsMapping.DEFAULT_LANG.anime))
    val ruleCartoon = profile("laststream.rule.cartoon", PrefsMapping.encodeRule(PrefsMapping.DEFAULT_LANG.cartoon))
    val ruleDocs = profile("laststream.rule.docs", PrefsMapping.encodeRule(PrefsMapping.DEFAULT_LANG.docs))
    val ruleSeries = profile("laststream.rule.series", PrefsMapping.encodeRule(PrefsMapping.DEFAULT_LANG.series))
    /** Règles conditionnelles avancées par type et origine (`LangRulesEngine.encode`). */
    val customLangRules = profile("laststream.langRules.custom", "")
    /** « Toujours dans ma langue » : vide = défaut du profil (activé pour un enfant). */
    val dubOnly = profile("laststream.dubOnly", "")
    val region = profile("laststream.region", "FR")
    /** Mêmes clés que `ProfileState` (core) : langue des textes TMDB et titres originaux, relus à l'ouverture du profil. */
    val videoLang = device("laststream.videolang", "auto")
    val originalTitles = device("laststream.originalTitles", "0")

    // Apparence : préréglage d'accent du web (`laststream`, `stremio`, `teal`, `amber`, `custom`).
    val themeId = profile("laststream.themeId", "laststream")

    // Accueil et Famille (profil)
    /** Genres exclus de l'accueil, séparés par des virgules (identifiants TMDB, `anime`, `telenovela`). */
    val homeGenres = profile("laststream.homeGenres", "")
    /** Titres masqués de l'accueil (`key|title|mediaType` séparés par `;`). */
    val hiddenTitles = profile("laststream.hiddenTitles", "")
    /** Fonctionnalités découvertes / badges (`id` séparés par `,`). */
    val discoveredFeatures = profile("laststream.features.badges", "")
    /** Scènes sensibles : JSON du web (`{"categories":[…],"mode":"blur"}`), vide = rien n'est flouté. */
    val sensitive = profile("laststream.sensitive", "")

    // Cet appareil
    val perfMode = device("laststream.perf", "auto")
    val peekVideo = device("laststream.peekVideo", "0")
    val desktopEngine = device("laststream.desktopEngine", "auto")

    val rules: List<Pair<String, Pref>> get() = listOf("anime" to ruleAnime, "cartoon" to ruleCartoon, "docs" to ruleDocs, "series" to ruleSeries)

    fun load(profileId: String?) = all.forEach { it.load(profileId) }
}
