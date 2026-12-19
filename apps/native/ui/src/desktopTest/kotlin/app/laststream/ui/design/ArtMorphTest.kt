package app.laststream.ui.design

import app.laststream.ui.screens.detail.FicheMorph
import io.kotest.property.Arb
import io.kotest.property.arbitrary.long
import io.kotest.property.arbitrary.orNull
import io.kotest.property.arbitrary.string
import io.kotest.property.checkAll
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Ouverture armée par une vignette et réclamée par la fiche (viewMorph.ts : `clicked`, `CLICK_MS`). */
class ArtMorphTest {
    private var now = 0L
    private val registry = ArtMorphRegistry { now }

    @Test
    fun `la fiche ouverte juste après le clic part de la vignette`() {
        registry.arm(42, "https://img/p.jpg")
        now += 300
        assertEquals(ArtOpener(42, "https://img/p.jpg"), registry.claim())
    }

    @Test
    fun `une seule fiche réclame l'ouverture`() {
        registry.arm(7, null)
        registry.claim()
        assertNull(registry.claim())
    }

    @Test
    fun `clic trop ancien - pas de transition`() {
        registry.arm(7, null)
        now += LsMorph.CLICK_MS
        assertNull(registry.claim())
        assertNull(registry.claim())
    }

    @Test
    fun `rien d'armé - rien à réclamer`() = assertNull(registry.claim())

    @Test
    fun `ArtMorph de l'app arme et réclame`() {
        ArtMorph.arm(9, "x")
        assertEquals(ArtOpener(9, "x"), ArtMorph.claim())
        assertNull(ArtMorph.claim())
    }

    @Test
    fun `formes sauvegardées invalides`() {
        assertNull(ArtOpener.decode(null))
        assertNull(ArtOpener.decode(""))
        assertNull(ArtOpener.decode("|img"))
        assertNull(ArtOpener.decode("abc|img"))
        assertNull(ArtOpener.decode("12"))
        assertEquals(ArtOpener(12, null), ArtOpener.decode("12|"))
    }

    @Test
    fun `propriété - encode puis decode rend l'ouvreur`() {
        runBlocking {
        checkAll(Arb.long(1, Long.MAX_VALUE), Arb.string(0, 40).orNull()) { id, image ->
            val o = ArtOpener(id, image?.ifEmpty { null })
            assertEquals(o, ArtOpener.decode(o.encode()))
            }
        }
    }

    @Test
    fun `clé partagée propre à la vignette`() {
        assertEquals("ls-art:5", artKey(5))
        assertTrue(artKey(5) != artKey(6))
    }

    @Test
    fun `retour animé seulement près du haut de la fiche`() {
        assertTrue(FicheMorph.canReturn(0, 900f))
        assertTrue(FicheMorph.canReturn(539, 900f))
        assertFalse(FicheMorph.canReturn(540, 900f))
    }
}
