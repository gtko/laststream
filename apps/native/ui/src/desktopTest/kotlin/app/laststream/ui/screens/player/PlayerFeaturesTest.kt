package app.laststream.ui.screens.player

import app.laststream.ui.screens.FakeNavigator
import app.laststream.core.model.MediaType
import androidx.compose.runtime.mutableStateOf
import app.laststream.core.demo.DemoPlayback
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.SkipKind
import app.laststream.core.model.StreamSource
import app.laststream.core.repo.AppGraph
import app.laststream.player.Tuning
import app.laststream.player.LoadOptions
import app.laststream.player.MediaChapter
import app.laststream.player.PictureMode
import app.laststream.player.PlayerCapabilities
import app.laststream.player.PlayerEngine
import app.laststream.player.PlayerState
import app.laststream.player.TrackKind
import app.laststream.ui.screens.FakePlayerEngine
import app.laststream.ui.screens.ScreenGraph
import app.laststream.ui.screens.settings.AppPreferences
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Moteur factice qui note les réglages du lecteur complet. */
internal class RecordingEngine(
    val fake: FakePlayerEngine = FakePlayerEngine(),
    override val capabilities: PlayerCapabilities = PlayerCapabilities(nightAudio = true, pictureModes = setOf(PictureMode.Film), clips = true, subtitleSync = true),
) : PlayerEngine by fake {
    val calls = mutableListOf<String>()
    override fun tune(tuning: Tuning) {
        calls += when (tuning) {
            is Tuning.SubtitleDelay -> "delay=${tuning.sec}"
            is Tuning.SubtitleSpeed -> "speed=${"%.3f".format(java.util.Locale.US, tuning.ratio)}"
            is Tuning.SubtitleVisible -> "subs=${tuning.visible}"
            is Tuning.NightAudio -> "night=${tuning.enabled}"
            is Tuning.Picture -> "picture=${tuning.mode}"
            is Tuning.SecondSubtitle -> "second=${tuning.id}"
            is Tuning.PictureAdjust -> "adjust=${tuning.settings.preset}"
        }
    }
    override fun addExternalSubtitle(url: String, title: String?, language: String?) { calls += "sub-add=$url" }
    override fun selectTrack(kind: TrackKind, id: Int?) { calls += "select=$kind:$id"; fake.selectTrack(kind, id) }
    override suspend fun saveClip(fromSec: Double, toSec: Double, name: String): Result<String> = Result.success("/clips/$name-$fromSec-$toSec.mkv")
}

/** Graphe des écrans avec les données du lecteur complet de la démo. */
internal class PlayerGraph(private val base: ScreenGraph = ScreenGraph(null)) : AppGraph by base {
    override val playback = DemoPlayback
    val series get() = base.series
    val movie get() = base.movie
}

class PlayerFeaturesTest {
    private val scope = CoroutineScope(Dispatchers.Unconfined)

    @Test
    fun reperesCastingEtPrecedemment() {
        val g = PlayerGraph()
        val e = RecordingEngine()
        val x = PlayerExtras(e, g, scope)
        val req = PlayRequest(g.series, 1, 3)
        x.onLoad(req) { (1..1).flatMap { g.catalog.episodes("2001", it) } }
        assertEquals(listOf(SkipKind.Intro, SkipKind.Credits), x.segments.map { it.kind })
        assertEquals(8, x.cast.size)
        assertEquals(2, x.recap?.last?.episode)
        x.onMedia(596.0, listOf(MediaChapter("Opening", 0.0), MediaChapter("Scène", 60.0)))
        assertEquals(0.0, x.segments.first { it.kind == SkipKind.Intro }.startSec, "le chapitre nommé du fichier prime sur lastAddon")
        assertTrue(x.marks().isNotEmpty())
        assertTrue(x.chapters.isNotEmpty())
        // Saut automatique : une seule fois par segment.
        assertNotNull(x.autoSkipAt(10.0, intro = true, recap = true))
        assertNull(x.autoSkipAt(11.0, intro = true, recap = true))
        x.skip(x.segments.first())
        assertTrue(x.jumpChapter(0.0, 1))
    }

