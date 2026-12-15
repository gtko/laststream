package app.laststream.ui.screens.settings

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import app.laststream.core.i18n.UI_LANG_SETTING
import app.laststream.core.i18n.Strings
import app.laststream.core.repo.AccountRepository
import app.laststream.core.repo.Settings
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsPalette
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
    /** Ambiances personnelles de l'appareil (« Mes ambiances »). */
    var customPalettes: List<LsPalette> by mutableStateOf(emptyList()); private set
    /** Accent choisi (#AARRGGBB), null : celui de l'ambiance. */
    var accent: Long? by mutableStateOf(null); private set
    var tvWidth: Int by mutableStateOf(LsTvWidth.DEFAULT); private set
    /** « Interface TV » sur un ordinateur : navigation aux flèches comme avec une télécommande (réglage de l'appareil). */
    var tvUi: Boolean by mutableStateOf(false); private set
    var audioLang: String by mutableStateOf("fr"); private set
    /** Langue audio de secours : « original » (langue d'origine du titre) ou un code. */
    var audioLang2: String by mutableStateOf(ORIGINAL); private set
    /** Sous-titres quand l'audio n'est pas dans la langue principale. */
    var subtitlesOn: Boolean by mutableStateOf(true); private set
    /** Langue des sous-titres : « same » = langue audio principale. */
    var subtitleLang: String by mutableStateOf(SAME); private set
    var playMode: PlayMode by mutableStateOf(PlayMode.Start); private set
    var autoNext: Boolean by mutableStateOf(true); private set

    /** Réglages de la refonte complète (Lecture, Langues, Accueil, Famille, Cet appareil). */
    val options = ProfileOptions(settings) { changed() }

    private var quiet = false
    private var account: AccountRepository? = null
    private var scope: CoroutineScope? = null
    private var pushJob: Job? = null

    init { load(null) }

    /** Recharge les réglages pour un profil (à l'ouverture du profil). */
    fun load(profileId: String?) {
        this.profileId = profileId
        uiLang = get(UI_LANG, perProfile = true) ?: ""
        paletteId = get(PALETTE, perProfile = true) ?: LsPalettes.DEFAULT_ID
        customPalettes = CustomPalettes.read(settings.get(CustomPalettes.STORAGE_KEY))
        accent = get(ACCENT, perProfile = true)?.toLongOrNull()
        tvWidth = settings.get(TV_WIDTH)?.toIntOrNull()?.takeIf { it in TV_WIDTHS } ?: LsTvWidth.DEFAULT
        tvUi = settings.get(TV_UI) == "1"
        audioLang = get(AUDIO, perProfile = true) ?: "fr"
        audioLang2 = legacy(get(AUDIO2, perProfile = true)) ?: ORIGINAL
        subtitlesOn = get(SUBS_ON, perProfile = true) != "0"
        subtitleLang = legacy(get(SUBS, perProfile = true)) ?: SAME
        playMode = if (get(PLAY_MODE, perProfile = true) == "choose") PlayMode.Choose else PlayMode.Start
        autoNext = get(AUTO_NEXT, perProfile = true) != "0"
        options.load(profileId)
    }

    /** Anciennes valeurs de l'app native (`original`, `same`) → codes du web (`vo`, `main`). */
    private fun legacy(v: String?): String? = when (v) {
        "original" -> ORIGINAL
        "same" -> SAME
        else -> v
    }

    /**
     * Branche le compte : les réglages du profil qui changent y partent (regroupés après 800 ms, comme `pushPrefs` du web).
     */
    fun bind(account: AccountRepository, scope: CoroutineScope) {
        this.account = account
        this.scope = scope
    }

    /** Relit les réglages du profil enregistrés au compte et les applique (sans les renvoyer). */
    suspend fun pull() {
        val pid = profileId ?: return
        val remote = account?.prefsOf(pid) ?: return
        if (pid == profileId) PrefsMapping.apply(remote, this)
    }

    /** Mode économie : `lite` / `full` choisis dans Réglages › Cet appareil, sinon automatique ([tv] : allégé). */
    fun lite(tv: Boolean): Boolean = when (options.perfMode.value) {
        "lite" -> true
        "full" -> false
        else -> tv
    }

    /** Applique des valeurs reçues sans les renvoyer au compte. */
    internal fun silently(block: () -> Unit) {
        quiet = true
        try { block() } finally { quiet = false }
    }

    private fun changed() {
        if (quiet) return
        val pid = profileId ?: return
        val a = account ?: return
        pushJob?.cancel()
        pushJob = scope?.launch {
            delay(PUSH_DELAY_MS)
            a.savePrefs(pid, PrefsMapping.snapshot(this@AppPreferences))
        }
    }

    private fun key(base: String, perProfile: Boolean) = if (perProfile && profileId != null) "$base.$profileId" else base
    private fun get(base: String, perProfile: Boolean): String? =
        if (perProfile && profileId != null) settings.get("$base.$profileId") ?: settings.get(base) else settings.get(base)
    private fun put(base: String, value: String?, perProfile: Boolean = true) {
        settings.set(key(base, perProfile), value)
        if (perProfile) changed()
    }

    /** Langue de l'interface (`fr`, `en`, vide = automatique) : appliquée tout de suite à [Strings.current]. */
    fun updateUiLang(lang: String) {
        uiLang = lang
        put(UI_LANG, lang.ifBlank { null })
        Strings.current = Strings.resolve(lang.ifBlank { null })
    }

    fun updatePalette(id: String) { paletteId = id; put(PALETTE, id) }
    /** Ambiance affichée : intégrée ou personnelle. */
    val palette: LsPalette get() = CustomPalettes.find(paletteId, customPalettes)

    /** Ajoute (ou remplace) une ambiance personnelle et la choisit. */
    fun saveCustomPalette(p: LsPalette) {
        customPalettes = CustomPalettes.upsert(customPalettes, p)
        settings.set(CustomPalettes.STORAGE_KEY, CustomPalettes.write(customPalettes))
        paletteId = p.id
        put(PALETTE, p.id)
    }

    /** Ambiances reçues du compte (sans les renvoyer). */
    internal fun receiveCustomPalettes(list: List<LsPalette>) {
        customPalettes = list
        settings.set(CustomPalettes.STORAGE_KEY, CustomPalettes.write(list))
    }

    /** Retire une ambiance personnelle ; si elle était choisie, revient à Laststream. */
    fun removeCustomPalette(id: String) {
        customPalettes = customPalettes.filter { it.id != id }
        settings.set(CustomPalettes.STORAGE_KEY, CustomPalettes.write(customPalettes))
        if (paletteId == id) paletteId = LsPalettes.DEFAULT_ID
        put(PALETTE, paletteId)
    }
    fun updateAccent(value: Long?) { accent = value; put(ACCENT, value?.toString()) }
    fun updateTvWidth(w: Int) { tvWidth = w; settings.set(TV_WIDTH, w.toString()) }
    fun updateTvUi(on: Boolean) { tvUi = on; settings.set(TV_UI, if (on) "1" else null) }

    /** Appareil affiché : un ordinateur passe en interface TV si on l'a choisie. */
    fun deviceFor(platform: LsDevice): LsDevice = if (platform == LsDevice.Desktop && tvUi) LsDevice.Tv else platform
    fun updateAudioLang(v: String) { audioLang = v; put(AUDIO, v) }
    fun updateAudioLang2(v: String) { audioLang2 = v; put(AUDIO2, v) }
    fun updateSubtitlesOn(v: Boolean) { subtitlesOn = v; put(SUBS_ON, if (v) "1" else "0") }
    fun updateSubtitleLang(v: String) { subtitleLang = v; put(SUBS, v) }
    fun updatePlayMode(v: PlayMode) { playMode = v; put(PLAY_MODE, if (v == PlayMode.Choose) "choose" else "start") }
    fun updateAutoNext(v: Boolean) { autoNext = v; put(AUTO_NEXT, if (v) "1" else "0") }

    /** Langues audio préférées pour `LoadOptions` (ISO 639-1), dans l'ordre. */
    fun audioLanguages(originalLang: String? = null): List<String> = buildList {
        add(audioLang)
        val second = when (audioLang2) {
            ORIGINAL -> originalLang
            NONE -> null
            else -> audioLang2
        }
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
        const val TV_UI = "laststream.tvUi"
        const val AUDIO = "laststream.audioLang"
        const val AUDIO2 = "laststream.audioLang2"
        const val SUBS_ON = "laststream.subsOn"
        const val SUBS = "laststream.subLang"
        const val PLAY_MODE = "laststream.playMode"
        const val AUTO_NEXT = "laststream.autoNext"
        /** Mêmes codes que le web (data/langPrefs.ts) : version originale, aucune, langue principale. */
        const val ORIGINAL = "vo"
        const val NONE = "none"
        const val SAME = "main"
        const val PUSH_DELAY_MS = 800L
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
