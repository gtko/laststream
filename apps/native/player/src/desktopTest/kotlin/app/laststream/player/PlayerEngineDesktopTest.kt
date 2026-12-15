package app.laststream.player

import app.laststream.player.mpv.MpvLoader
import kotlin.test.Test
import kotlin.test.assertEquals

class PlayerEngineDesktopTest {
    @Test
    fun desktopLibmpvLoadErrorNestNulleQueSiLeChargementEchoue() {
        // Vrai avec ou sans libmpv sur la machine : le diagnostic suit exactement le résultat du chargement.
        assertEquals(MpvLoader.loaded.isFailure, desktopLibmpvLoadError() != null)
    }
}
