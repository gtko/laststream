package app.laststream.core.contract

import app.laststream.core.api.ApiClient
import app.laststream.core.api.SessionStore
import app.laststream.core.data.ProfileState
import app.laststream.core.data.RealNotesRepository
import app.laststream.core.data.SocialHttp
import app.laststream.core.demo.DemoNotesRepository
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.Profile
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.NotesRepository
import app.laststream.core.repo.Settings
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Contrat de [NotesRepository] (Concept 3) : lecture, création, édition et suppression des notes horodatées. */
abstract class NotesRepositoryContract {
    abstract suspend fun ready(): NotesRepository
    protected val sampleRequest = PlayRequest(TitleSummary("550", MediaType.Movie, "Fight Club"))

    @Test
    fun poserLireModifierEtSupprimerUneNote() = runTest {
        val repo = ready()
        val posted = repo.postNote(sampleRequest, positionSec = 42.5, emoji = true, body = "🔥").getOrThrow()
        assertEquals("🔥", posted.body)
        assertTrue(posted.emoji)
        assertTrue(repo.mediaNotes(sampleRequest).any { it.id == posted.id })
        val updated = repo.updateNote(posted.id, emoji = false, body = "Incroyable").getOrThrow()
        assertEquals("Incroyable", updated.body)
        assertTrue(repo.deleteNote(posted.id).isSuccess)
    }
}

class DemoNotesRepositoryContractTest : NotesRepositoryContract() {
    override suspend fun ready(): NotesRepository = DemoNotesRepository { 1_700_000_000_000L }
}

class RealNotesRepositoryContractTest : NotesRepositoryContract() {
    override suspend fun ready(): NotesRepository {
        val notes = mutableListOf<String>()
        val engine = MockEngine { req ->
            val path = req.url.encodedPath
            val jsonHeaders = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString())
            when {
                req.method == HttpMethod.Get && path.endsWith("/notes") ->
                    respond("""{"notes":[${notes.joinToString(",")}]}""", HttpStatusCode.OK, jsonHeaders)
                req.method == HttpMethod.Post && path.endsWith("/notes") -> {
                    val item = """{"id":"n99","author":{"pid":"p1","handle":{"name":"Moi","tag":"ABCD"},"avatarColor":"#FF5A36"},"pos":42.5,"kind":"emoji","body":"🔥","createdAt":1700000000000}"""
                    notes += item
                    respond("""{"note":$item}""", HttpStatusCode.OK, jsonHeaders)
                }
                req.method == HttpMethod.Patch && path.contains("/notes/") -> {
                    val item = """{"id":"n99","author":{"pid":"p1","handle":{"name":"Moi","tag":"ABCD"},"avatarColor":"#FF5A36"},"pos":42.5,"kind":"text","body":"Incroyable","createdAt":1700000000000}"""
                    notes.clear(); notes += item
                    respond("""{"note":$item}""", HttpStatusCode.OK, jsonHeaders)
                }
                req.method == HttpMethod.Delete && path.contains("/notes/") -> {
                    notes.clear()
                    respond("", HttpStatusCode.NoContent)
                }
                else -> respond("{}", HttpStatusCode.NotFound, jsonHeaders)
            }
        }
        val settings = object : Settings {
            private val m = mutableMapOf<String, String>()
            override fun get(key: String) = m[key]
            override fun set(key: String, value: String?) { if (value == null) m.remove(key) else m[key] = value }
        }
        val api = ApiClient(engine, "https://laststream.test", SessionStore(settings) { 1_700_000_000_000L })
        val ps = ProfileState(settings).apply { activate(Profile("p1", "Moi", "#FF5A36"), "FR") }
        return RealNotesRepository(SocialHttp(api, ps))
    }
}
