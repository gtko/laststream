package app.laststream.ui.screens.player

import app.laststream.core.i18n.Strings
import app.laststream.core.i18n.WhoStrings
import app.laststream.core.model.CastMember
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.faces.CastFace
import app.laststream.core.model.faces.FaceAnalysis
import app.laststream.core.model.faces.FaceBox
import app.laststream.core.model.faces.FaceEvent
import app.laststream.core.model.faces.FaceMatch
import app.laststream.core.model.faces.FaceTitle
import app.laststream.core.demo.DemoFaceRepository
import app.laststream.core.repo.FaceRepository
import app.laststream.core.repo.NoFaceRepository
import app.laststream.core.settings.InMemorySettings
import app.laststream.player.PlayerCapabilities
import app.laststream.player.PlayerState
import app.laststream.player.VideoFrame
import app.laststream.ui.screens.FakePlayerEngine
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** « Qui est à l'écran ? » au lecteur : règles (WhoLogic) et déroulé (WhoController) sur la démo et un faux moteur. */
class WhoTest {
    init {
        Strings.current = Strings.forLanguage("fr")
    }

    private val s = WhoStrings.forCode("fr")
    private val movie = TitleSummary("603", MediaType.Movie, "Matrix", 1999)
    private val cast = listOf(CastMember("1", "Keanu Reeves", "Neo", "https://image.tmdb.org/t/p/w185/k.jpg"), CastMember("2", "Sans Photo", null, null))

    private fun engine(capture: Boolean = true) = FakePlayerEngine(PlayerState(started = true, paused = true, positionSec = 120.0), PlayerCapabilities(frameCapture = capture)).apply {
        frame = VideoFrame(1280, 720, ByteArray(4))
    }

    private fun controller(faces: FaceRepository = DemoFaceRepository(), lowEnd: Boolean = false, engine: FakePlayerEngine = engine(), settings: InMemorySettings = InMemorySettings()) =
        WhoController(faces, engine, CoroutineScope(Dispatchers.Unconfined), lowEnd, settings)

    private fun match(person: CastFace?, likely: Boolean = false, profile: Boolean = false) = FaceMatch(FaceBox(0f, 0f, 10f, 10f), person, likely, 0.5f, emptyList(), profile = profile)

    @Test
    fun reglesDeDisponibilite() {
        assertTrue(WhoLogic.available(lowEnd = false, supported = true, capture = true))
        assertFalse(WhoLogic.available(lowEnd = true, supported = true, capture = true), "coupé sur TV modeste")
        assertFalse(WhoLogic.available(lowEnd = false, supported = false, capture = true))
        assertFalse(WhoLogic.autoAllowed(false, false, true, true))
        assertTrue(WhoLogic.autoEnabled(null) && !WhoLogic.autoEnabled("0"))
        assertTrue(WhoLogic.closes(10.0, 10.0, paused = false))
        assertTrue(WhoLogic.closes(10.0, 11.0, paused = true))
        assertFalse(WhoLogic.closes(10.0, 10.3, paused = true))
    }

