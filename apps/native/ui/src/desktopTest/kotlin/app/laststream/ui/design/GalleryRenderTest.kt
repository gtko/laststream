package app.laststream.ui.design

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.painter.BitmapPainter
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.graphics.toComposeImageBitmap
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.runDesktopComposeUiTest
import org.jetbrains.skia.Image
import java.io.File
import javax.imageio.ImageIO
import kotlin.test.Test
import kotlin.test.assertTrue

/**
 * Rend la galerie du design system en PNG (apps/native/ui/build/gallery/) pour la comparer aux captures de l'app web
 * (apps/web/tests/visual/{tv,desktop,mobile}). Images de démonstration : affiches du catalogue factice du site
 * (apps/site/guides-capture/posters), absentes = replis typographiques.
 */
@OptIn(ExperimentalTestApi::class)
class GalleryRenderTest {
    private val out = File(System.getProperty("gallery.out") ?: "build/gallery").apply { mkdirs() }
    private val artDir = System.getProperty("gallery.art")?.let(::File)

    private val cache = HashMap<String, Painter?>()
    private fun load(path: String): Painter? = cache.getOrPut(path) {
        val f = artDir?.resolve(path)
        if (f == null || !f.isFile) null else BitmapPainter(Image.makeFromEncoded(f.readBytes()).toComposeImageBitmap())
    }

    private val art = GalleryArt(
        poster = { id -> load("titres/$id.webp") },
        backdrop = { id -> load("fonds/$id.webp") },
    )

    private fun render(name: String, width: Int, height: Int, settleMs: Long = 2500, content: @Composable () -> Unit) = runDesktopComposeUiTest(width, height) {
        mainClock.autoAdvance = false
        setContent(content)
        repeat((settleMs / 100).toInt()) {
            mainClock.advanceTimeBy(100)
        }
        val image = onRoot().captureToImage().toAwtImage()
        val file = File(out, "$name.png")
        ImageIO.write(image, "png", file)
        assertTrue(file.length() > 0, "capture vide : $file")
    }

    private fun remote() = InputModeState(InputMode.Remote)

    @Test
    fun tvHome() = render("tv-accueil-1280x720", 1280, 720) {
        LsTheme(LsDevice.Tv, tvWidth = LsTvWidth.SMALL) { DesignGallery(art = art, section = GallerySection.Home) }
    }

    @Test
    fun tvRowsFocused() = render("tv-rangees-focus-1280x720", 1280, 720) {
        LsTheme(LsDevice.Tv, tvWidth = LsTvWidth.SMALL, inputMode = remote()) {
            DesignGallery(art = art, section = GallerySection.Rows, focusFirstCard = true)
        }
    }

    @Test
    fun tvRailOpen() = render("tv-rail-ouvert-1280x720", 1280, 720) {
        LsTheme(LsDevice.Tv, tvWidth = LsTvWidth.SMALL, inputMode = remote()) {
            DesignGallery(art = art, section = GallerySection.Home, railOpen = true)
        }
    }

    @Test
    fun tvSearch() = render("tv-recherche-1280x720", 1280, 720) {
        LsTheme(LsDevice.Tv, tvWidth = LsTvWidth.SMALL) { DesignGallery(art = art, section = GallerySection.Search) }
    }

    @Test
    fun tv1080pScale() = render("tv-accueil-1920x1080-largeur1600", 1920, 1080) {
        LsTheme(LsDevice.Tv) { DesignGallery(art = art, section = GallerySection.Home) }
    }

    @Test
    fun desktopHome() = render("bureau-accueil-1280x800", 1280, 800) {
        LsTheme(LsDevice.Desktop) { DesignGallery(art = art, section = GallerySection.Home) }
    }

    @Test
    fun desktopGallery() = render("galerie-1280x720", 1280, 720) {
        LsTheme(LsDevice.Desktop) { DesignGallery(art = art) }
    }

    @Test
    fun desktopControls() = render("bureau-composants-1280x720", 1280, 720) {
        LsTheme(LsDevice.Desktop) { DesignGallery(art = art, section = GallerySection.Controls) }
    }

    @Test
    fun mobileGallery() = render("galerie-390x844", 390, 844) {
        LsTheme(LsDevice.Phone) { DesignGallery(art = art) }
    }

    @Test
    fun mobileRows() = render("mobile-rangees-390x844", 390, 844) {
        LsTheme(LsDevice.Phone) { DesignGallery(art = art, section = GallerySection.Rows) }
    }

    @Test
    fun mobileControls() = render("mobile-composants-390x844", 390, 844) {
        LsTheme(LsDevice.Phone) { DesignGallery(art = art, section = GallerySection.Controls) }
    }
}
