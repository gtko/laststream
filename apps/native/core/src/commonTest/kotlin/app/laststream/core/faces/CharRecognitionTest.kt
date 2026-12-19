package app.laststream.core.faces

import app.laststream.core.Fixtures
import app.laststream.core.RealAppGraph
import app.laststream.core.data.CharRecognizer
import app.laststream.core.data.CharRefs
import app.laststream.core.data.RealFaceRepository
import app.laststream.core.i18n.WhoStrings
import app.laststream.core.i18n.fill
import app.laststream.core.model.faces.CastFace
import app.laststream.core.model.faces.CharImage
import app.laststream.core.model.faces.CharRef
import app.laststream.core.model.faces.CharTitle
import app.laststream.core.model.faces.FaceBox
import app.laststream.core.model.faces.FaceEvent
import app.laststream.core.model.faces.FaceTitle
import app.laststream.core.model.faces.Pixels
import app.laststream.core.settings.InMemorySettings
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.request.HttpRequestData
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.TextContent
import io.ktor.http.headersOf
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Personnages dessinés ou numériques : images de référence (wiki, AniList, TMDB), comparaison à la pause, dépôt. */
class CharRecognitionTest {
    private val json = headersOf("Content-Type", "application/json")

    /** Faux wiki Fandom « marvel » et faux AniList ; [asked] garde chaque requête. */
    private class FakeWikis {
        val asked = mutableListOf<String>()
        val bodies = mutableListOf<String>()
    }

    private fun wikis(w: FakeWikis, aniList: String = """{"data":{"Media":null}}""") = MockEngine { req: HttpRequestData ->
        val url = req.url
        w.asked += url.toString()
        val reply = when {
            url.host == "graphql.anilist.co" -> { w.bodies += (req.body as TextContent).text; aniList }
            url.host != "marvel.fandom.com" -> return@MockEngine respond("{}", HttpStatusCode.NotFound)
            url.parameters["list"] == "search" -> """{"query":{"search":[{"title":"Ben Grimm (Earth-828)"},{"title":"Fantastic Four"}]}}"""
            url.parameters["prop"] == "images|pageimages" ->
                """{"query":{"pages":{"1":{"title":"Ben Grimm (Earth-828)","pageimage":"Ben_Grimm_main.jpg","images":[{"title":"File:Ben Grimm 2.png"},{"title":"File:Logo.png"}]}}}}"""
            url.parameters["prop"] == "imageinfo" ->
                """{"query":{"pages":{"-1":{"imageinfo":[{"thumburl":"https://static.wikia.nocookie.net/a.jpg"}]},"-2":{"imageinfo":[{"url":"https://evil.example/b.jpg"}]}}}}"""
            else -> "{}"
        }
        respond(reply, HttpStatusCode.OK, json)
    }

    @Test
    fun imagesDuWikiEnCacheTrenteJours() = runTest {
        val w = FakeWikis()
        val settings = InMemorySettings(mapOf("laststream.uiLang" to "fr"))
        var now = 1_000L
        val api = RealAppGraph(wikis(w), settings, Fixtures.BASE).api
        val refs = CharRefs(api, settings, { now }, 0, 0)
        val cast = listOf(CastFace("12", "Ebon Moss-Bachrach", "Ben Grimm / The Thing", "p"), CastFace("13", "Pedro", "Himself"))
        val info = CharTitle("movie:617126", "The Fantastic Four: First Steps", companies = listOf("Marvel Studios"))
        val out = refs.of(cast, info) { emptyList() }
        val ref = out.single()
        assertEquals("12:Ben Grimm/The Thing", ref.key)
        assertEquals("Ben Grimm / The Thing", ref.person.name)
        assertEquals(fill(WhoStrings.current.playedBy, "name" to "Ebon Moss-Bachrach"), ref.person.role)
        assertEquals(ref.key, ref.person.charKey)
        assertEquals(listOf(CharImage("https://static.wikia.nocookie.net/a.jpg", true)), ref.images)
        val calls = w.asked.size
        refs.of(cast, info) { emptyList() }
        assertEquals(calls, w.asked.size, "cache local")
        now += 31L * 86_400_000L
        refs.of(cast, info) { emptyList() }
        assertTrue(w.asked.size > calls, "cache expiré après 30 jours")
    }

