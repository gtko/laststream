package app.laststream.ui.screens.settings

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import app.laststream.core.i18n.UI_LANG_SETTING
import app.laststream.core.i18n.Strings
import app.laststream.core.repo.Settings
import app.laststream.ui.design.LsPalettes
import app.laststream.ui.design.LsTvWidth
import app.laststream.ui.nav.LocalAppGraph

/**
 * Réglages de l'interface et de la lecture, persistés dans [Settings] et observables par Compose : la coque lit
 * [paletteId], [accent], [tvWidth] et [uiLang] pour `LsTheme` ; le lecteur lit les langues et le mode de lancement.
 * Clés par profil (`….<idProfil>`) pour ce qui suit le profil, comme le web (thème du profil, langues).
 */
@Stable
class AppPreferences(private val settings: Settings) {
    /** Profil auquel s'appliquent les réglages par profil (null : appareil). */
    var profileId: String? by mutableStateOf(null)
        private set

    var uiLang: String by mutableStateOf(""); private set
    var paletteId: String by mutableStateOf(LsPalettes.DEFAULT_ID); private set
    /** Accent choisi (#AARRGGBB), null : celui de l'ambiance. */
    var accent: Long? by mutableStateOf(null); private set
    var tvWidth: Int by mutableStateOf(LsTvWidth.DEFAULT); private set
    var audioLang: String by mutableStateOf("fr"); private set
    /** Langue audio de secours : « original » (langue d'origine du titre) ou un code. */
    var audioLang2: String by mutableStateOf(ORIGINAL); private set
    /** Sous-titres quand l'audio n'est pas dans la langue principale. */
    var subtitlesOn: Boolean by mutableStateOf(true); private set
    /** Langue des sous-titres : « same » = langue audio principale. */
    var subtitleLang: String by mutableStateOf(SAME); private set
    var playMode: PlayMode by mutableStateOf(PlayMode.Start); private set
    var autoNext: Boolean by mutableStateOf(true); private set

    init { load(null) }

    /** Recharge les réglages pour un profil (à l'ouverture du profil). */
    fun load(profileId: String?) {
        this.profileId = profileId
        uiLang = get(UI_LANG, perProfile = true) ?: ""
        paletteId = get(PALETTE, perProfile = true) ?: LsPalettes.DEFAULT_ID
        accent = get(ACCENT, perProfile = true)?.toLongOrNull()
        tvWidth = settings.get(TV_WIDTH)?.toIntOrNull()?.takeIf { it in TV_WIDTHS } ?: LsTvWidth.DEFAULT
        audioLang = get(AUDIO, perProfile = true) ?: "fr"
        audioLang2 = get(AUDIO2, perProfile = true) ?: ORIGINAL
        subtitlesOn = get(SUBS_ON, perProfile = true) != "0"
        subtitleLang = get(SUBS, perProfile = true) ?: SAME
        playMode = if (settings.get(PLAY_MODE) == "choose") PlayMode.Choose else PlayMode.Start
        autoNext = get(AUTO_NEXT, perProfile = true) != "0"
    }

    private fun key(base: String, perProfile: Boolean) = if (perProfile && profileId != null) "$base.$profileId" else base
    private fun get(base: String, perProfile: Boolean): String? =
        if (perProfile && profileId != null) settings.get("$base.$profileId") ?: settings.get(base) else settings.get(base)
    private fun put(base: String, value: String?, perProfile: Boolean = true) = settings.set(key(base, perProfile), value)

    /** Langue de l'interface (`fr`, `en`, vide = automatique) : appliquée tout de suite à [Strings.current]. */
    fun updateUiLang(lang: String) {
        uiLang = lang
        put(UI_LANG, lang.ifBlank { null })
        Strings.current = Strings.resolve(lang.ifBlank { null })
    }

    fun updatePalette(id: String) { paletteId = id; put(PALETTE, id) }
    fun updateAccent(value: Long?) { accent = value; put(ACCENT, value?.toString()) }
    fun updateTvWidth(w: Int) { tvWidth = w; settings.set(TV_WIDTH, w.toString()) }
    fun updateAudioLang(v: String) { audioLang = v; put(AUDIO, v) }
    fun updateAudioLang2(v: String) { audioLang2 = v; put(AUDIO2, v) }
    fun updateSubtitlesOn(v: Boolean) { subtitlesOn = v; put(SUBS_ON, if (v) "1" else "0") }
    fun updateSubtitleLang(v: String) { subtitleLang = v; put(SUBS, v) }
    fun updatePlayMode(v: PlayMode) { playMode = v; settings.set(PLAY_MODE, if (v == PlayMode.Choose) "choose" else "start") }
    fun updateAutoNext(v: Boolean) { autoNext = v; put(AUTO_NEXT, if (v) "1" else "0") }

    /** Langues audio préférées pour `LoadOptions` (ISO 639-1), dans l'ordre. */
    fun audioLanguages(originalLang: String? = null): List<String> = buildList {
        add(audioLang)
        val second = if (audioLang2 == ORIGINAL) originalLang else audioLang2
        if (!second.isNullOrBlank() && second != audioLang) add(second)
    }

    /** Langues de sous-titres pour `LoadOptions` (vide = pas de sous-titres choisis d'office). */
    fun subtitleLanguages(): List<String> = if (!subtitlesOn) emptyList() else listOf(if (subtitleLang == SAME) audioLang else subtitleLang)

    enum class PlayMode { Start, Choose }

    companion object {
        /** Même clé que `ProfileState` (core) : la langue choisie est reprise à l'ouverture du profil. */
        const val UI_LANG = UI_LANG_SETTING
        const val PALETTE = "laststream.theme"
        const val ACCENT = "laststream.accent"
        const val TV_WIDTH = "laststream.tvWidth"
        const val AUDIO = "laststream.audioLang"
        const val AUDIO2 = "laststream.audioLang2"
        const val SUBS_ON = "laststream.subsOn"
        const val SUBS = "laststream.subLang"
        const val PLAY_MODE = "laststream.playMode"
        const val AUTO_NEXT = "laststream.autoNext"
        const val ORIGINAL = "original"
        const val SAME = "same"
        val TV_WIDTHS = setOf(LsTvWidth.SMALL, LsTvWidth.DEFAULT, LsTvWidth.LARGE)

        private var cached: Pair<Settings, AppPreferences>? = null

        /** Instance partagée pour ces paramètres (la coque, les réglages et le lecteur voient les mêmes valeurs). */
        fun of(settings: Settings): AppPreferences {
            cached?.let { (s, p) -> if (s === settings) return p }
            return AppPreferences(settings).also { cached = settings to it }
        }
    }
}

/** Réglages partagés de l'app en cours (à partir de `LocalAppGraph`). */
@Composable
fun rememberAppPreferences(): AppPreferences {
    val settings = LocalAppGraph.current.settings
    return remember(settings) { AppPreferences.of(settings) }
}
