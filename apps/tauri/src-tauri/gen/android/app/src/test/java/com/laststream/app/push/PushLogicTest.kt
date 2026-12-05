package com.laststream.app.push

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PushLogicTest {
    @Test
    fun routeInterneSeulement() {
        assertEquals("#/retro/2026-11", PushLogic.safeRoute("#/retro/2026-11"))
        assertEquals("#/settings", PushLogic.safeRoute("#/settings"))
        assertNull(PushLogic.safeRoute(null))
        assertNull(PushLogic.safeRoute("https://exemple.com/#/retro"))
        assertNull(PushLogic.safeRoute("javascript:alert(1)"))
        assertNull(PushLogic.safeRoute("#/retro/<script>"))
        assertNull(PushLogic.safeRoute("#/" + "a".repeat(300)))
    }

    @Test
    fun identifiantStableParEtiquette() {
        assertEquals(PushLogic.notificationId("laststream-recap-2026-11"), PushLogic.notificationId("laststream-recap-2026-11"))
        assert(PushLogic.notificationId("laststream-recap-2026-11") >= 0)
        assert(PushLogic.notificationId(null) >= 0)
    }
}
