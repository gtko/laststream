package app.laststream.core.props

import app.laststream.core.demo.DemoTrailers
import app.laststream.core.model.ExternalTarget
import app.laststream.core.model.Trailer
import app.laststream.core.model.TrailerDevice
import app.laststream.core.model.TrailerPlan
import app.laststream.core.model.TrailerRoute
import app.laststream.core.tmdb.TrailerPick
import io.kotest.property.Arb
import io.kotest.property.arbitrary.arbitrary
import io.kotest.property.arbitrary.boolean
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.enum
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.orNull
import io.kotest.property.arbitrary.string
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Concept 9 — choix des bandes-annonces (TrailerPick) et de leur lecture (TrailerPlan). */
class TrailerPropertyTest {
    private val key = Arb.string(3, 11)
    private val trailer = arbitrary { Trailer(key.bind(), Arb.boolean().bind(), null, Arb.element(null, "https://cdn/t.mp4").bind()) }

    private fun video(key: String, type: String = "Trailer", iso: String? = "fr", name: String? = null, official: Boolean = true, date: String = "2024-01-01") =
        JsonObject(
            buildMap {
                put("key", JsonPrimitive(key)); put("site", JsonPrimitive("YouTube")); put("type", JsonPrimitive(type))
                iso?.let { put("iso_639_1", JsonPrimitive(it)) }; name?.let { put("name", JsonPrimitive(it)) }
                put("official", JsonPrimitive(official)); put("published_at", JsonPrimitive(date))
            },
        )

    private fun raw(vararg v: JsonObject) = JsonObject(mapOf("videos" to JsonObject(mapOf("results" to JsonArray(v.toList())))))

    @Test
    fun `propriété - une source directe passe toujours par le lecteur de l'app`() = runTest {
        checkAll(PROPS, Arb.list(trailer, 0..6), Arb.enum<TrailerDevice>(), Arb.boolean()) { list, device, yt ->
            val r = TrailerPlan.route(list, device, yt)
            val direct = list.firstOrNull { it.directUrl != null }
            when {
                direct != null -> assertEquals(TrailerRoute.Native(direct.directUrl!!, direct), r)
                list.isEmpty() -> assertEquals(TrailerRoute.Unavailable, r)
                yt -> assertEquals(TrailerRoute.Native(TrailerPlan.watchUrl(list[0].key), list[0]), r)
                else -> {
                    assertIs<TrailerRoute.External>(r)
                    assertEquals(TrailerPlan.watchUrl(list[0].key), r.targets.last().uri, "le site YouTube en dernier recours")
                }
            }
        }
    }

    @Test
    fun `propriété - candidates sans les échecs et repli sur la suivante`() = runTest {
        checkAll(PROPS, Arb.list(trailer, 0..6), key.orNull()) { list, fallback ->
            val failed = list.take(1).map { it.key }.toSet()
            val c = TrailerPlan.candidates(list, fallback, failed)
            assertTrue(c.all { it.key !in failed || it.directUrl != null })
            if (list.isEmpty()) assertEquals(listOfNotNull(fallback?.takeIf { it.isNotBlank() }?.let { Trailer(it) }), c)
            c.zipWithNext().forEach { (a, b) -> assertEquals(b, TrailerPlan.next(c, a)) }
            c.lastOrNull()?.let { assertNull(TrailerPlan.next(c, it)) }
        }
    }

    @Test
    fun `propriété - TrailerPick garde au plus 5 vidéos YouTube distinctes`() = runTest {
        checkAll(PROPS, Arb.list(key, 0..10), Arb.element("fr", "en")) { keys, lang ->
            val got = TrailerPick.candidates(raw(*keys.map { video(it) }.toTypedArray()), lang)
            assertTrue(got.size <= TrailerPick.MAX)
            assertEquals(got.map { it.key }.distinct(), got.map { it.key })
            assertTrue(got.all { it.key in keys })
        }
    }

