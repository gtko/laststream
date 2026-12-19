package app.laststream.core.props

import app.laststream.core.api.ActivityItemDto
import app.laststream.core.api.ActivityMediaDto
import app.laststream.core.api.FriendRequestDto
import app.laststream.core.api.HandleDto
import app.laststream.core.api.ParticipantDto
import app.laststream.core.api.SocialMeDto
import app.laststream.core.api.SocialProfileDto
import app.laststream.core.data.ProfileMapper
import app.laststream.core.data.toActivity
import app.laststream.core.data.toMe
import app.laststream.core.data.toParticipant
import app.laststream.core.data.toProfile
import app.laststream.core.data.toRequest
import app.laststream.core.demo.DemoGraph
import app.laststream.core.i18n.ExploreText
import app.laststream.core.i18n.Strings
import app.laststream.core.model.AvatarArt
import app.laststream.core.model.Civil
import app.laststream.core.model.Collections
import io.kotest.property.Arb
import io.kotest.property.arbitrary.Codepoint
import io.kotest.property.arbitrary.az
import io.kotest.property.arbitrary.alphanumeric
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.long
import io.kotest.property.arbitrary.string
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Concept 9 — avatars illustrés (AvatarArt.kt) et accueil des collections (Collections.kt : services, rangées du jour). */
class AvatarCollectionsPropertyTest {
    private val slug = Arb.string(1..20, Codepoint.az())
    private val seed = Arb.string(1..40, Codepoint.alphanumeric())

    @Test
    fun uneCollectionDevientLaVignetteDuServeur() = runTest {
        checkAll(slug, slug) { col, ch ->
            assertEquals("https://a.b/avatars/i/$col/$ch.webp", AvatarArt.imageUrl("col:$col:$ch", "https://a.b/"))
            assertNull(AvatarArt.imageUrl("col:$col:$ch", null))
            assertNull(AvatarArt.imageUrl("col:$col:$ch", ""))
        }
    }

    @Test
    fun unDiceBearAutoriseDevientUnPngDeLaPaletteDeLApp() = runTest {
        checkAll(Arb.element(AvatarArt.STYLES.toList()), seed) { style, s ->
            val url = AvatarArt.imageUrl("dicebear:$style:$s", null)!!
            assertTrue(url.startsWith(AvatarArt.DICEBEAR + style + "/png?seed=" + s))
            assertTrue("backgroundColor=ff5a36,7b5bf5" in url && "scale=70" in url)
        }
    }

    @Test
    fun leResteGardeLInitiale() = runTest {
        checkAll(Arb.string(0..30)) { v ->
            val url = AvatarArt.imageUrl(v, "https://a.b")
            if (!v.startsWith("col:") && !v.startsWith("dicebear:")) assertNull(url)
        }
        assertNull(AvatarArt.imageUrl(null, "https://a.b"))
        assertNull(AvatarArt.imageUrl("hero:heros:Nova", "https://a.b"))
        assertNull(AvatarArt.imageUrl("dicebear:inconnu:Luna", "https://a.b"))
        assertEquals(AvatarArt.imageUrl("dicebear:lorelei:Luna", "x"), ProfileMapper.avatarUrl("dicebear:lorelei:Luna", "x"))
    }

    @Test
    fun lesRangeesDuJourSontStablesEtSansLesServices() = runTest {
        checkAll(Arb.long(0L..40_000L), Arb.int(1..5), Arb.int(1..15)) { day, rows, per ->
            val d = Civil.fromEpochDay(day)
            val a = Collections.rotatingRows(Collections.catalog, d, rows, per)
            assertEquals(a, Collections.rotatingRows(Collections.catalog, d, rows, per))
            assertTrue(a.size <= rows && a.none { it.id == Collections.SERVICES_CATEGORY })
            assertTrue(a.all { it.folders.size <= per && it.folders.isNotEmpty() })
            assertEquals(a.size, a.map { it.id }.toSet().size)
        }
    }

    @Test
    fun leMelangeDuJourGardeTousLesElements() = runTest {
        checkAll(Arb.list(Arb.int(), 0..30), Arb.int()) { items, s ->
            assertEquals(items.sorted(), Collections.dayShuffle(items, s).sorted())
            assertEquals(Collections.dayShuffle(items, s), Collections.dayShuffle(items, s))
        }
    }

    @Test
    fun lesServicesDuCatalogueOntCouvertureEtAnimation() {
        val svcs = Collections.serviceFolders(Collections.catalog)
        assertTrue(svcs.size >= 20)
        val netflix = svcs.first { it.title == "Netflix" }
        assertNotNull(netflix.cover)
        assertTrue(netflix.gif!!.startsWith("https://"))
        assertTrue(netflix.logo!!.startsWith("https://"))
        assertTrue(Collections.serviceFolders(emptyList()).isEmpty())
    }

    @Test
    fun lesAvatarsDesAmisPassentDuServeurAuModele() {
        val h = HandleDto("Camille", "7KQ2")
        assertEquals("col:a:b", FriendRequestDto("p", h, "#fff", "col:a:b", 1).toRequest(true).avatar)
        assertEquals("dicebear:lorelei:L", SocialMeDto("p", h, avatar = "dicebear:lorelei:L").toMe().avatar)
        assertEquals("col:a:b", SocialProfileDto("p", h, avatar = "col:a:b").toProfile().avatar)
        assertEquals("col:a:b", ParticipantDto("Camille", avatar = "col:a:b").toParticipant().avatar)
        assertEquals("col:a:b", ActivityItemDto("1", "p", h, avatar = "col:a:b", kind = "started", media = ActivityMediaDto("movie", 1)).toActivity()?.avatar)
    }

    @Test
    fun laDemoDessineLesAvatarsDesAmis() = runTest {
        val g = DemoGraph()
        assertEquals("https://app.laststream.app/avatars/i/amiibo-mario/mario.webp", g.accounts.avatarImage("col:amiibo-mario:mario"))
        assertTrue(g.social.friends.value.circle.count { g.accounts.avatarImage(it.avatar) != null } >= 4)
        assertNull(g.accounts.avatarImage(null))
    }

    @Test
    fun lesTextesDesServicesSuiventLaRegion() {
        val fr = ExploreText.of(Strings.fr)
        assertEquals("Disponibles en France", fr.availableIn("FR"))
        assertEquals("Disponibles au Canada", fr.availableIn("CA"))
        assertEquals("Disponibles en Suisse", fr.availableIn("CH"))
        assertEquals("Disponibles en Belgique", fr.availableIn("BE"))
        assertEquals("Disponibles au Luxembourg", fr.availableIn("LU"))
        assertEquals("Disponible sur Netflix", fr.availableOn("Netflix"))
        assertEquals("Available on Netflix", ExploreText.of(Strings.en).availableOn("Netflix"))
        assertTrue(fr.servicesDown.isNotEmpty())
    }
}
