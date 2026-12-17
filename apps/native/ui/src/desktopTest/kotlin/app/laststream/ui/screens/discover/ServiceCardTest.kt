package app.laststream.ui.screens.discover

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performMouseInput
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.StreamingService
import app.laststream.ui.design.InputMode
import app.laststream.ui.design.InputModeState
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.FakeNavigator
import app.laststream.ui.screens.ScreenGraph
import coil3.ColorImage
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.SingletonImageLoader
import coil3.Uri
import coil3.decode.DataSource
import coil3.fetch.Fetcher
import coil3.fetch.ImageFetchResult
import kotlinx.coroutines.Dispatchers
import java.awt.image.BufferedImage
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Tests unitaires et Compose UI des logos officiels, replis et animations des cartes de services. */
@OptIn(ExperimentalTestApi::class, ExperimentalLayoutApi::class)
class ServiceCardTest {
    private fun ensureTestImageLoader() {
        SingletonImageLoader.setSafe {
            ImageLoader.Builder(PlatformContext.INSTANCE)
                .coroutineContext(Dispatchers.Unconfined)
                .components {
                    add(
                        Fetcher.Factory<Uri> { data, _, _ ->
                            Fetcher {
                                val url = data.toString()
                                if ("fail" in url) error("offline_logo")
                                ImageFetchResult(
                                    image = ColorImage(color = 0xFFE50914.toInt(), width = 96, height = 96),
                                    isSampled = false,
                                    dataSource = DataSource.MEMORY,
                                )
                            }
                        },
                    )
                }
                .build()
        }
    }

    private fun ComposeUiTest.advanceFrames(ms: Long, step: Long = 20L) {
        repeat((ms / step).toInt()) {
            mainClock.advanceTimeBy(step)
            Thread.sleep(2)
        }
        waitForIdle()
    }

    private fun imagesDiffer(a: BufferedImage, b: BufferedImage): Boolean {
        if (a.width != b.width || a.height != b.height) return true
        for (y in 0 until a.height step 2) {
            for (x in 0 until a.width step 2) {
                if (a.getRGB(x, y) != b.getRGB(x, y)) return true
            }
        }
        return false
    }

    @Test
    fun serviceBrandEtCouleursDeFondCouvrentConnusNeutresEtGeneriques() {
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
        val outlinedKnown = serviceBrand("netflix", "#E50914", outline = true)
        assertTrue(outlinedKnown.outline)

        val generic = serviceBrand("service-inconnu", "#224466", outline = true)
        assertEquals(ServiceLogoKind.Generic, generic.kind)
        assertTrue(generic.outline)
        assertEquals(1.07f, serviceCardGrow(isTv = true))
        assertEquals(1.05f, serviceCardGrow(isTv = false))
        assertEquals(82.dp, serviceLogoSizeDp(isMobile = false))
        assertEquals(60.dp, serviceLogoSizeDp(isMobile = true))
        assertEquals(18.dp, serviceLogoRadiusDp(isMobile = false))
        assertEquals(14.dp, serviceLogoRadiusDp(isMobile = true))

        val nfBrand = serviceBrand("netflix", "#E50914")
        val nfOfficial = serviceCardBackgroundColors(
            StreamingService("netflix", "Netflix", "#E50914", false, listOf(8), "https://cdn/nf.jpg"),
            nfBrand,
            showOfficialLogo = true,
        )
        assertEquals(Color(0xFFE50914) to Color(0xFFE50914), nfOfficial)

        val nfFallback = serviceCardBackgroundColors(
            StreamingService("netflix", "Netflix", "#E50914", false, listOf(8)),
            nfBrand,
            showOfficialLogo = false,
        )
        assertEquals(nfBrand.start to nfBrand.end, nfFallback)

        val frBrand = serviceBrand("france-tv", "#17151f")
        val frNeutral = serviceCardBackgroundColors(
            StreamingService("france-tv", "France TV", "#17151f", false, listOf(236), "https://cdn/fr.png"),
            frBrand,
            showOfficialLogo = true,
        )
        assertEquals(frBrand.start to frBrand.end, frNeutral)

        val badHex = serviceCardBackgroundColors(
            StreamingService("netflix", "Netflix", "bad", false, listOf(8), "https://cdn/nf.jpg"),
            nfBrand,
            showOfficialLogo = true,
        )
        assertEquals(nfBrand.start to nfBrand.end, badHex)
    }

