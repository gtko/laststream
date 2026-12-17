package app.laststream.core.data

import app.laststream.core.FakeServer
import app.laststream.core.Fixtures
import app.laststream.core.Reply
import app.laststream.core.api.ApiException
import app.laststream.core.repo.AuthState
import app.laststream.core.settings.InMemorySettings
import app.laststream.core.testGraph
import io.ktor.http.HttpMethod
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

class AuthRepositoryTest {
    private fun signedIn(state: AuthState): AuthState.SignedIn = assertIs<AuthState.SignedIn>(state)

    @Test
    fun connexionPuisChoixDuProfil() = runTest {
        val server = FakeServer().also(Fixtures::account)
        val settings = InMemorySettings(mapOf("laststream.uiLang" to "fr"))
        val graph = testGraph(server, settings)

        assertTrue(graph.auth.signIn("  Alice ", "secret").isSuccess)
        val login = server.last(HttpMethod.Post, "/user/login")
        assertEquals("""{"username":"alice","password":"secret"}""", login.body)
        assertNull(login.headers["authorization"])

        // Deux profils : le sélecteur « Qui regarde ? » s'affiche.
        val s1 = signedIn(graph.auth.state.value)
        assertNull(s1.profile)
        assertEquals("alice", s1.account.email)
        assertEquals(listOf("p1", "p2"), s1.account.profiles.map { it.id })
        val p1 = s1.account.profiles[0]
        assertEquals("https://app.test/avatars/i/pixar/woody.webp", p1.avatarUrl)
        assertTrue(p1.isMain)
        val p2 = s1.account.profiles[1]
        assertTrue(p2.kid && p2.hasPin)
        assertEquals(10, p2.kidMaxAge)
        assertTrue(p2.avatarUrl!!.startsWith("https://api.dicebear.com/9.x/bottts/svg?seed=leo"))
        assertEquals("Bearer tok-1", server.last(HttpMethod.Get, "/user/me").headers["authorization"])

        graph.auth.selectProfile("p1")
        val s2 = signedIn(graph.auth.state.value)
        assertEquals("p1", s2.profile?.id)
        assertEquals("nuit", s2.profile?.themeId)
        assertEquals("p1", server.last(HttpMethod.Get, "/user/account/config").headers["x-profile-id"])
        // La bibliothèque du profil est relue à l'ouverture.
        assertEquals(listOf("603"), graph.library.myList.value.map { it.id })
        // Session persistée avec la config du compte.
        val stored = settings.get("laststream.session")!!
        assertTrue(stored.contains("tok-1") && stored.contains(Fixtures.CONFIG) && stored.contains("\"profileId\":\"p1\""))
    }

    @Test
    fun profileAvecPin() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.on(HttpMethod.Post, "/user/profiles/p2/unlock") { r ->
            if (r.body == """{"pin":"1234"}""") Reply(200, """{"token":"pin-tok","expiresAt":"2026-12-15T12:00:00.000Z"}""")
            else Reply(403, """{"error":"invalid_pin"}""")
        }
        val graph = testGraph(server)
        graph.auth.signIn("alice", "secret")

        val none = graph.auth.openProfile("p2")
        assertEquals(ApiException.PIN_REQUIRED, (none.exceptionOrNull() as ApiException).code)
        graph.auth.selectProfile("p2") // sans effet : PIN exigé
        assertNull(signedIn(graph.auth.state.value).profile)

        val wrong = graph.auth.openProfile("p2", "0000")
        assertEquals("invalid_pin", (wrong.exceptionOrNull() as ApiException).code)

