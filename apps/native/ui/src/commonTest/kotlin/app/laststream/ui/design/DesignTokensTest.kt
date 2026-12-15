package app.laststream.ui.design

import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertSame
import kotlin.test.assertTrue

class DesignTokensTest {
    @Test
    fun ambianceParDefautIdentiqueAuCss() {
        assertSame(LsColors.Default, LsPalettes.colors())
    }

    @Test
    fun ambianceCalculeeGardeLesContrastes() {
        LsPalettes.all.forEach { p ->
            val c = LsPalettes.colors(p, if (p.id == LsPalettes.DEFAULT_ID) 0xFF7B5BF5 else null)
            fun argb(x: androidx.compose.ui.graphics.Color) = (0xFF000000 or ((x.red * 255).toLong() shl 16) or ((x.green * 255).toLong() shl 8) or (x.blue * 255).toLong())
            assertTrue(contrastRatio(argb(c.text), p.bg) >= 6.9, "texte ${p.id}")
            assertTrue(contrastRatio(argb(c.dim), p.bg) >= 4.4, "dim ${p.id}")
        }
    }

    @Test
    fun melangeCommeLeWeb() {
        // palettes.ts : mix("#17151f", "#ff5a36", 0.04) = "#201820"
        assertEquals(0, channelDistance(mix(0xFF17151F, 0xFFFF5A36, 0.04f), 0xFF201820))
        assertEquals(0xFF0C0B11, onAccent(0xFFFF5A36))
    }

    @Test
    fun gabarits() {
        assertEquals(LsLayout.Mobile, LsLayout.forWidth(390.dp))
        assertEquals(LsLayout.Tablet, LsLayout.forWidth(800.dp))
        assertEquals(LsLayout.Wide, LsLayout.forWidth(1280.dp))
        val tv = LsMetrics.of(LsDevice.Tv, LsLayout.Wide, 720.dp)
        assertEquals(96.dp, tv.railWidth)
        assertEquals(36.dp, tv.railItemHeight) // min(52, 5vh) à 720
        assertEquals(1.08f, tv.cardGrow)
    }

    @Test
    fun densiteTv() {
        val d = densityFor(LsDevice.Tv, 1600, 1920, Density(2f))
        assertEquals(1.2f, d.density)
        assertEquals(1f, d.fontScale)
        val desk = Density(1.5f)
        assertSame(desk, densityFor(LsDevice.Desktop, 1600, 1920, desk))
    }

    @Test
    fun voisinesEcartees() {
        // Carte du milieu : moitié de l'agrandissement de chaque côté.
        assertEquals(0.025f, pushFor(3, 2, 6, tv = false, grow = 1.05f), 1e-6f)
        assertEquals(-0.025f, pushFor(1, 2, 6, tv = false, grow = 1.05f), 1e-6f)
        // Première carte : tout pousse à droite ; dernière : tout pousse à gauche.
        assertEquals(0.05f, pushFor(1, 0, 6, tv = false, grow = 1.05f), 1e-6f)
        assertEquals(-0.05f, pushFor(4, 5, 6, tv = false, grow = 1.05f), 1e-6f)
        // TV : ±4 voisines seulement.
        assertEquals(1f, pushFor(6, 2, 10, tv = true, grow = 1.08f))
        assertEquals(0f, pushFor(7, 2, 10, tv = true, grow = 1.08f))
        assertEquals(0f, pushFor(3, -1, 10, tv = true, grow = 1.08f))
    }

    @Test
    fun imagesTmdb() {
        assertEquals("https://image.tmdb.org/t/p/w92/a.jpg", TmdbImages.placeholderFor("https://image.tmdb.org/t/p/w780/a.jpg"))
        assertNull(TmdbImages.placeholderFor("https://image.tmdb.org/t/p/w92/a.jpg"))
        assertNull(TmdbImages.placeholderFor("https://image.tmdb.org/t/p/w500/logo.png"))
        assertEquals("w1280", TmdbImages.size("original", lite = false, screenPx = 1920))
        assertEquals("w780", TmdbImages.size("original", lite = true, screenPx = 1920))
    }

    @Test
    fun contrasteDesLogos() {
        val black = IntArray(16) { 0xFF000000.toInt() }
        val white = IntArray(16) { 0xFFFFFFFF.toInt() }
        val transparent = IntArray(16) { 0 }
        assertEquals(LogoTone.Dark, LogoContrast.toneOf(LogoContrast.opaqueLuminance(black)))
        assertEquals(LogoTone.Normal, LogoContrast.toneOf(LogoContrast.opaqueLuminance(white)))
        assertNull(LogoContrast.opaqueLuminance(transparent))
        assertEquals("https://image.tmdb.org/t/p/w185/x.png", LogoContrast.probeUrl("https://image.tmdb.org/t/p/original/x.png"))
    }
}
