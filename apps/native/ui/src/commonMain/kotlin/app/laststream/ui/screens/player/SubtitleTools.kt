package app.laststream.ui.screens.player

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.SubtitleFile
import app.laststream.core.repo.AppGraph
import app.laststream.player.Tuning
import app.laststream.player.PlayerEngine
import app.laststream.player.Track
import app.laststream.player.TrackKind
import app.laststream.ui.screens.settings.AppPreferences
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/**
 * Sous-titres du lecteur complet : règles de langue des pistes, sous-titres externes OpenSubtitles (ajoutés au moteur et lus
 * en texte), synchro (décalage, vitesse 25 ↔ 23,976), recherche dans les dialogues et karaoké. Logique pure dans
 * [LangPolicy], [SubtitleText], [SubSync], [DialogSearch], [Karaoke].
 */
@Stable
internal class SubtitleTools(
    private val engine: PlayerEngine,
    private val graph: AppGraph,
    private val scope: CoroutineScope,
    private val prefs: () -> LangPrefs,
) {
    /** Sous-titres en ligne proposés pour la lecture en cours. */
    var online by mutableStateOf<List<SubtitleFile>>(emptyList()); private set
    /** Sous-titre texte de référence (recherche, karaoké, chapitres) et sa traduction (karaoké). */
    var main by mutableStateOf<DialogSource?>(null); private set
    var mainFile by mutableStateOf<SubtitleFile?>(null); private set
    var translation by mutableStateOf<DialogSource?>(null); private set
    var offset by mutableStateOf(0.0); private set
    var pal by mutableStateOf(false); private set
    var karaoke by mutableStateOf(graph.settings.get(KARAOKE) == "1"); private set
    /** Sous-titre en ligne ajouté au moteur (choix de l'utilisateur), rajouté après un changement de source. */
    private var engineFile: SubtitleFile? = null
    private var request: PlayRequest? = null
    private var policyApplied = false
    private var job: Job? = null

    val rate: Double get() = if (pal) SubSync.PAL_TO_FILM else 1.0

    /** Nouvelle source : la politique de langue sera réappliquée ; nouveau titre : sous-titres en ligne recherchés. */
    fun onLoad(req: PlayRequest, filename: String?) {
        policyApplied = false
        val same = request?.let { it.title.id == req.title.id && it.season == req.season && it.episode == req.episode } == true
        request = req
        if (same) { reapply(); return }
        online = emptyList(); main = null; mainFile = null; engineFile = null; translation = null; offset = 0.0; pal = false
        job?.cancel()
        job = scope.launch {
            val lang = prefs().subtitle ?: prefs().audio.firstOrNull().orEmpty()
            online = runCatching { graph.playback.externalSubtitles(req, lang, filename) }.getOrDefault(emptyList())
            // Texte de référence : la langue des sous-titres voulue, sinon celle de l'audio ; traduction : l'autre langue.
            online.firstOrNull()?.let { loadText(it, asTranslation = false) }
            online.firstOrNull { it.language != online.firstOrNull()?.language }?.let { loadText(it, asTranslation = true) }
        }
    }

    private fun reapply() {
        engineFile?.let { engine.addExternalSubtitle(it.url, it.label, it.language) }
        engine.tune(Tuning.SubtitleDelay(offset))
        engine.tune(Tuning.SubtitleSpeed(rate))
        engine.tune(Tuning.SubtitleVisible(!karaoke))
    }

    private suspend fun loadText(file: SubtitleFile, asTranslation: Boolean) {
        val cues = SubtitleText.parse(runCatching { graph.playback.subtitleText(file) }.getOrDefault(""))
        if (cues.isEmpty()) return
        val src = DialogSource(cues, offset, rate, file.language)
        if (asTranslation) translation = src else { main = src; mainFile = file }
    }

    /** Pistes connues : choix d'après les règles de langue, une fois par chargement (sauf choix de l'utilisateur). */
    fun onTracks(tracks: List<Track>) {
        if (policyApplied || tracks.none { it.kind == TrackKind.Audio }) return
        policyApplied = true
        val pick = LangPolicy.pick(tracks, prefs())
        val audioNow = tracks.firstOrNull { it.kind == TrackKind.Audio && it.selected }?.id
        val subNow = tracks.firstOrNull { it.kind == TrackKind.Subtitle && it.selected }?.id
        if (pick.audioId != null && pick.audioId != audioNow) engine.selectTrack(TrackKind.Audio, pick.audioId)
        if (pick.subtitleId != subNow) engine.selectTrack(TrackKind.Subtitle, pick.subtitleId)
        reapply()
    }

    /** Choix manuel d'une piste : appliqué et mémorisé pour ce titre. */
    fun select(tracks: List<Track>, kind: TrackKind, id: Int?) {
        policyApplied = true
        engine.selectTrack(kind, id)
        val next = tracks.map { if (it.kind == kind) it.copy(selected = it.id == id) else it }
        request?.let { graph.settings.set(rememberKey(it.title.id), LangPolicy.remember(next)) }
    }

    /** Sous-titre en ligne choisi : ajouté au moteur (choisi d'office) et lu en texte. */
    fun useOnline(file: SubtitleFile) {
        policyApplied = true
        engineFile = file
        engine.addExternalSubtitle(file.url, file.label, file.language)
        scope.launch { loadText(file, asTranslation = false) }
    }

    /** Fichier de sous-titres local (Desktop, Android, TV) : ajouté au moteur et réappliqué si la source change. */
    fun useLocal(path: String) {
        val label = path.substringAfterLast('/').substringAfterLast('\\').ifBlank { path }
        val file = SubtitleFile(id = "local:$path", url = path, language = "", label = label, release = "", hashMatch = false)
        policyApplied = true
        engineFile = file
        engine.addExternalSubtitle(path, label, null)
    }

    fun nudge(steps: Int) = setSync(SubSync.nudge(offset, steps), pal)

    /** Cale la réplique [hit] (trouvée par la recherche) sur l'instant [now] de la vidéo. */
    fun alignTo(hit: DialogHit, now: Double) {
        val src = main ?: return
        val cueStart = SubSync.subtitleTime(hit.time, src.offset, src.rate)
        setSync(SubSync.offsetToAlign(cueStart, now, rate), pal)
    }

    fun togglePal() = setSync(offset, !pal)
    fun resetSync() = setSync(0.0, false)

    private fun setSync(newOffset: Double, newPal: Boolean) {
        offset = newOffset
        pal = newPal
        main = main?.copy(offset = offset, rate = rate)
        translation = translation?.copy(offset = offset, rate = rate)
        engine.tune(Tuning.SubtitleDelay(offset))
        engine.tune(Tuning.SubtitleSpeed(rate))
    }

    fun toggleKaraoke() {
        karaoke = !karaoke
        graph.settings.set(KARAOKE, if (karaoke) "1" else null)
        engine.tune(Tuning.SubtitleVisible(!karaoke))
    }

    /** Le karaoké a besoin d'un sous-titre texte : sinon l'option reste désactivée. */
    val karaokeAvailable: Boolean get() = main != null

    fun search(query: String): List<DialogHit> = DialogSearch.find(listOfNotNull(main, translation), query)

    fun karaokeLine(videoTime: Double): KaraokeLine? = main?.takeIf { karaoke }?.let { Karaoke.line(it, translation, videoTime) }

    companion object {
        const val KARAOKE = "laststream.player.karaoke"
        fun rememberKey(titleId: String) = "laststream.player.tracks.$titleId"
    }
}

/** Préférences de langue d'une lecture : réglages du profil et choix mémorisé pour ce titre. */
internal fun langPrefsOf(prefs: AppPreferences, remembered: String?): LangPrefs {
    val (audio, sub) = LangPolicy.recall(remembered)
    return LangPrefs(prefs.audioLanguages(), prefs.subtitleLanguages().firstOrNull(), audio, sub)
}