    @Test
    fun reglagesMemorisesEtAppliques() {
        val g = PlayerGraph()
        val e = RecordingEngine()
        val x = PlayerExtras(e, g, scope)
        x.toggleNight()
        x.choosePicture(PictureMode.Film)
        x.toggleAutoSkip()
        assertEquals(listOf("night=true", "picture=Film"), e.calls)
        val again = PlayerExtras(e, g, scope)
        assertTrue(again.night && again.autoSkip)
        assertEquals(PictureMode.Film, again.picture)
        e.calls.clear()
        again.onLoad(PlayRequest(g.movie)) { emptyList() }
        assertEquals(listOf("night=true", "picture=Film"), e.calls, "réappliqués à chaque chargement")
        again.toggleNight()
        again.choosePicture(PictureMode.Off)
        assertFalse(PlayerExtras(e, g, scope).night)
    }

    @Test
    fun marquageEtExtrait() {
        val g = PlayerGraph()
        val e = RecordingEngine()
        e.fake.mutableState.value = PlayerState(positionSec = 100.0, durationSec = 600.0, started = true)
        val x = PlayerExtras(e, g, scope)
        val req = PlayRequest(g.movie)
        x.onLoad(req) { emptyList() }
        var ok: Boolean? = null
        x.saveMark(SkipKind.Intro, MarkRange(20.0, 50.0)) { ok = it }
        assertEquals(true, ok)
        assertTrue(x.segments.any { it.own && it.startSec == 20.0 })
        assertTrue(DemoPlayback.sent.any { it.startSec == 20.0 })
        x.saveMark(SkipKind.Intro, MarkRange(20.0, 21.0)) { ok = it }
        assertEquals(false, ok)
        var path: String? = null
        x.clip { path = it.getOrNull() }
        assertEquals("/clips/Les Gardiens du phare-85.0-100.0.mkv", path)
        // Rechargé : le repère à la main est relu depuis l'appareil.
        val y = PlayerExtras(e, g, scope)
        y.onLoad(req) { emptyList() }
        assertTrue(y.segments.any { it.own })
    }

    @Test
    fun sousTitresEnLigneSynchroKaraokeEtRecherche() {
        val g = PlayerGraph()
        val e = RecordingEngine()
        val prefs = AppPreferences(g.settings)
        val s = SubtitleTools(e, g, scope) { TitleLanguages.of(prefs, LangFacts(MediaType.Movie)) }
        s.onLoad(PlayRequest(g.movie), "film.mkv")
        assertEquals(listOf("fr", "en"), s.online.map { it.language })
        assertNotNull(s.main)
        assertNotNull(s.translation)
        assertEquals(1, s.search("papillon").size)
        s.nudge(10)
        assertEquals(1.0, s.offset)
        s.togglePal()
        assertTrue(s.pal && e.calls.any { it.startsWith("speed=1.04") })
        s.alignTo(s.search("pomme").first(), 140.0)
        assertEquals(140.0, SubSync.videoTime(130.0, s.offset, SubSync.PAL_TO_FILM), 0.01)
        s.resetSync()
        assertEquals(0.0, s.offset)
        assertFalse(s.karaoke)
        s.toggleKaraoke()
        assertTrue(s.karaoke && "subs=false" in e.calls)
        assertEquals("What a beautiful morning in the forest!", s.karaokeLine(42.0)?.translation)
        s.toggleKaraoke()
        s.useOnline(s.online[1])
        assertTrue(e.calls.contains("sub-add=demo://sous-titres/en.srt"))
        // Même titre, autre source : le sous-titre choisi est rajouté au moteur.
        e.calls.clear()
        s.onLoad(PlayRequest(g.movie), "autre.mkv")
        assertTrue("sub-add=demo://sous-titres/en.srt" in e.calls)
        // Fichier de sous-titres local importé : ajouté et conservé au changement de source.
        e.calls.clear()
        s.useLocal("/tmp/film.fr.srt")
        assertTrue("sub-add=/tmp/film.fr.srt" in e.calls)
        e.calls.clear()
        s.onLoad(PlayRequest(g.movie), "autre2.mkv")
        assertTrue("sub-add=/tmp/film.fr.srt" in e.calls)
    }

