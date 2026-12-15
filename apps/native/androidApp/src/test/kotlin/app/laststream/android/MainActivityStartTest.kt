package app.laststream.android

import android.view.ViewGroup
import androidx.lifecycle.Lifecycle
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * L'activité démarre jusqu'à l'interface Compose (Robolectric, sans appareil) : création, graphe réel, lecteur
 * (préchauffage sans libmpv native sur la JVM : il échoue proprement), setContent, reprise. Tests unitaires de la
 * variante debug (seule variante testée par AGP) : le code est le même qu'en release avant R8. Le code réduit par R8
 * n'est pas exécutable hors d'un appareil : scripts/check-apk-r8.sh vérifie à sa place ce que R8 doit garder.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class MainActivityStartTest {
    @Test
    fun demarreJusquAuContenuCompose() {
        val controller = Robolectric.buildActivity(MainActivity::class.java).setup()
        val activity = controller.get()
        assertEquals(Lifecycle.State.RESUMED, activity.lifecycle.currentState)
        val content = activity.findViewById<ViewGroup>(android.R.id.content)
        assertTrue("contenu Compose posé par setContent", content.childCount > 0)
        assertTrue("vue Compose", content.getChildAt(0).javaClass.name.contains("ComposeView"))
        controller.pause().stop().destroy()
    }
}