    @Test
    fun `cibles externes - app TV, Fire TV puis site, téléphone - app puis site`() {
        assertEquals(
            listOf(ExternalTarget("https://www.youtube.com/watch?v=k", TrailerPlan.YOUTUBE_TV), ExternalTarget("https://www.youtube.com/watch?v=k", TrailerPlan.YOUTUBE_FIRETV), ExternalTarget("vnd.youtube:k"), ExternalTarget("https://www.youtube.com/watch?v=k")),
            TrailerPlan.externalTargets("k", TrailerDevice.Tv),
        )
        assertEquals(ExternalTarget("vnd.youtube:k", TrailerPlan.YOUTUBE), TrailerPlan.externalTargets("k", TrailerDevice.Phone).first())
        assertEquals(listOf(ExternalTarget("https://www.youtube.com/watch?v=k")), TrailerPlan.externalTargets("k", TrailerDevice.Desktop))
    }

    @Test
    fun `TrailerPick - langue du profil, bande-annonce avant teaser, officielle, récente`() {
        val got = TrailerPick.candidates(
            raw(
                video("en1", iso = "en"),
                video("teaser", type = "Teaser"),
                video("old", date = "2020-01-01"),
                video("new", date = "2025-01-01"),
                video("unoff", official = false, date = "2026-01-01"),
                video("vost", name = "Bande-annonce VOSTFR", iso = "fr"),
                JsonObject(mapOf("key" to JsonPrimitive("vimeo"), "site" to JsonPrimitive("Vimeo"), "type" to JsonPrimitive("Trailer"))),
            ),
            "fr", max = 10,
        )
        assertEquals(listOf("new", "old", "unoff", "teaser", "en1", "vost"), got.map { it.key })
        assertTrue(got.first { it.key == "vost" }.vo)
        assertTrue(got.first { it.key == "en1" }.vo)
        assertFalse(got.first { it.key == "new" }.vo)
        assertEquals(emptyList(), TrailerPick.candidates(JsonObject(emptyMap()), "fr"))
    }

    @Test
    fun `TrailerPick - langue parlée d'après le nom`() {
        assertEquals("fr", TrailerPick.audioLang("Trailer VF", "en"))
        assertEquals("fr", TrailerPick.audioLang("Bande-annonce officielle", null))
        assertEquals("en", TrailerPick.audioLang("Bande-annonce VOSTFR", "en"))
        assertEquals("en", TrailerPick.audioLang("Official trailer", "en"))
        assertNull(TrailerPick.audioLang(null, ""))
        assertFalse(TrailerPick.isVo(null, null, "fr"))
        assertTrue(TrailerPick.isVo("Official subtitled trailer", "fr", "fr"))
    }

    @Test
    fun `démo - fichiers directs pour Big Buck Bunny et Sintel`() {
        assertTrue(DemoTrailers.of("10378").single().directUrl!!.startsWith("https://download.blender.org/"))
        assertTrue(DemoTrailers.of("45745").single().directUrl != null)
        assertNull(DemoTrailers.of("457").single().directUrl)
        assertEquals(emptyList(), DemoTrailers.of("inconnu"))
    }
}

/** Libellés FR et EN des bandes-annonces. */
class TrailerTextTest {
    @Test
    fun `libellés français et anglais`() {
        val fr = app.laststream.core.i18n.TrailerText.of(app.laststream.core.i18n.Strings.fr)
        val en = app.laststream.core.i18n.TrailerText.of(app.laststream.core.i18n.Strings.en)
        val all = { t: app.laststream.core.i18n.TrailerText ->
            listOf(t.unavailable, t.title("X"), t.close, t.pause, t.play, t.soundOn, t.soundOff, t.background, t.preview, t.countdown(3), t.cancel, t.opening)
        }
        assertEquals("Bande-annonce indisponible", fr.unavailable)
        assertEquals("Trailer: X", en.title("X"))
        assertTrue(all(fr).zip(all(en)).count { (a, b) -> a != b } >= 10)
        assertEquals("Lecture dans 3 s", fr.countdown(3))
    }
}
