package app.laststream.ui.screens.social.party

import app.laststream.core.i18n.SocialStrings
import app.laststream.core.model.MediaType
import app.laststream.core.model.PartyEnd
import app.laststream.core.model.PartyLink
import app.laststream.core.model.PartyMedia
import app.laststream.core.model.PartyNotice
import app.laststream.core.model.PartyNoticeKind
import app.laststream.core.model.PartyParticipant
import app.laststream.core.model.PartyPlayback
import app.laststream.core.model.PartyRoom
import app.laststream.core.model.PartyVisibility
import app.laststream.core.model.PrepStatus
import app.laststream.core.model.RATE_FAST
import app.laststream.core.model.RATE_SLOW
import app.laststream.core.model.TitleSummary
import app.laststream.player.PlayerState
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Lecture synchronisée (gestes locaux, corrections) et textes du salon. */
class PartySyncTest {
    private val fr = SocialStrings.forCode("fr")
    private val playing = PlayerState(positionSec = 100.0, paused = false, started = true)

    @Test
    fun rienAvantLaPremiereImage() {
        val sync = PartySync()
        val idle = PlayerState()
        assertNull(sync.local(idle, idle.copy(paused = false), 250, 0))
        assertEquals(emptyList(), sync.remote(PartyPlayback(true, 0.0, 0, 1), 0, idle, 0))
        assertEquals(emptyList(), sync.remote(null, 0, playing, 0))
    }

    @Test
    fun gestesLocaux() {
        val sync = PartySync()
        assertEquals(LocalIntent.Pause(100.0), sync.local(playing, playing.copy(paused = true), 250, 0))
        assertEquals(LocalIntent.Play(100.0), sync.local(playing.copy(paused = true), playing, 250, 0))
        assertEquals(LocalIntent.Seek(400.0), sync.local(playing, playing.copy(positionSec = 400.0), 250, 0))
        // Avance normale de la lecture : pas un geste.
        assertNull(sync.local(playing, playing.copy(positionSec = 100.25), 250, 0))
        assertNull(sync.local(playing.copy(paused = true), playing.copy(paused = true), 250, 0))
    }

    @Test
    fun nosCorrectionsNeSontPasDesGestes() {
        val sync = PartySync()
        val paused = playing.copy(paused = true)
        assertEquals(listOf(SyncCommand.SetPaused(false)), sync.remote(PartyPlayback(true, 100.0, 1_000, 2), 1_000, paused, 1_000))
        assertNull(sync.local(paused, playing, 250, 1_000))
        val far = sync.remote(PartyPlayback(false, 500.0, 2_000, 3), 2_000, playing.copy(paused = true), 2_000)
        assertEquals(listOf<SyncCommand>(SyncCommand.Seek(500.0)), far)
        assertNull(sync.local(playing.copy(paused = true), playing.copy(paused = true, positionSec = 500.0), 250, 2_000))
    }

    @Test
    fun correctionsDeDerive() {
        val sync = PartySync()
        val pb = PartyPlayback(true, 100.0, 0, 1)
        assertEquals(listOf<SyncCommand>(SyncCommand.Speed(RATE_FAST)), sync.remote(pb, 1_000, playing, 0))
        assertEquals(listOf<SyncCommand>(SyncCommand.Speed(RATE_SLOW)), sync.remote(pb, 0, playing.copy(positionSec = 101.0), 0))
        assertEquals(listOf<SyncCommand>(SyncCommand.Speed(1.0)), sync.remote(pb, 0, playing.copy(speed = RATE_FAST), 0))
        assertEquals(emptyList(), sync.remote(pb, 0, playing, 0))
        assertEquals(listOf(SyncCommand.Seek(110.0), SyncCommand.Speed(1.0)), sync.remote(pb, 10_000, playing.copy(speed = RATE_SLOW), 0))
        assertEquals(emptyList(), sync.remote(pb, 10_000, playing.copy(buffering = true), 0))
    }

    @Test
    fun attenteDeLEchoApresUnGeste() {
        val sync = PartySync()
        sync.local(playing, playing.copy(paused = true), 250, 5_000)
        val pb = PartyPlayback(true, 100.0, 5_000, 1)
        assertEquals(emptyList(), sync.remote(pb, 5_500, playing.copy(paused = true), 5_500))
        assertTrue(sync.remote(pb, 5_000 + LOCAL_HOLD_MS, playing.copy(paused = true), 5_000 + LOCAL_HOLD_MS).isNotEmpty())
    }

