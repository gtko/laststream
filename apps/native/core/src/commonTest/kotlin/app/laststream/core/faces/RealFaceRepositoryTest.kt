package app.laststream.core.faces

import app.laststream.core.Fixtures
import app.laststream.core.RealAppGraph
import app.laststream.core.contract.FACE_FRAME
import app.laststream.core.contract.realFaces
import app.laststream.core.data.FaceCast
import app.laststream.core.data.RealFaceRepository
import app.laststream.core.model.faces.CastFace
import app.laststream.core.model.faces.FaceEvent
import app.laststream.core.model.faces.FaceTitle
import app.laststream.core.settings.InMemorySettings
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Reconnaissance sur faux moteur : deux passes, deuxième avis, mémoire de la lecture, erreurs. */
class RealFaceRepositoryTest {
    private val photo = { n: String -> "https://image.tmdb.org/t/p/w500/$n.jpg" }
    private val title = FaceTitle("movie", "603", cast = listOf(CastFace("1", "Keanu Reeves", "Neo", "https://image.tmdb.org/t/p/w185/k.jpg")))

    @Test
    fun aucunVisage() = runTest {
        val a = realFaces().identify(encode(scene(640, 360)), title)
        assertEquals(0, a.found)
        assertTrue(a.matches.isEmpty())
        assertEquals(640, a.width)
    }

    @Test
    fun imageIlisibleOuMoteurAbsent() = runTest {
        assertFailsWith<IllegalStateException> { realFaces().identify(ByteArray(3), title) }
        val broken = realFaces(runtime = FakeRuntime(failOpen = true))
        assertFailsWith<IllegalStateException> { broken.identify(FACE_FRAME, title) }
        assertTrue(broken.supported)
    }

    @Test
    fun telechargementAnnonceALaPremiereAnalyse() = runTest {
        val rt = FakeRuntime()
        val repo = realFaces(runtime = rt)
        assertTrue(!repo.installed() && repo.downloadBytes > 0)
        val events = mutableListOf<FaceEvent>()
        repo.identify(FACE_FRAME, title) { events += it }
        assertTrue(events.first() is FaceEvent.Download)
        repo.identify(FACE_FRAME, title) { events += it }
        assertEquals(1, rt.opened, "réseaux chargés une fois")
    }

    @Test
    fun lesPortraitsSontCalculesUneFoisParLecture() = runTest {
        val web = FaceWeb()
        val repo = realFaces(web)
        repo.warm(title)
        assertEquals(1, web.hits[photo("k")])
        repo.identify(FACE_FRAME, title)
        assertEquals(1, web.hits[photo("k")])
        repo.forget()
        repo.identify(FACE_FRAME, title)
        assertEquals(2, web.hits[photo("k")], "oubliés à la fermeture du lecteur")
    }

    @Test
    fun deuxiemeAvisAvecDAutresPhotos() = runTest {
        val web = FaceWeb()
        web.files[photo("k2")] = encode(scene(300, 400, intArrayOf(75, 100, 150, 1)))
        web.files["https://image.tmdb.org/t/p/w1280/s.jpg"] = encode(scene(1280, 720, intArrayOf(100, 100, 200, 1), intArrayOf(800, 100, 200, 7)))
        val tmdb = mapOf(
            "person/1/images" to """{"profiles":[{"file_path":"/k2.jpg","vote_count":3},{"file_path":"/k.jpg","vote_count":1}]}""",
            "person/1/tagged_images" to """{"results":[{"media":{"id":603},"media_type":"movie","image_type":"backdrop","file_path":"/s.jpg"},{"media":{"id":9},"media_type":"movie","image_type":"backdrop","file_path":"/x.jpg"}]}""",
        )
        TEST_MODELS.forEach { (f, b) -> web.files[f.url] = b }
        web.files[photo("k")] = encode(scene(300, 400, intArrayOf(75, 100, 150, 0)))
        val api = RealAppGraph(web.engine, InMemorySettings(), Fixtures.BASE).api
        val repo = RealFaceRepository(api, FakeRuntime(), { p -> tmdb[p]?.let { Json.parseToJsonElement(it).jsonObject } }, Dispatchers.Default, 0, TEST_MODELS.map { it.first })
        val frame = encode(scene(1280, 720, intArrayOf(500, 300, 60, 1)))
        val events = mutableListOf<FaceEvent>()
        val a = repo.identify(frame, title) { events += it }
        assertTrue(FaceEvent.Refining in events)
        val m = a.matches.single()
        assertEquals("1", m.person?.id)
        assertTrue(!m.likely)
    }

