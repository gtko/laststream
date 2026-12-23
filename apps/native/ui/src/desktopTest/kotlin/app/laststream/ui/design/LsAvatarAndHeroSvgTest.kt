package app.laststream.ui.design

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.Account
import app.laststream.core.model.Profile
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.FakeNavigator
import app.laststream.ui.screens.ScreenGraph
import app.laststream.ui.screens.auth.ProfilePickerScreen
import app.laststream.ui.screens.social.AvatarVisual
import app.laststream.ui.screens.social.avatarVisual
import app.laststream.ui.shell.MobileTopBar
import app.laststream.ui.shell.buildImageLoader
import coil3.PlatformContext
import coil3.SingletonImageLoader
import java.io.File
import javax.imageio.ImageIO
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue

@OptIn(ExperimentalTestApi::class)
class LsAvatarAndHeroSvgTest {
    @Test
    fun resolveAvatarSpecHandlesAllFormats() {
        val hero = assertIs<LsAvatarSpec.Hero>(resolveAvatarSpec("Alex", "hero:scifi:Cyra"))
        assertEquals("scifi", hero.family)
        assertEquals("Cyra", hero.seed)

        val dice = assertIs<LsAvatarSpec.Remote>(resolveAvatarSpec("Luna", "dicebear:lorelei:Luna"))
        assertTrue(dice.url.startsWith("https://api.dicebear.com/9.x/lorelei/svg?seed=Luna"))

        val https = assertIs<LsAvatarSpec.Remote>(resolveAvatarSpec("Alex", "https://cdn.example/a.svg"))
        assertEquals("https://cdn.example/a.svg", https.url)

        val glyph = assertIs<LsAvatarSpec.Glyph>(resolveAvatarSpec("Camille", "🦊"))
        assertEquals("🦊", glyph.text)

        assertIs<LsAvatarSpec.Initial>(resolveAvatarSpec("Alex", "col:pokemon:pikachu"))
        assertIs<LsAvatarSpec.Initial>(resolveAvatarSpec("Alex", "dicebear:invalid:Luna"))
        assertEquals("?", assertIs<LsAvatarSpec.Initial>(resolveAvatarSpec("   ", null)).letter)
    }

    @Test
    fun socialAvatarVisualSupportsHeroAndDicebear() {
        val h = assertIs<AvatarVisual.Hero>(avatarVisual("Alex", "hero:heros:Nova"))
        assertEquals("heros", h.family)
        val d = assertIs<AvatarVisual.Image>(avatarVisual("Luna", "dicebear:bottts:Pixel"))
        assertTrue(d.url.contains("api.dicebear.com/9.x/bottts/svg"))
    }

    @Test
    fun heroAvatarSvgIsDeterministicAndValidPerFamily() {
        val svgs = listOf("heros", "vilains", "scifi", "fantasy").map { fam ->
            val a = HeroAvatarSvg.render(fam, "Nova")
            val b = HeroAvatarSvg.render(fam, "Nova")
            assertEquals(a, b)
            assertTrue(a.startsWith("<svg "))
            assertTrue(a.endsWith("</svg>"))
            a
        }
        assertEquals(4, svgs.toSet().size)
        assertNotEquals(HeroAvatarSvg.render("heros", "Nova"), HeroAvatarSvg.render("heros", "Blaze"))
        assertEquals(
            "https://api.dicebear.com/9.x/lorelei/png?seed=Nova&scale=70",
            dicebearSvgToPng("https://api.dicebear.com/9.x/lorelei/svg?seed=Nova&scale=70"),
        )
        assertEquals("https://cdn.example/a.png", dicebearSvgToPng("https://cdn.example/a.png"))
        assertEquals("https://cdn.example/a.svg", platformAvatarUrl("https://cdn.example/a.svg"))
    }

    @Test
    fun heroCanvasCoversAllEmblemsAndMasks() {
        runDesktopComposeUiTest(800, 200) {
            setContent {
                LsTheme(LsDevice.Desktop) {
                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        for (seed in 1..12) {
                            LsAvatar("H$seed", Color(0xFFFF5A36), avatarUrl = "hero:heros:S$seed", size = 32.dp)
                            LsAvatar("S$seed", Color(0xFF0EA5E9), avatarUrl = "hero:scifi:S$seed", size = 32.dp)
                        }
                        LsAvatar("V", Color(0xFF7C3AED), avatarUrl = "hero:vilains:Apex", size = 32.dp)
                        LsAvatar("F", Color(0xFFB45309), avatarUrl = "hero:fantasy:Rune", size = 32.dp)
                    }
                }
            }
            waitForIdle()
            assertTrue(onRoot().captureToImage().width > 0)
        }
    }

    @Test
    fun avatarsRenderInProfilePickerRailTopBarAndTabBar() {
        Strings.current = Strings.fr
        SingletonImageLoader.setSafe { buildImageLoader(PlatformContext.INSTANCE, null, 32L * 1024 * 1024, 2) }
        val account = Account(
            id = "acc",
            email = "alex@laststream.app",
            profiles = listOf(
                Profile("p1", "Alex", avatarUrl = "hero:heros:Aegis", color = "#FF5A36", isMain = true, avatar = "hero:heros:Aegis"),
                Profile("p2", "Camille", avatarUrl = "hero:scifi:Cyra", color = "#2F6F73", avatar = "hero:scifi:Cyra"),
                Profile("p3", "Léo", avatarUrl = "hero:fantasy:Rune", color = "#7C5CFF", kid = true, avatar = "hero:fantasy:Rune"),
                Profile("p4", "Umbra", avatarUrl = "hero:vilains:Umbra", color = "#F5B700", hasPin = true, avatar = "hero:vilains:Umbra"),
            ),
        )
        runDesktopComposeUiTest(1440, 900) {
            mainClock.autoAdvance = false
            val graph = ScreenGraph(null)
            setContent {
                LsTheme(LsDevice.Desktop) {
                    CompositionLocalProvider(LocalAppGraph provides graph, LocalNavigator provides FakeNavigator()) {
                        ProfilePickerScreen(account, graph.auth)
                    }
                }
            }
            repeat(24) {
                mainClock.advanceTimeBy(100)
                Thread.sleep(20)
            }
            waitForIdle()
            assertTrue(onAllNodes(hasText("Alex")).fetchSemanticsNodes().isNotEmpty())
            assertTrue(onAllNodes(hasText("Umbra")).fetchSemanticsNodes().isNotEmpty())

            val outDir = System.getProperty("screens.out")?.let(::File)?.apply { mkdirs() }
            if (outDir != null) {
                val png = File(outDir, "bureau-profils-avatars-1440x900.png")
                ImageIO.write(onRoot().captureToImage().toAwtImage(), "png", png)
                assertTrue(png.length() > 0)
            }
        }

        runDesktopComposeUiTest(600, 300) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(LsDevice.Phone) {
                    CompositionLocalProvider(LocalAppGraph provides ScreenGraph(null)) {
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            LsAvatar("Alex", Color(0xFFFF5A36), avatarUrl = "hero:heros:Aegis", size = 48.dp, round = true)
                            LsAvatar("Camille", Color(0xFF2F6F73), avatarUrl = "🦊", size = 48.dp, round = false)
                            MobileTopBar(Route.Home, {}, "Alex", Color(0xFFFF5A36), {}, profileAvatarUrl = "hero:heros:Aegis")
                        }
                    }
                }
            }
            repeat(10) { mainClock.advanceTimeBy(50); Thread.sleep(10) }
            waitForIdle()
            assertTrue(onAllNodes(hasText("🦊")).fetchSemanticsNodes().isNotEmpty())
        }
    }
}