    @Test
    fun evenementsDuSalon() {
        assertEquals("Hugo a mis en pause · 1:05", noticeText(PartyNotice(PartyNoticeKind.Pause, "Hugo", 65.0), fr))
        assertEquals("Hugo a relancé la lecture", noticeText(PartyNotice(PartyNoticeKind.Play, "Hugo", 0.0), fr))
        assertEquals("Hugo a reculé de 10 s", noticeText(PartyNotice(PartyNoticeKind.Seek, "Hugo", 0.0, -10.0), fr))
        assertEquals("Hugo a avancé de 1:30", noticeText(PartyNotice(PartyNoticeKind.Seek, "Hugo", 0.0, 90.0), fr))
        assertEquals("Hugo a changé de position · 2:00", noticeText(PartyNotice(PartyNoticeKind.Seek, "Hugo", 120.0), fr))
        assertEquals("Hugo a rejoint le salon", noticeText(PartyNotice(PartyNoticeKind.Join, "Hugo", 0.0), fr))
        assertEquals("Hugo a quitté le salon", noticeText(PartyNotice(PartyNoticeKind.Leave, "Hugo", 0.0), fr))
    }

    @Test
    fun finsEtConnexion() {
        assertEquals(fr.roomClosed, endText(PartyEnd.Ended, fr))
        assertEquals(fr.kicked, endText(PartyEnd.Banned, fr))
        assertEquals(fr.roomIsFull, endText(PartyEnd.Full, fr))
        assertEquals(fr.youLeft, endText(PartyEnd.Closed, fr))
        assertEquals(fr.cannotJoin, endText(PartyEnd.Replaced, fr))
        assertEquals(fr.connecting, linkText(PartyLink.Reconnecting, fr))
        assertEquals(fr.disconnected, linkText(PartyLink.Closed, fr))
        assertEquals("", linkText(PartyLink.Open, fr))
    }

    @Test
    fun participantsEtCompteARebours() {
        val host = PartyParticipant("Démo", "#111111", host = true)
        val ready = PartyParticipant("Camille", "#111111", ready = true, status = PrepStatus.Ready)
        val buffering = PartyParticipant("Hugo", "#111111", guest = true, status = PrepStatus.Buffering)
        assertEquals(listOf(fr.searchingSource, fr.ready, fr.buffering), listOf(host, ready, buffering).map { prepText(it, fr) })
        assertEquals("1 prêts sur 3", readyLine(listOf(host, ready, buffering), fr))
        assertEquals(fr.everyoneReady, readyLine(listOf(ready), fr))
        assertEquals("Démo (Moi) · hôte", participantLabel(host, true, fr))
        assertEquals("Hugo · invité", participantLabel(buffering, false, fr))
        assertEquals(5, countdownLeft(10_000, 5_500))
        assertNull(countdownLeft(10_000, 10_000))
        assertNull(countdownLeft(null, 0))
        assertEquals("45 s", deltaLabel(-45.0))
    }

    @Test
    fun lectureLocaleDUnSalon() {
        val movie = PartyRoom("r", "Dune", "Démo", PartyMedia(MediaType.Movie, "438631", season = 1, episode = 2), PartyVisibility.Public, posterUrl = "p")
        val req = playRequestOf(movie, 42.0)!!
        assertEquals(TitleSummary("438631", MediaType.Movie, "Dune", posterUrl = "p"), req.title)
        assertNull(req.season)
        assertEquals(42.0, req.startSec)
        val show = movie.copy(media = PartyMedia(MediaType.Series, "1", season = 2, episode = 3))
        assertEquals(2 to 3, playRequestOf(show, 0.0)!!.let { it.season to it.episode })
        assertNull(playRequestOf(movie.copy(media = PartyMedia(MediaType.Movie, null)), 0.0))
    }

    @Test
    fun brouillonDeSalon() {
        val d = PartyDraft()
        assertNull(d.toNewParty())
        d.title = TitleSummary("1", MediaType.Series, "Severance")
        d.season = 2
        d.episode = 5
        d.public = true
        val p = d.toNewParty()!!
        assertEquals(PartyVisibility.Public, p.visibility)
        assertEquals(2 to 5, p.season to p.episode)
        d.title = TitleSummary("2", MediaType.Movie, "Dune")
        d.public = false
        assertEquals(PartyVisibility.Private to null, d.toNewParty()!!.let { it.visibility to it.season })
    }
}
