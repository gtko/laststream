package app.laststream.core.sources

import app.laststream.core.model.AddonRef
import app.laststream.core.model.AddonRefs
import app.laststream.core.model.AddonTitle
import app.laststream.core.model.AddonVideo
import app.laststream.core.model.MediaType
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class AddonFichesTest {
    private val ref = AddonRef("https://addon.one/tok", "series", "kitsu:1")
    private fun obj(s: String): JsonObject = Json.parseToJsonElement(s).jsonObject

    @Test
    fun routesMetaEtStream() {
        assertEquals("https://addon.one/tok/meta/series/kitsu%3A1.json", AddonFiches.metaUrl(ref))
        assertEquals("https://addon.one/tok/stream/series/kitsu%3A1%3A1%3A2.json", AddonFiches.streamUrl(ref, "kitsu:1:1:2"))
    }

    @Test
    fun ficheCompleteDeLExtension() {
        val raw = obj(
            """{"meta":{"name":"Naruto","type":"series","poster":"https://p","background":"ftp://x","releaseInfo":"2002-2007",
            "description":"Ninja","genres":["Action"," ","Action","Aventure"],"runtime":"24 min",
            "videos":[{"id":"e2","season":1,"episode":2,"title":"Deux"},{"id":"e1","season":1,"number":1},{"id":"b","season":0,"episode":1,"name":"Bonus"},{"title":"sans id"}]}}""",
        )
        val t = AddonFiches.parse(raw, ref, null)!!
        assertEquals("Naruto", t.name)
        assertEquals(MediaType.Series, t.mediaType)
        assertEquals("https://p", t.background, "un fond non http reprend l'affiche")
        assertEquals(2002, t.year)
        assertEquals(listOf("Action", "Aventure"), t.genres)
        assertEquals("24 min", t.runtime)
        assertEquals(listOf("e2", "e1", "b"), t.videos.map { it.id })
        val seasons = AddonRefs.seasons(t.videos)
        assertEquals(listOf(1, 0), seasons.map { it.first }, "les bonus passent en dernier")
        assertEquals(listOf("e1", "e2"), seasons[0].second.map { it.id })
        assertEquals("e1", AddonRefs.playTarget(t)?.id)
    }

    @Test
    fun sansFicheOnGardeLApercu() {
        val preview = AddonFiches.fromPreview(ref, AddonMeta("kitsu:1", "Aperçu", MediaType.Series, poster = "https://p", year = 2001))
        assertEquals("https://p", preview.background)
        assertEquals(preview, AddonFiches.parse(null, ref, preview))
        assertEquals(preview, AddonFiches.parse(obj("""{"metas":[]}"""), ref, preview))
        val merged = AddonFiches.parse(obj("""{"meta":{"year":1999}}"""), ref, preview)!!
        assertEquals("Aperçu", merged.name)
        assertEquals(1999, merged.year)
        assertNull(AddonFiches.parse(obj("""{"meta":{"id":"x"}}"""), ref, null), "ni nom ni aperçu : pas de fiche")
    }

    @Test
    fun dureeEnMinutesOuTexte() {
        assertEquals("95 min", AddonFiches.runtimeOf(JsonPrimitive(95)))
        assertEquals("1h30", AddonFiches.runtimeOf(JsonPrimitive(" 1h30 ")))
        assertNull(AddonFiches.runtimeOf(JsonPrimitive(0)))
        assertNull(AddonFiches.runtimeOf(JsonPrimitive("")))
        assertNull(AddonFiches.runtimeOf(null))
    }

    @Test
    fun carteEtDemandeDeLecture() {
        val film = AddonTitle(AddonRef("https://a.b", "movie", "m1"), "Film", MediaType.Movie, year = 2020)
        val card = AddonRefs.card(film)!!
        assertTrue(AddonRefs.isAddon(card.id))
        assertEquals(film.ref, AddonRefs.decode(card.id))
        assertEquals("m1", AddonRefs.playTarget(film)?.id)
        val ep = AddonVideo("e", "E", 2, 3)
        val req = AddonRefs.request(film, ep)!!
        assertEquals(2, req.season)
        assertEquals(3, req.episode)
        assertNull(AddonRefs.encode(AddonRef("https://a.b", "movie", "a~b")))
        assertNull(AddonRefs.card(film.copy(ref = AddonRef("", "movie", "x"))))
        assertNull(AddonRefs.decode("603"))
        assertNull(AddonRefs.decode("addon~movie~~https://a"))
    }
}