    @Test
    fun animeAniListEtImagesDuTitre() = runTest {
        val w = FakeWikis()
        val ani = """{"data":{"Media":{"characters":{"nodes":[{"name":{"full":"Roronoa Zoro","native":"ロロノア・ゾロ","alternative":["Pirate Hunter"]},"image":{"large":"https://s4.anilist.co/zoro.jpg"}}]}}}}"""
        val api = RealAppGraph(wikis(w, ani), InMemorySettings(mapOf("laststream.uiLang" to "fr")), Fixtures.BASE).api
        val refs = CharRefs(api, null, { 0L }, 0, 0)
        val cast = listOf(CastFace("1", "Kazuya Nakai", "Zoro Roronoa (voice)", "p"), CastFace("2", "X", "Nobody", "p"))
        val out = refs.of(cast, CharTitle("tv:37854", "One Piece", "ワンピース", animated = true, anime = true)) { c -> if (c.id == "2") listOf("https://image.tmdb.org/t/p/w1280/s.jpg") else emptyList() }
        assertEquals(2, out.size)
        assertEquals(fill(WhoStrings.current.voiceOf, "name" to "Kazuya Nakai"), out[0].person.role)
        assertEquals(listOf(CharImage("https://s4.anilist.co/zoro.jpg", true)), out[0].images)
        assertEquals(listOf(CharImage("https://image.tmdb.org/t/p/w1280/s.jpg", false)), out[1].images)
        assertTrue(w.bodies.single().contains("One Piece"))
    }

    @Test
    fun personnageSansRoleIgnore() = runTest {
        val api = RealAppGraph(wikis(FakeWikis()), InMemorySettings(), Fixtures.BASE).api
        assertTrue(CharRefs(api, null, { 0L }).of(listOf(CastFace("1", "A", "")), CharTitle("movie:1", "A")) { emptyList() }.isEmpty())
    }

    // ---------- Comparaison à la pause ----------

    private fun charRef(id: String, hueN: Int, url: String) =
        CharRef("$id:C$id", CastFace(id, "Personnage $id", "Voix : A$id", charKey = "$id:C$id"), listOf(CharImage(url, true)))

    private fun recognizer(images: Map<String, Pixels>, nets: FakeCharNets = FakeCharNets(), now: () -> Long = { 0L }) =
        CharRecognizer({ nets }, { images[it] }, now)

    @Test
    fun tetesNommeesEtVisagesHumainsLaisses() = runTest {
        val images = mapOf("a" to scene(300, 300, intArrayOf(100, 100, 100, 0)), "b" to scene(300, 300, intArrayOf(100, 100, 100, 6)))
        val r = recognizer(images)
        val refs = listOf(charRef("1", 0, "a"), charRef("2", 6, "b"))
        val frame = scene(1280, 720, intArrayOf(800, 200, 120, 6), intArrayOf(200, 200, 120, 0), intArrayOf(500, 400, 100, 3))
        val res = r.identify(frame, refs, skip = listOf(FaceBox(500f, 400f, 100f, 100f)), warmCold = true)
        assertEquals(listOf("1", "2"), res.matches.map { it.person?.id }, "de gauche à droite, la tête humaine laissée")
        assertTrue(res.matches.all { !it.likely && it.candidates.isNotEmpty() })
        assertTrue(r.ready(refs))
        r.forget()
        assertTrue(!r.ready(refs))
    }