    @Test
    fun titreEtTextes() {
        val t = WhoLogic.title(PlayRequest(movie.copy(type = MediaType.Series), 2, 5), cast)
        assertEquals(FaceTitle("tv", "603", 2, 5, listOf(CastFace("1", "Keanu Reeves", "Neo", "https://image.tmdb.org/t/p/w185/k.jpg")), name = movie.title), t)
        assertEquals("movie", WhoLogic.title(PlayRequest(movie), emptyList()).type)
        assertTrue(WhoLogic.animated(listOf("Aventure", "Animation")) && !WhoLogic.animated(listOf("Drame")))
        assertEquals(s.looking, WhoLogic.status(s, null, 0))
        assertTrue("10 Mo" in WhoLogic.status(s, FaceEvent.Download(0, 0), 10_100_000))
        assertTrue("50 %" in WhoLogic.status(s, FaceEvent.Download(5, 10), 10))
        assertTrue("3 sur 12" in WhoLogic.status(s, FaceEvent.Comparing(3, 12, null), 0))
        assertEquals(s.refining, WhoLogic.status(s, FaceEvent.Refining, 0))
        assertEquals(s.lookingChars, WhoLogic.status(s, FaceEvent.Characters, 0))
        assertTrue("2 sur 5" in WhoLogic.status(s, FaceEvent.PreparingCharacters(2, 5), 0))
        assertEquals(0, WhoLogic.percent(5, 0))
        assertEquals(1, WhoLogic.megabytes(10))
        val keanu = CastFace("1", "Keanu Reeves")
        assertEquals("Keanu Reeves", WhoLogic.tag(s, match(keanu)))
        assertEquals("Keanu Reeves · 75 %", WhoLogic.tag(s, match(keanu, likely = true)))
        assertEquals(s.profile, WhoLogic.tag(s, match(null, profile = true)))
        assertEquals(s.unknown, WhoLogic.tag(s, match(null)))
        assertEquals(listOf(2, 0, 1), listOf(WhoLogic.step(0, -1, 3), WhoLogic.step(2, 1, 3), WhoLogic.step(0, 1, 3)))
        assertEquals(0, WhoLogic.step(4, 1, 0))
    }

    @Test
    fun dessinAnimeTextesEtPersonnages() {
        val none = FaceAnalysis(100, 100, 0, emptyList(), ranking = listOf(CastFace("2", "B"), CastFace("1", "A")), characters = true)
        assertEquals(s.animatedNone, WhoLogic.summary(s, none))
        val one = none.copy(matches = listOf(match(CastFace("1", "Woody", charKey = "1:Woody"))))
        assertTrue(WhoLogic.summary(s, one).startsWith("1 personnage"))
        val members = listOf(CastMember("1", "A", "Woody"), CastMember("2", "B", "Buzz"), CastMember("3", "C", "Rex"))
        assertEquals(listOf("2", "1", "3"), WhoLogic.animatedCast(members, none).map { it.id })
        assertEquals(members, WhoLogic.animatedCast(members, null))
        assertTrue(WhoLogic.showsCast(true, null) && WhoLogic.showsCast(true, none))
        assertFalse(WhoLogic.showsCast(true, one) || WhoLogic.showsCast(false, null))
        assertTrue(WhoLogic.title(PlayRequest(movie), cast, animated = true).animated)
        assertTrue(WhoLogic.autoCloses(null) && WhoLogic.autoCloses(none) && WhoLogic.autoCloses(FaceAnalysis(1, 1, 0, emptyList())))
        assertFalse(WhoLogic.autoCloses(one) || WhoLogic.autoCloses(FaceAnalysis(1, 1, 1, listOf(match(null)))))
    }

    @Test
    fun choixALaMain() {
        val a = FaceAnalysis(100, 100, 2, listOf(match(CastFace("1", "A")), match(null)))
        val b = WhoLogic.chosen(a, 1, CastFace("1", "A"))
        assertNull(b.matches[0].person)
        assertEquals("1", b.matches[1].person?.id)
        assertTrue(WhoLogic.summary(s, b).startsWith("1 acteur"))
    }