    @Test
    fun logoOfficielEstPrioritaireEtBasculeSurRepliSiAbsentOuEnErreur() {
        Strings.current = Strings.forLanguage("fr")
        ensureTestImageLoader()
        val services = listOf(
            StreamingService("netflix", "Netflix", "#E50914", false, listOf(8), logoUrl = "https://image.tmdb.org/t/p/w500/netflix.jpg"),
            StreamingService("canal-plus", "Canal+", "#000000", true, listOf(381), logoUrl = "https://image.tmdb.org/t/p/w500/canal.png"),
            StreamingService("france-tv", "France TV", "#17151f", false, listOf(236), logoUrl = "https://image.tmdb.org/t/p/w500/fr.png"),
            StreamingService("prime-video", "Prime Video", "#00A8E1", false, listOf(119), logoUrl = "https://image.tmdb.org/t/p/w500/fail-prime.jpg"),
            StreamingService("disney-plus", "Disney+", "#113CCF", false, listOf(337), logoUrl = "   "),
        )
        val clicked = mutableListOf<String>()
        runDesktopComposeUiTest(1440, 900) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(LsDevice.Desktop, lite = false) {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        services.forEach { s -> ServiceCard(s, { clicked += s.slug }, width = 220.dp) }
                    }
                }
            }
            advanceFrames(600)

            // Logos officiels chargés : LsImage est rendu sans le repli texte.
            assertTrue(onAllNodes(hasTestTag("service-logo-netflix"), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty())
            assertTrue(onAllNodes(hasTestTag("service-logo-canal-plus"), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty())
            assertTrue(onAllNodes(hasTestTag("service-logo-france-tv"), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty())
            assertTrue(onAllNodes(hasText("NETFLIX")).fetchSemanticsNodes().isEmpty())

            // Logo en erreur et logo vide : bascule sur ServiceBrandMark.
            assertTrue(onAllNodes(hasTestTag("service-logo-prime-video"), useUnmergedTree = true).fetchSemanticsNodes().isEmpty())
            assertTrue(onAllNodes(hasText("prime video")).fetchSemanticsNodes().isNotEmpty())
            assertTrue(onAllNodes(hasTestTag("service-logo-disney-plus"), useUnmergedTree = true).fetchSemanticsNodes().isEmpty())
            assertTrue(onAllNodes(hasText("Disney")).fetchSemanticsNodes().isNotEmpty())

            onAllNodes(hasContentDescription("Netflix"))[0].performClick()
            assertEquals(listOf("netflix"), clicked)
        }
    }

    @Test
    fun cartesSansLogoAffichentTousLesReplisEtVersionMobile() {
        Strings.current = Strings.forLanguage("fr")
        ensureTestImageLoader()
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
                        services.forEach { s -> ServiceCard(s, { clicked += s.slug }, width = 200.dp) }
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

        runDesktopComposeUiTest(400, 300) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(LsDevice.Phone, lite = false) {
                    ServiceCard(
                        StreamingService("netflix", "Netflix", "#E50914", false, listOf(8), "https://image.tmdb.org/t/p/w500/nf.png"),
                        {},
                        width = 180.dp,
                    )
                }
            }
            advanceFrames(500)
            assertTrue(onAllNodes(hasTestTag("service-logo-netflix"), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty())
            assertTrue(onAllNodes(hasText("NETFLIX")).fetchSemanticsNodes().isEmpty())
        }
    }

    @Test
    fun animationsSurvolEtFocusSAnimentEtRespectentReducedMotion() {
        Strings.current = Strings.forLanguage("fr")
        ensureTestImageLoader()
        val netflix = StreamingService("netflix", "Netflix", "#E50914", false, listOf(8), "https://image.tmdb.org/t/p/w500/nf.png")
        val canal = StreamingService("canal-plus", "Canal+", "#000000", true, listOf(381), "https://image.tmdb.org/t/p/w500/c.png")

        // 1. reducedMotion = false : le survol déclenche zoom, soulèvement, halo, bordure et balayage diagonal.
        runDesktopComposeUiTest(540, 220) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(LsDevice.Desktop, lite = false, reducedMotion = false) {
                    Box(Modifier.padding(24.dp)) {
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                            ServiceCard(netflix, {}, width = 220.dp)
                            ServiceCard(canal, {}, width = 220.dp)
                        }
                    }
                }
            }
            advanceFrames(600)
            val idle = onRoot().captureToImage().toAwtImage()

            onAllNodes(hasContentDescription("Netflix"))[0].performMouseInput { enter(center) }
            advanceFrames(180)
            val midSweep = onRoot().captureToImage().toAwtImage()

            advanceFrames(520)
            val settled = onRoot().captureToImage().toAwtImage()

            assertTrue(imagesDiffer(idle, midSweep), "Le balayage et le zoom doivent animer la carte dès l'entrée du survol")
            assertTrue(imagesDiffer(idle, settled), "L'état actif stabilisé doit rester visuellement distinct du repos")
            assertTrue(imagesDiffer(midSweep, settled), "Le balayage diagonal doit traverser la tuile puis disparaître")

            onAllNodes(hasContentDescription("Netflix"))[0].performMouseInput { exit() }
            advanceFrames(400)
            val afterExit = onRoot().captureToImage().toAwtImage()
            assertTrue(imagesDiffer(settled, afterExit), "La sortie du survol doit ramener la carte à son état repos")
        }

        // 2. reducedMotion = true : aucune animation progressive au survol.
        runDesktopComposeUiTest(320, 200) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(LsDevice.Desktop, lite = false, reducedMotion = true) {
                    Box(Modifier.padding(24.dp)) {
                        ServiceCard(netflix, {}, width = 220.dp)
                    }
                }
            }
            advanceFrames(200)
            onAllNodes(hasContentDescription("Netflix"))[0].performMouseInput { enter(center) }
            advanceFrames(40)
            val immediate = onRoot().captureToImage().toAwtImage()
            advanceFrames(600)
            val later = onRoot().captureToImage().toAwtImage()
            assertFalse(imagesDiffer(immediate, later), "Avec reducedMotion=true, aucune animation ne doit évoluer dans le temps")
        }

        // 3. Focus TV : activation par focus télécommande.
        val requester = FocusRequester()
        runDesktopComposeUiTest(320, 200) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(LsDevice.Tv, lite = false, inputMode = InputModeState(InputMode.Remote)) {
                    Box(Modifier.padding(24.dp)) {
                        ServiceCard(canal, {}, Modifier.focusRequester(requester), width = 220.dp)
                    }
                }
            }
            advanceFrames(500)
            val beforeFocus = onRoot().captureToImage().toAwtImage()
            runOnIdle { requester.requestFocus() }
            advanceFrames(300)
            val focused = onRoot().captureToImage().toAwtImage()
            assertTrue(imagesDiffer(beforeFocus, focused), "Le focus télécommande doit activer l'animation de la carte")
        }
    }

    @Test
    fun servicesScreenNavigueVersPageService() {
        Strings.current = Strings.forLanguage("fr")
        ensureTestImageLoader()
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
            advanceFrames(600)
            onAllNodes(hasContentDescription("Netflix"))[0].performClick()
            advanceFrames(200)
            assertTrue(Route.Service("netflix") in nav.history)
        }
    }
}
