package app.laststream.ui.screens.player

import app.laststream.core.model.PhoneCommand
import app.laststream.core.model.PlayRequest
import app.laststream.player.PlayerState
import app.laststream.ui.screens.FakePlayerEngine
import app.laststream.ui.screens.ScreenGraph
import app.laststream.ui.screens.settings.AppPreferences
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Lecteur vu et piloté depuis un téléphone appairé. */
class PlayerPhoneRemoteTest {
    private val scope = CoroutineScope(Dispatchers.Unconfined)
    private val graph = ScreenGraph(null)
    private val engine = FakePlayerEngine(PlayerState(started = true, paused = false, positionSec = 20.0, durationSec = 596.0, volume = 50, tracks = FakePlayerEngine.TRACKS))
    private val session = PlayerSession(engine, graph, AppPreferences(graph.settings), scope, PlayRequest(graph.movie), lowEnd = false)
    private val extras = PlayerExtras(engine, graph, scope)
    private val subs = SubtitleTools(engine, graph, scope) { LangPrefs(listOf("fr"), null) }
    private var toggles = 0
    private var left = 0
    private val actions = PlayerActions({ toggles++; engine.setPaused(!engine.state.value.paused) }, { engine.seek(engine.state.value.positionSec + it) }, null, engine, session, extras, {}, {})
    private val remote = PlayerPhoneRemote(session, engine, extras, subs, actions) { left++ }

    @Test
    fun etatEnvoyeAuTelephone() {
        val s = remote.snapshot()
        assertEquals("Les Gardiens du phare", s.title)
        assertEquals(Triple(20, 596, 0.5), Triple(s.positionSec, s.durationSec, s.volume))
        assertEquals(listOf("1", "2"), s.audio.map { it.id })
        assertTrue(s.audio.first().on)
        assertEquals(2, s.subtitles.size)
        assertFalse(s.canNext || s.canSkip || s.ready)
    }

    @Test
    fun lectureEtPauseNeBasculentQueSiBesoin() {
        remote.run(PhoneCommand.Play)
        assertEquals(0, toggles)
        remote.run(PhoneCommand.Pause)
        remote.run(PhoneCommand.Pause)
        assertEquals(1, toggles)
        remote.run(PhoneCommand.Play)
        remote.run(PhoneCommand.Toggle)
        assertEquals(3, toggles)
    }

    @Test
    fun sonPistesEtPosition() {
        remote.run(PhoneCommand.Mute(true))
        assertTrue(engine.state.value.muted)
        remote.run(PhoneCommand.Volume(0.8))
        assertEquals(80 to false, engine.state.value.volume to engine.state.value.muted)
        remote.run(PhoneCommand.AudioTrack("2"))
        assertEquals("2", remote.snapshot().audio.single { it.on }.id)
        remote.run(PhoneCommand.AudioTrack("inconnu"))
        remote.run(PhoneCommand.SubtitleTrack("4"))
        assertEquals("4", remote.snapshot().subtitles.single { it.on }.id)
        remote.run(PhoneCommand.SubtitleTrack(null))
        assertTrue(remote.snapshot().subtitles.none { it.on })
        remote.run(PhoneCommand.SeekBy(10.0))
        assertEquals(30.0, engine.state.value.positionSec)
        remote.run(PhoneCommand.SeekTo(100.0))
        assertEquals(30.0, engine.state.value.positionSec, "pas encore en lecture : position inchangée")
        remote.run(PhoneCommand.Skip)
        remote.run(PhoneCommand.NextEpisode)
        remote.run(PhoneCommand.Stop)
        assertEquals(1, left)
    }
}