    @Test
    fun analyseALaPauseSurLaDemo() {
        val faces = DemoFaceRepository()
        val who = controller(faces)
        assertTrue(who.available && who.autoAllowed)
        who.analyze(WhoLogic.title(PlayRequest(movie), cast))
        assertTrue(who.open)
        assertFalse(who.working)
        val a = who.analysis!!
        assertEquals("1", a.matches[0].person?.id)
        assertEquals(0, who.selected)
        assertTrue(who.status.contains("reconnu"))
        assertEquals(120.0, who.openedAt)
        who.move(1)
        assertEquals(1, who.selected)
        who.select(9)
        assertEquals(1, who.selected)
        who.choose(1, CastFace("9", "Autre"))
        assertEquals("9", who.analysis!!.matches[1].person?.id)
        assertEquals(0, faces.learnedCount("9"), "aucune empreinte dans la démo")
        who.follow(120.2, paused = true)
        assertTrue(who.open)
        who.follow(130.0, paused = true)
        assertFalse(who.open, "image déplacée : refermé")
        who.choose(0, CastFace("9", "Autre"))
        who.analyze(WhoLogic.title(PlayRequest(movie), cast), isAnimated = true)
        assertTrue(who.animated && !who.working && who.analysis!!.characters)
        assertEquals("Neo", who.analysis!!.matches.single().person?.name)
        assertTrue(who.status.contains("personnage"))
        assertEquals("1:Neo", who.analysis!!.matches.single().person?.charKey)
        who.dispose()
        assertFalse(who.open)
    }

    @Test
    fun sansReconnaissanceRienNeSAffiche() {
        listOf(controller(NoFaceRepository), controller(lowEnd = true), controller(engine = engine(capture = false))).forEach { who ->
            assertFalse(who.available)
            who.analyze(FaceTitle("movie", "1"))
            assertFalse(who.open)
            who.warm(FaceTitle("movie", "1"))
        }
    }

    @Test
    fun echecEtImageAbsente() {
        val e = engine().apply { frame = null }
        val who = controller(engine = e)
        who.analyze(FaceTitle("movie", "1"))
        assertEquals(s.failed, who.status)
        assertNull(who.analysis)
    }

    @Test
    fun personnageChoisiRetenuParSaCle() {
        val keys = mutableListOf<String>()
        val rec = object : FaceRepository by DemoFaceRepository() {
            override fun learn(personId: String, prints: List<FloatArray>) { keys += personId }
        }
        val who = controller(rec)
        who.analyze(WhoLogic.title(PlayRequest(movie), cast), isAnimated = true)
        who.choose(0, who.analysis!!.matches.single().person!!)
        who.analyze(WhoLogic.title(PlayRequest(movie), cast))
        who.choose(0, CastFace("9", "Autre"))
        assertEquals(listOf("1:Neo", "9"), keys)
    }

    @Test
    fun analyseAutomatiqueSansVisageRefermee() {
        val empty = object : FaceRepository by DemoFaceRepository() {
            override suspend fun identify(jpeg: ByteArray, title: FaceTitle, onEvent: (FaceEvent) -> Unit) = FaceAnalysis(1280, 720, 0, emptyList())
        }
        val who = controller(empty)
        who.analyze(FaceTitle("movie", "1"), auto = true)
        assertFalse(who.open, "pause sans visage : rien ne s'ouvre")
        who.analyze(FaceTitle("movie", "1"))
        assertTrue(who.open && who.status == s.noFace, "à la demande : « aucun visage »")
    }

    @Test
    fun analyseRemplaceeNEcritPlusRien() {
        val slow = object : FaceRepository by DemoFaceRepository() {
            override suspend fun identify(jpeg: ByteArray, title: FaceTitle, onEvent: (FaceEvent) -> Unit): FaceAnalysis {
                onEvent(FaceEvent.Comparing(1, 2, null))
                awaitCancellation()
            }
        }
        val who = controller(slow)
        who.analyze(FaceTitle("movie", "1"))
        assertTrue(who.working && who.status.contains("1 sur 2"))
        who.close()
        assertFalse(who.open || who.working)
    }

    @Test
    fun reglageAnalyserALaPause() {
        val settings = InMemorySettings()
        val who = controller(settings = settings)
        assertTrue(who.auto)
        who.toggleAuto()
        assertFalse(who.auto || who.autoAllowed)
        assertEquals("0", settings.get(WhoLogic.AUTO_KEY))
        assertFalse(controller(settings = settings).auto, "réglage gardé")
        who.toggleAuto()
        assertNull(settings.get(WhoLogic.AUTO_KEY))
        who.warm(FaceTitle("movie", "1"))
    }
}
