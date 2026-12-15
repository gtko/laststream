package app.laststream.ui

import app.laststream.player.desktopLibmpvLoadError
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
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

    @Test
    fun playerClassErrorRendLaPremiereClasseQuiNeSeChargePasAvecSonErreur() {
        val error = SmokeProbe.playerClassError(listOf("a.A", "b.B", "c.C")) { name ->
            check(name == "a.A") { "manquante" }
        }
        assertEquals("b.B : java.lang.IllegalStateException: manquante", error)
    }

    @Test
    fun playerClassErrorEstNullQuandToutesLesClassesSeChargent() {
        assertNull(SmokeProbe.playerClassError(listOf("a.A", "b.B")) { })
    }

    @Test
    fun playerClassErrorParDefautTrouveLesClassesDuLecteurDansLeClasspath() {
        assertNull(SmokeProbe.playerClassError(), "les classes du lecteur se chargent dans le classpath de test")
    }

    @Test
    fun libmpvErrorRendLaRaisonDeLEchecOuNull() {
        assertEquals("libmpv absent", SmokeProbe.libmpvError { "libmpv absent" })
        assertNull(SmokeProbe.libmpvError { null })
    }

    @Test
    fun libmpvErrorParDefautSuitLeChargementReel() {
        assertEquals(desktopLibmpvLoadError(), SmokeProbe.libmpvError())
    }

    @Test
    fun missingRuntimeModulesRendTousLesModulesRequisSiLaCoucheEstVide() {
        assertEquals(SmokeProbe.REQUIRED_MODULES, SmokeProbe.missingRuntimeModules { ModuleLayer.empty() })
    }

    @Test
    fun missingRuntimeModulesParDefautInterrogeLaCoucheDeDemarrage() {
        val expected = SmokeProbe.REQUIRED_MODULES.filterNot { ModuleLayer.boot().findModule(it).isPresent }
        assertEquals(expected, SmokeProbe.missingRuntimeModules())
    }
}