    @Test
    fun reglesDeLangueAppliqueesUneFoisEtChoixMemorise() {
        val g = PlayerGraph()
        val e = RecordingEngine(FakePlayerEngine(PlayerState(tracks = FakePlayerEngine.TRACKS)))
        val prefs = AppPreferences(g.settings)
        val s = SubtitleTools(e, g, scope) { TitleLanguages.of(prefs, LangFacts(MediaType.Movie, remembered = g.settings.get(SubtitleTools.rememberKey("1001")))) }
        s.onLoad(PlayRequest(g.movie), null)
        s.onTracks(FakePlayerEngine.TRACKS)
        assertTrue("select=Subtitle:3" in e.calls, "VF : sous-titres forcés français")
        e.calls.clear()
        s.onTracks(FakePlayerEngine.TRACKS)
        assertEquals(emptyList(), e.calls.filter { it.startsWith("select") })
        s.select(FakePlayerEngine.TRACKS.map { if (it.kind == TrackKind.Subtitle) it.copy(selected = it.id == 3) else it }, TrackKind.Audio, 2)
        assertEquals("en|fr", g.settings.get(SubtitleTools.rememberKey("1001")))
    }

    @Test
    fun actionsDesRaccourcis() {
        val g = PlayerGraph()
        val e = RecordingEngine()
        e.fake.mutableState.value = PlayerState(positionSec = 20.0, durationSec = 596.0, volume = 50, started = true)
        val session = PlayerSession(e, g, AppPreferences(g.settings), scope, PlayRequest(g.movie), lowEnd = false)
        val x = PlayerExtras(e, g, scope)
        x.onLoad(PlayRequest(g.movie)) { emptyList() }
        x.onMedia(596.0, emptyList())
        val opened = mutableListOf<PlayerPanel>()
        var toggled = 0
        var clipped = 0
        val a = PlayerActions({ toggled++ }, { e.seekRelative(it) }, null, e, session, x, { opened += it }, { clipped++ })
        assertTrue(a.run(KeyAction.TogglePlay))
        assertTrue(a.run(KeyAction.Volume(5)))
        assertEquals(55, e.state.value.volume)
        assertTrue(a.run(KeyAction.Skip))
        assertEquals(38.0, e.state.value.positionSec)
        assertFalse(a.run(KeyAction.Skip), "plus rien à sauter")
        assertFalse(a.run(KeyAction.Fullscreen), "pas de fenêtre")
        assertTrue(a.run(KeyAction.Mute))
        assertTrue(a.run(KeyAction.Dialog))
        assertFalse(a.run(KeyAction.Open(PlayerPanel.Episodes)), "film : pas d'épisodes")
        assertTrue(a.run(KeyAction.Open(PlayerPanel.Who)))
        assertEquals(listOf(PlayerPanel.Dialog, PlayerPanel.Who), opened)
        assertFalse(a.run(KeyAction.Next))
        assertFalse(a.run(KeyAction.Clip), "pas encore en lecture")
        assertFalse(a.run(KeyAction.Chapter(1)))
        assertTrue(a.run(KeyAction.Seek(10.0)))
        assertEquals(1, toggled)
        assertEquals(0, clipped)
    }

    @Test
    fun repliSurBlocage() {
        val g = PlayerGraph()
        val e = RecordingEngine()
        val session = PlayerSession(e, g, AppPreferences(g.settings), scope, PlayRequest(g.movie), lowEnd = false)
        val loaded = mutableListOf<String>()
        session.onLoaded = { _, src: StreamSource -> loaded += src.id }
        session.start()
        assertTrue(session.hasAlternative())
        session.onError("bloquée")
        assertEquals(2, loaded.size)
        assertTrue(e.fake.loads.last().second is LoadOptions)
        val ctx = panelCtx(session, PlayerExtras(e, g, scope), SubtitleTools(e, g, scope) { LangPrefs(listOf("fr"), null) }, mutableStateOf(PlayerState()), {}, {}, {}, FakeNavigator())
        assertEquals(session, ctx.session)
        assertEquals("", panelTitle(PlayerPanel.None))
        assertTrue(PlayerPanel.entries.filter { it.ordinal >= PlayerPanel.Episodes.ordinal }.all { panelTitle(it).isNotEmpty() })
    }
}