    @Test
    fun sansTeteLesPersonnagesRanges() = runTest {
        val images = mapOf("a" to scene(300, 300, intArrayOf(100, 100, 100, 0)), "b" to scene(300, 300, intArrayOf(100, 100, 100, 6)))
        val r = recognizer(images)
        val refs = listOf(charRef("1", 0, "a"), charRef("2", 6, "b"))
        r.warm(refs) {}
        val res = r.identify(scene(400, 400, intArrayOf(0, 0, 400, 6)), refs, emptyList(), warmCold = false)
        assertTrue(res.matches.isEmpty() || res.ranking.isEmpty())
        val none = r.identify(scene(400, 400), refs, emptyList(), warmCold = false)
        assertEquals(2, none.ranking.size)
        assertTrue(recognizer(emptyMap()).identify(scene(10, 10), refs, emptyList(), warmCold = false).ranking.isEmpty())
    }

    @Test
    fun choixALaMainEtBudgetDeLaPause() = runTest {
        var t = 0L
        val r = recognizer(mapOf("a" to scene(300, 300, intArrayOf(100, 100, 100, 0))), now = { t += 4_000L; t })
        val refs = listOf(charRef("1", 0, "a"), charRef("2", 6, "zz"))
        val events = mutableListOf<Pair<Int, Int>>()
        r.identify(scene(600, 400), refs, emptyList(), warmCold = true) { d, n -> events += d to n }
        assertTrue(events.size <= 2, "budget de 6 s dépassé : on s'arrête")
        r.learn("2:C2", listOf(FloatArray(768).also { it[6] = 1f; it[384 + 6] = 1f }))
        r.learn("2:C2", emptyList())
        val res = r.identify(scene(600, 400, intArrayOf(200, 100, 150, 6)), refs, emptyList(), warmCold = false)
        assertEquals("2", res.matches.single().person?.id)
    }

    // ---------- Dépôt ----------

    @Test
    fun dessinAnimeDansLeDepot() = runTest {
        val web = FaceWeb()
        (TEST_MODELS + TEST_CHAR_MODELS).forEach { (f, b) -> web.files[f.url] = b }
        web.files["https://image.tmdb.org/t/p/w1280/s.jpg"] = encode(scene(640, 360, intArrayOf(250, 100, 120, 2)))
        val tmdb = mapOf(
            "person/5/tagged_images" to """{"results":[{"media":{"id":10},"media_type":"movie","image_type":"backdrop","file_path":"/s.jpg"}]}""",
        )
        val rt = FakeRuntime()
        val api = RealAppGraph(web.engine, InMemorySettings(mapOf("laststream.uiLang" to "fr")), Fixtures.BASE).api
        val repo = RealFaceRepository(
            api, rt, { p -> tmdb[p]?.let { Json.parseToJsonElement(it).jsonObject } }, Dispatchers.Default, 0, TEST_MODELS.map { it.first },
            settings = InMemorySettings(), now = { 0L }, charModels = TEST_CHAR_MODELS.map { it.first },
        )
        val title = FaceTitle("movie", "10", cast = listOf(CastFace("5", "Tom Hanks", "Woody (voice)", "https://image.tmdb.org/t/p/w500/t.jpg")), animated = true, name = "Toy Story")
        val events = mutableListOf<FaceEvent>()
        val a = repo.identify(encode(scene(1280, 720, intArrayOf(600, 300, 150, 2))), title) { events += it }
        assertTrue(a.characters)
        val m = a.matches.single()
        assertEquals("Woody", m.person?.name)
        assertEquals(fill(WhoStrings.current.voiceOf, "name" to "Tom Hanks"), m.person?.role)
        assertEquals(0, rt.opened, "aucune comparaison aux photos des doubleurs")
        assertEquals(1, rt.charsOpened)
        assertTrue(FaceEvent.Characters in events && events.first() is FaceEvent.Download)
        repo.learn("5:Woody", m.prints)
        val none = repo.identify(encode(scene(1280, 720)), title)
        assertEquals(listOf("5"), none.ranking.map { it.id })
        repo.warm(title)
        repo.forget()
        assertNull(repo.identify(encode(scene(1280, 720)), title.copy(cast = emptyList())).matches.firstOrNull())
    }
}
