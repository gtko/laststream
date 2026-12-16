package app.laststream.ui.screens.discover

import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.StreamingService
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.FakeNavigator
import app.laststream.ui.screens.ScreenGraph
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Tests unitaires et Compose UI des logos de marque et animations des cartes de services. */
@OptIn(ExperimentalTestApi::class, ExperimentalLayoutApi::class)
class ServiceCardTest {
    @Test
    fun serviceBrandResoutTousLesServicesConnusEtRepliGenerique() {
        val known = listOf(
            "netflix" to ServiceLogoKind.Netflix,
            "prime-video" to ServiceLogoKind.PrimeVideo,
            "disney-plus" to ServiceLogoKind.DisneyPlus,
            "apple-tv-plus" to ServiceLogoKind.AppleTvPlus,
            "canal-plus" to ServiceLogoKind.CanalPlus,
            "max" to ServiceLogoKind.Max,
            "paramount-plus" to ServiceLogoKind.ParamountPlus,
            "crunchyroll" to ServiceLogoKind.Crunchyroll,
            "arte" to ServiceLogoKind.Arte,
            "france-tv" to ServiceLogoKind.FranceTv,
            "ocs" to ServiceLogoKind.Ocs,
            "adn" to ServiceLogoKind.Adn,
            "mubi" to ServiceLogoKind.Mubi,
            "pluto-tv" to ServiceLogoKind.PlutoTv,
        )
        known.forEach { (slug, expected) ->
            assertEquals(expected, serviceBrand(" $slug ".uppercase(), "#111111").kind)
        }
        val generic = serviceBrand("service-inconnu", "#224466", outline = true)
        assertEquals(ServiceLogoKind.Generic, generic.kind)
        assertTrue(generic.outline)
        assertEquals(1.07f, serviceCardGrow(isTv = true))
        assertEquals(1.05f, serviceCardGrow(isTv = false))
    }

    @Test
    fun cartesDeServicesAffichentLogosEtRespectentReducedMotion() {
        Strings.current = Strings.forLanguage("fr")
        val services = listOf(
            StreamingService("netflix", "Netflix", "#E50914", false, listOf(8)),
            StreamingService("prime-video", "Prime Video", "#00A8E1", false, listOf(119)),
            StreamingService("disney-plus", "Disney+", "#113CCF", false, listOf(337)),
            StreamingService("apple-tv-plus", "Apple TV+", "#1D1D1F", true, listOf(350)),
            StreamingService("canal-plus", "Canal+", "#000000", true, listOf(381)),
            StreamingService("max", "Max", "#002BE7", false, listOf(1899)),
            StreamingService("paramount-plus", "Paramount+", "#0064FF", false, listOf(531)),
            StreamingService("crunchyroll", "Crunchyroll", "#F47521", false, listOf(283)),
            StreamingService("arte", "Arte", "#FA481C", false, listOf(234)),
            StreamingService("france-tv", "France TV", "#001E5A", false, listOf(236)),
            StreamingService("ocs", "OCS", "#FF6600", false, listOf(56)),
            StreamingService("adn", "ADN", "#0088FF", false, listOf(415)),
            StreamingService("mubi", "MUBI", "#001489", false, listOf(11)),
            StreamingService("pluto-tv", "Pluto TV", "#FFF200", false, listOf(300)),
            StreamingService("autre", "Autre Service", "#445566", false, listOf(999)),
        )
        val clicked = mutableListOf<String>()
        runDesktopComposeUiTest(1440, 900) {
            setContent {
                LsTheme(LsDevice.Desktop, lite = true) {
                    FlowRow {
                        services.forEach { s ->
                            ServiceCard(s, { clicked += s.slug }, width = 200.dp)
                        }
                    }
                }
            }
            assertTrue(onAllNodes(hasText("NETFLIX")).fetchSemanticsNodes().isNotEmpty())
            assertTrue(onAllNodes(hasText("prime video")).fetchSemanticsNodes().isNotEmpty())
            assertTrue(onAllNodes(hasText("Crunchyroll")).fetchSemanticsNodes().isNotEmpty())
            assertTrue(onAllNodes(hasText("Autre Service")).fetchSemanticsNodes().isNotEmpty())
            onAllNodes(hasContentDescription("Disney+"))[0].performClick()
            assertEquals(listOf("disney-plus"), clicked)
        }
    }

    @Test
    fun servicesScreenNavigueVersPageService() {
        Strings.current = Strings.forLanguage("fr")
        val nav = FakeNavigator()
        runDesktopComposeUiTest(1440, 900) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(LsDevice.Desktop) {
                    CompositionLocalProvider(LocalAppGraph provides ScreenGraph(null), LocalNavigator provides nav) {
                        ServicesScreen()
                    }
                }
            }
            repeat(12) { mainClock.advanceTimeBy(50); Thread.sleep(5) }
            onAllNodes(hasContentDescription("Netflix"))[0].performClick()
            repeat(4) { mainClock.advanceTimeBy(50); Thread.sleep(5) }
            assertTrue(Route.Service("netflix") in nav.history)
        }
    }
}
