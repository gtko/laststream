package app.laststream.ui

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class SmokeProbeTest {
    @Test
    fun missingModulesRendLesModulesAbsentsDansLOrdreDemande() {
        val absent = setOf("java.management", "jdk.unsupported")
        val missing = SmokeProbe.missingModules(listOf("java.desktop", "java.management", "java.xml", "jdk.unsupported")) { it !in absent }
        assertEquals(listOf("java.management", "jdk.unsupported"), missing)
    }

    @Test
    fun missingModulesEstVideQuandTousLesModulesSontPresents() {
        assertEquals(emptyList(), SmokeProbe.missingModules(SmokeProbe.REQUIRED_MODULES) { true })
    }

    @Test
    fun playerClassesOkEstFauxSiUneClasseNeChargePas() {
        assertFalse(SmokeProbe.playerClassesOk("app.laststream.player.mpv.MpvPlayerEngine : erreur", emptyList()))
    }

    @Test
    fun playerClassesOkEstFauxSiUnModuleManque() {
        assertFalse(SmokeProbe.playerClassesOk(null, listOf("java.management")))
    }

    @Test
    fun playerClassesOkEstVraiQuandToutVaBien() {
        assertTrue(SmokeProbe.playerClassesOk(null, emptyList()))
    }
}
