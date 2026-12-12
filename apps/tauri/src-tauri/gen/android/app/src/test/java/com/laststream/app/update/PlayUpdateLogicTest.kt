package com.laststream.app.update

import com.google.android.play.core.install.model.AppUpdateType
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PlayUpdateLogicTest {
    @Test fun nothingToInstall() {
        assertNull(PlayUpdateLogic.chooseType(available = false, immediate = true, flexible = true))
        assertNull(PlayUpdateLogic.chooseType(available = true, immediate = false, flexible = false))
    }

    @Test fun prefersFullScreenThenBackground() {
        assertEquals(AppUpdateType.IMMEDIATE, PlayUpdateLogic.chooseType(available = true, immediate = true, flexible = true))
        assertEquals(AppUpdateType.FLEXIBLE, PlayUpdateLogic.chooseType(available = true, immediate = false, flexible = true))
    }
}
