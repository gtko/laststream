package app.laststream.core.data

import app.laststream.core.FakeServer
import app.laststream.core.Fixtures
import app.laststream.core.api.ApiException
import app.laststream.core.i18n.Strings
import app.laststream.core.i18n.UiStrings
import app.laststream.core.model.CreditDepartment
import app.laststream.core.settings.InMemorySettings
import app.laststream.core.testGraph
import io.ktor.http.HttpMethod
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull
import kotlin.test.assertTrue

class RealPersonSourceTest {
    private val cfg = "/${Fixtures.CONFIG}/lt"
    private val path = "$cfg/tmdb/person/287"

    private val brad = """{"id":287,"name":"Brad Pitt","biography":"  Acteur américain.  ","birthday":"1963-12-18","deathday":null,
        "place_of_birth":"Shawnee, Oklahoma","profile_path":"/bp.jpg","combined_credits":{
        "cast":[{"id":550,"media_type":"movie","title":"Fight Club","poster_path":"/fc.jpg","release_date":"1999-10-15","character":"Tyler Durden","popularity":42.5}],
        "crew":[
          {"id":680,"media_type":"movie","title":"Pulp","job":"Director","department":"Directing","popularity":10.0},
          {"id":900,"media_type":"tv","name":"Serie","first_air_date":"2001-01-01","job":"Writer","department":"Writing","popularity":3.0},
          {"id":902,"media_type":"movie","title":"Prod","job":"Producer","department":"Production","popularity":2.0},
          {"id":903,"media_type":"movie","title":"Musique","job":"Original Music Composer","department":"Sound","popularity":1.0},
          {"id":901,"media_type":"person","name":"Hors sujet","job":"Editor","department":"Editing"}]}}"""

    private suspend fun ready(server: FakeServer) = testGraph(server).also {
        it.auth.signIn("alice", "secret")
        it.auth.selectProfile("p1")
    }

    /** Exécute `block` avec la langue d'interface donnée, puis rétablit la précédente. */
    private suspend fun <T> withStrings(strings: UiStrings, block: suspend () -> T): T {
        val before = Strings.current
        Strings.current = strings
        try {
            return block()
        } finally {
            Strings.current = before
        }
    }

    @Test
    fun ficheEnFrancaisAvecSesCreditsParDepartement() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.json(HttpMethod.Get, path, brad)
        val api = ready(server).api
        val person = withStrings(Strings.fr) {
            RealPersonSource(api, ProfileState(InMemorySettings())).person(287)
        }

        val req = server.last(HttpMethod.Get, path)
        assertEquals("fr-FR", req.query["language"])
        assertEquals("FR", req.query["region"])
        assertTrue(req.query["append_to_response"]!!.contains("combined_credits"))

        assertEquals("Brad Pitt", person.name)
        assertEquals("Acteur américain.", person.biography)
        assertEquals("1963-12-18", person.birthday)
        assertNull(person.deathday)
        assertEquals("Shawnee, Oklahoma", person.placeOfBirth)
        assertEquals("https://image.tmdb.org/t/p/w500/bp.jpg", person.photoUrl)

        // Hors sujet (personne, pas un film ni une série) écarté ; le son devient « Équipe ».
        assertEquals(
            listOf(CreditDepartment.Acting, CreditDepartment.Directing, CreditDepartment.Writing, CreditDepartment.Production, CreditDepartment.Other),
            person.credits.map { it.department },
        )
        assertEquals("Fight Club", person.credits[0].title.title)
        assertEquals("Tyler Durden", person.credits[0].character)
        assertEquals(42.5, person.credits[0].popularity)
        assertEquals("Director", person.credits[1].job)
        assertEquals("Serie", person.credits[2].title.title)
    }

    @Test
    fun ficheEnAnglaisDemandeLaLangueAnglaise() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.json(HttpMethod.Get, path, brad)
        // Ouvrir le profil remet la langue d'interface sur celle du réglage : le graphe est prêt avant `withStrings`.
        val api = ready(server).api
        withStrings(Strings.en) { RealPersonSource(api, ProfileState(InMemorySettings())).person(287) }
        assertEquals("en-US", server.last(HttpMethod.Get, path).query["language"])
    }

    @Test
    fun ficheSansCreditsNiBiographie() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.json(HttpMethod.Get, "$cfg/tmdb/person/288", """{"id":288,"name":"Vide"}""")
        val person = RealPersonSource(ready(server).api, ProfileState(InMemorySettings())).person(288)
        assertEquals("Vide", person.name)
        assertEquals("", person.biography)
        assertTrue(person.credits.isEmpty())
        assertNull(person.photoUrl)
    }

    @Test
    fun personneInconnueEchoue() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.json(HttpMethod.Get, "$cfg/tmdb/person/999", """{"error":"not_found"}""", status = 404)
        val source = RealPersonSource(ready(server).api, ProfileState(InMemorySettings()))
        assertFailsWith<ApiException> { source.person(999) }
    }
}