    @Test
    fun leResteDuCastingQuandLesPremiersRolesNeSuffisentPas() = runTest {
        val web = FaceWeb()
        val cast = (1..14).map { CastFace("$it", "Acteur $it", "", photo("p$it")) }
        cast.forEachIndexed { i, p -> web.files[p.photo!!] = encode(scene(300, 400, intArrayOf(75, 100, 150, if (i == 13) 6 else 0))) }
        val repo = realFaces(web)
        val events = mutableListOf<FaceEvent>()
        val a = repo.identify(encode(scene(1280, 720, intArrayOf(500, 300, 60, 6))), title.copy(cast = cast)) { events += it }
        assertEquals("14", a.matches.single().person?.id)
        assertEquals(14, events.filterIsInstance<FaceEvent.Comparing>().last().done)
    }

    @Test
    fun serieCastingElargi() = runTest {
        val web = FaceWeb()
        val asked = mutableListOf<String>()
        TEST_MODELS.forEach { (f, b) -> web.files[f.url] = b }
        web.files[photo("g")] = encode(scene(300, 400, intArrayOf(75, 100, 150, 4)))
        val api = RealAppGraph(web.engine, InMemorySettings(), Fixtures.BASE).api
        val tmdb: suspend (String) -> JsonObject? = { p ->
            asked += p
            if (p.endsWith("/credits")) Json.parseToJsonElement("""{"cast":[],"guest_stars":[{"id":77,"name":"Invitée","character":"Elle","profile_path":"/g.jpg"}]}""").jsonObject else null
        }
        val repo = RealFaceRepository(api, FakeRuntime(), tmdb, Dispatchers.Default, 0, TEST_MODELS.map { it.first })
        val a = repo.identify(encode(scene(1280, 720, intArrayOf(500, 300, 60, 4))), FaceTitle("tv", "1399", 2, 3))
        assertEquals("77", a.matches.single().person?.id)
        assertTrue("tv/1399/season/2/episode/3/credits" in asked && "tv/1399/aggregate_credits" in asked)
    }

    @Test
    fun brancheDansLeGraphe() {
        val web = FaceWeb()
        assertTrue(RealAppGraph(web.engine, InMemorySettings(), Fixtures.BASE, faceRuntime = FakeRuntime()).faces.supported)
        assertTrue(!RealAppGraph(web.engine, InMemorySettings(), Fixtures.BASE).faces.supported)
        val demo = app.laststream.core.demo.DemoFaceRepository()
        demo.learn("1", listOf(FloatArray(2)))
        assertEquals(1, demo.learnedCount("1"))
        demo.forget()
        assertEquals(0, demo.learnedCount("1"))
    }

    @Test
    fun portraitsDeLaFicheEnTailleMoyenne() {
        val sized = FaceCast.sized(listOf(CastFace("1", "A", photo = "https://image.tmdb.org/t/p/w185/a.jpg"), CastFace("2", "B")))
        assertEquals("https://image.tmdb.org/t/p/w500/a.jpg", sized[0].photo)
        assertNull(sized[1].photo)
        assertEquals(listOf("u1", "u2"), FaceCast.photosOf(CastFace("1", "A", photo = "u1", photos = listOf("u1", "u2"))))
    }
}