        assertTrue(graph.auth.openProfile("p2", "1234").isSuccess)
        assertEquals("p2", signedIn(graph.auth.state.value).profile?.id)
        assertEquals("pin-tok", server.last(HttpMethod.Get, "/user/profiles/p2/library").headers["x-profile-token"])
    }

    @Test
    fun mauvaisIdentifiants() = runTest {
        val server = FakeServer()
        server.json(HttpMethod.Post, "/user/login", """{"error":"invalid_credentials"}""", status = 401)
        val graph = testGraph(server)
        val err = graph.auth.signIn("alice", "x").exceptionOrNull()
        assertIs<ApiException>(err)
        assertEquals("invalid_credentials", err.code)
        assertEquals(401, err.status)
    }

    @Test
    fun restaurationDeSession() = runTest {
        val server = FakeServer().also(Fixtures::account)
        val settings = InMemorySettings(mapOf("laststream.uiLang" to "fr"))
        testGraph(server, settings).apply { auth.signIn("alice", "secret"); auth.selectProfile("p1") }

        // Nouveau lancement : même stockage, profil rouvert sans repasser par le sélecteur.
        val again = testGraph(server, settings)
        assertIs<AuthState.Unknown>(again.auth.state.value)
        again.auth.restore()
        assertEquals("p1", signedIn(again.auth.state.value).profile?.id)
    }

    @Test
    fun sessionRefuseeAuRetour() = runTest {
        val server = FakeServer().also(Fixtures::account)
        val settings = InMemorySettings()
        testGraph(server, settings).auth.signIn("alice", "secret")
        server.json(HttpMethod.Get, "/user/me", """{"error":"unauthorized"}""", status = 401)

        val again = testGraph(server, settings)
        again.auth.restore()
        assertIs<AuthState.SignedOut>(again.auth.state.value)
        assertNull(settings.get("laststream.session"))
    }

    @Test
    fun sansSessionOnAfficheLaConnexion() = runTest {
        val graph = testGraph(FakeServer())
        graph.auth.restore()
        assertIs<AuthState.SignedOut>(graph.auth.state.value)
    }

    @Test
    fun serveurInjoignableGardeLaSession() = runTest {
        val server = FakeServer().also(Fixtures::account)
        val settings = InMemorySettings()
        testGraph(server, settings).auth.signIn("alice", "secret")
        server.json(HttpMethod.Get, "/user/me", """{"error":"internal"}""", status = 503)
        val again = testGraph(server, settings)
        val err = runCatching { again.auth.restore() }.exceptionOrNull()
        assertIs<ApiException>(err)
        assertIs<AuthState.Unknown>(again.auth.state.value)
        assertTrue(settings.get("laststream.session") != null)
    }

    @Test
    fun connexionParQrCode() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.json(HttpMethod.Post, "/user/device-login", """{"code":"ABCD-EFGH","poll":"poll-secret","expiresAt":"2026-12-15T10:10:00.000Z","interval":3}""", status = 201)
        var polls = 0
        server.on(HttpMethod.Post, "/user/device-login/poll") {
            polls++
            if (polls < 3) Reply(200, """{"status":"pending"}""")
            else Reply(200, """{"status":"approved","token":"dev-tok","expiresAt":"2027-01-14T10:00:00.000Z","profileId":"p1"}""")
        }
        val graph = testGraph(server)
        val login = graph.auth.startDeviceLogin().getOrThrow()
        assertEquals("ABCD-EFGH", login.code)
        assertEquals("https://app.test/#/appareil/ABCDEFGH", login.qrUrl)
        assertEquals(600, login.expiresInSec)
        assertEquals(3, login.intervalSec)
        assertEquals("""{"name":"Test TV"}""", server.last(HttpMethod.Post, "/user/device-login").body)

        assertTrue(graph.auth.awaitDeviceLogin(login.code).getOrThrow())
        assertEquals(3, polls)
        assertEquals("""{"poll":"poll-secret"}""", server.last(HttpMethod.Post, "/user/device-login/poll").body)
        assertEquals("Bearer dev-tok", server.last(HttpMethod.Get, "/user/me").headers["authorization"])
        // Le téléphone a validé depuis le profil p1 : ouvert directement.
        assertEquals("p1", signedIn(graph.auth.state.value).profile?.id)
    }

    @Test
    fun qrCodeExpire() = runTest {
        val server = FakeServer()
        server.json(HttpMethod.Post, "/user/device-login", """{"code":"ABCD-EFGH","poll":"p","expiresAt":"2026-12-15T10:10:00.000Z","interval":5}""", status = 201)
        server.json(HttpMethod.Post, "/user/device-login/poll", """{"error":"code_expired"}""", status = 410)
        val graph = testGraph(server)
        val login = graph.auth.startDeviceLogin().getOrThrow()
        assertFalse(graph.auth.awaitDeviceLogin(login.code).getOrThrow())
        assertFalse(graph.auth.awaitDeviceLogin("INCONNU").getOrThrow())
    }

    @Test
    fun compteNeufSansConfig() = runTest {
        val server = FakeServer().also(Fixtures::account)
        server.json(HttpMethod.Get, "/user/account/config", """{"config":null}""")
        server.json(HttpMethod.Post, "/config/encode", """{"config":"NEW-CFG"}""")
        server.on(HttpMethod.Put, "/user/account/config") { Reply(200, it.body ?: "") }
        val graph = testGraph(server)
        graph.auth.signIn("alice", "secret")
        graph.auth.selectProfile("p1")
        assertEquals("{}", server.last(HttpMethod.Post, "/config/encode").body)
        val put = server.last(HttpMethod.Put, "/user/account/config")
        assertEquals("""{"config":"NEW-CFG"}""", put.body)
        assertEquals("p1", put.headers["x-profile-id"])
        // Les routes /lt utilisent la nouvelle config.
        server.json(HttpMethod.Get, "/NEW-CFG/lt/tmdb/trending/all/week", """{"results":[]}""")
        assertEquals(emptyList(), graph.catalog.trending())
    }

    @Test
    fun deconnexion() = runTest {
        val server = FakeServer().also(Fixtures::account)
        val settings = InMemorySettings()
        val graph = testGraph(server, settings)
        graph.auth.signIn("alice", "secret")
        graph.auth.selectProfile("p1")
        graph.auth.leaveProfile()
        assertNull(signedIn(graph.auth.state.value).profile)
        graph.auth.signOut()
        assertIs<AuthState.SignedOut>(graph.auth.state.value)
        assertEquals(1, server.count(HttpMethod.Post, "/user/logout"))
        assertNull(settings.get("laststream.session"))
    }

    @Test
    fun jetonRefuseEnCoursDeRoute() = runTest {
        val server = FakeServer().also(Fixtures::account)
        val graph = testGraph(server)
        graph.auth.signIn("alice", "secret")
        graph.auth.selectProfile("p1")
        server.json(HttpMethod.Get, "/user/profiles/p1/library", """{"error":"unauthorized"}""", status = 401)
        assertTrue(runCatching { graph.library.refresh() }.isFailure)
        assertIs<AuthState.SignedOut>(graph.auth.state.value)
    }
}
