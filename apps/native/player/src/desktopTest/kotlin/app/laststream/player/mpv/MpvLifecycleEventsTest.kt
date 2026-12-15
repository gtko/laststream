package app.laststream.player.mpv

import app.laststream.player.LifecycleEvent
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class MpvLifecycleEventsTest {
    @Test
    fun pauseVraiEstUnePauseEtFauxUneReprise() {
        assertEquals(LifecycleEvent.Pause, MpvLifecycleEvents.eventFor("pause", value = true, buffering = false))
        assertEquals(LifecycleEvent.Resume, MpvLifecycleEvents.eventFor("pause", value = false, buffering = false))
    }

    @Test
    fun pauseSansValeurEstUneReprise() {
        assertEquals(LifecycleEvent.Resume, MpvLifecycleEvents.eventFor("pause", value = null, buffering = true))
    }

    @Test
    fun cacheEtRechercheSuiventLeTamponNonLaValeur() {
        for (name in listOf("paused-for-cache", "seeking")) {
            assertEquals(LifecycleEvent.BufferStall, MpvLifecycleEvents.eventFor(name, value = null, buffering = true), name)
            assertEquals(LifecycleEvent.BufferOk, MpvLifecycleEvents.eventFor(name, value = true, buffering = false), name)
        }
    }

    @Test
    fun lesAutresProprietesNOntPasDEvenementDeCycleDeVie() {
        for (name in listOf("time-pos", "volume", "dwidth", "eof-reached")) {
            assertNull(MpvLifecycleEvents.eventFor(name, value = true, buffering = true), name)
        }
    }
}
