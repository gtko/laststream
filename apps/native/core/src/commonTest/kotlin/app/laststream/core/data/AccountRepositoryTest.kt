package app.laststream.core.data

import app.laststream.core.AccountFake
import app.laststream.core.FakeServer
import app.laststream.core.Reply
import app.laststream.core.api.ApiException
import app.laststream.core.model.ProfileDraft
import app.laststream.core.model.SyncService
import app.laststream.core.repo.AuthState
import app.laststream.core.testGraph
import io.ktor.http.HttpMethod
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

class AccountRepositoryTest {
    private suspend fun graph(server: FakeServer, open: String? = "p1") = testGraph(server).also {
        it.auth.signIn("alice", "secret")
        if (open != null) it.auth.selectProfile(open)
    }

    @Test
    fun inscriptionPuisConnexion() = runTest {
        val server = FakeServer().also { AccountFake(it) }
        val g = testGraph(server)
        assertTrue(g.accounts.signUp(" Zoe ", "motdepasse", "LS-ABCD-EFGH-IJKL").isSuccess)
        val reg = server.last(HttpMethod.Post, "/user/register")
        assertEquals("""{"username":"zoe","password":"motdepasse","invite":"LS-ABCD-EFGH-IJKL"}""", reg.body)
        assertNull(reg.headers["authorization"])
        assertIs<AuthState.SignedIn>(g.auth.state.value)
    }

    @Test
    fun inscriptionSansInvitationNEnvoiePasLeChamp() = runTest {
        val server = FakeServer().also { AccountFake(it) }
        testGraph(server).accounts.signUp("zoe", "motdepasse", " ")
        assertEquals("""{"username":"zoe","password":"motdepasse"}""", server.last(HttpMethod.Post, "/user/register").body)
    }

    @Test
    fun lesAvatarsSontServisParLeServeurDuCompte() = runTest {
        val g = testGraph(FakeServer().also { AccountFake(it) })
        assertEquals("https://app.test/avatars/i/pixar/woody.webp", g.accounts.avatarImage("col:pixar:woody"))
        assertTrue(g.accounts.avatarImage("dicebear:lorelei:Luna")!!.startsWith("https://api.dicebear.com/9.x/lorelei/png"))
    }

    @Test
    fun inscriptionRefuseeRemonteLeCode() = runTest {
        val server = FakeServer().also { AccountFake(it) }
        server.json(HttpMethod.Post, "/user/register", """{"error":"username_taken"}""", 409)
        val e = testGraph(server).accounts.signUp("zoe", "motdepasse", null).exceptionOrNull()
        assertEquals("username_taken", (e as ApiException).code)
    }

    @Test
    fun infosDInscriptionEtInvitation() = runTest {
        val server = FakeServer().also { AccountFake(it) }
        server.json(HttpMethod.Get, "/user/invites/check", """{"valid":true,"inviter":{"name":"Bob","handle":null,"avatar":null}}""")
        val g = testGraph(server)
        assertTrue(g.accounts.signupInfo().inviteOnly)
        val ok = g.accounts.checkInvite("abc def")
        assertTrue(ok.valid)
        assertEquals("Bob", ok.inviter)
        assertEquals("abc def", server.last(HttpMethod.Get, "/user/invites/check").query["code"])
        server.json(HttpMethod.Get, "/user/invites/check", """{"error":"rate_limited"}""", 429)
        assertFalse(g.accounts.checkInvite("x").valid)
        server.json(HttpMethod.Get, "/user/signup-info", """{"error":"boom"}""", 500)
        assertTrue(g.accounts.signupInfo().inviteOnly)
    }

    @Test
    fun laGestionPasseParLeProfilPrincipal() = runTest {
        val server = FakeServer().also { AccountFake(it) }
        val g = graph(server)
        g.accounts.createProfile(ProfileDraft(name = "Zoé", clearAvatar = true, clearPin = true)).getOrThrow()
        val post = server.last(HttpMethod.Post, "/user/profiles")
        assertEquals("p1", post.headers["x-profile-id"])
        assertEquals("""{"name":"Zoé"}""", post.body)
        g.accounts.updateProfile("p2", ProfileDraft(kid = true, kidMaxAge = 16, clearPin = true)).getOrThrow()
        val patch = server.last(HttpMethod.Patch, "/user/profiles/p2")
        assertEquals("p1", patch.headers["x-profile-id"])
        assertEquals("""{"isKid":true,"kidMaxAge":16,"pin":null}""", patch.body)
        g.accounts.deleteProfile("p2").getOrThrow()
        assertEquals("p1", server.last(HttpMethod.Delete, "/user/profiles/p2").headers["x-profile-id"])
    }

    @Test
    fun unProfilChangeLuiMemeSonApparence() = runTest {
        val server = FakeServer().also { AccountFake(it) }
        val g = graph(server)
        g.accounts.updateProfile("p1", ProfileDraft(avatar = "col:amiibo-mario:mario", pin = "1234")).getOrThrow()
        assertEquals("p1", server.last(HttpMethod.Patch, "/user/profiles/p1").headers["x-profile-id"])
        val open = assertIs<AuthState.SignedIn>(g.auth.state.value).profile
        assertEquals("https://app.test/avatars/i/amiibo-mario/mario.webp", open?.avatarUrl)
        assertTrue(open?.hasPin == true)
    }

    @Test
    fun supprimerLeProfilOuvertRevientAuChoix() = runTest {
        val server = FakeServer().also { AccountFake(it) }
        val g = graph(server)
        g.accounts.deleteProfile("p1").getOrThrow()
        assertNull(assertIs<AuthState.SignedIn>(g.auth.state.value).profile)
    }

    @Test
    fun sansSessionLaGestionEchoue() = runTest {
        val g = testGraph(FakeServer().also { AccountFake(it) })
        assertEquals(ApiException.NOT_SIGNED_IN, (g.accounts.createProfile(ProfileDraft(name = "x")).exceptionOrNull() as ApiException).code)
    }

    @Test
    fun supprimerLeCompteEnvoieLeMotDePasse() = runTest {
        val server = FakeServer().also { AccountFake(it) }
        val g = graph(server)
        g.accounts.deleteAccount("secret").getOrThrow()
        assertEquals("""{"password":"secret"}""", server.last(HttpMethod.Delete, "/user/account").body)
        assertEquals(AuthState.SignedOut, g.auth.state.value)
        server.on(HttpMethod.Delete, "/user/account") { Reply(403, """{"error":"invalid_password"}""") }
        val g2 = graph(server)
        assertEquals("invalid_password", (g2.accounts.deleteAccount("x").exceptionOrNull() as ApiException).code)
        assertIs<AuthState.SignedIn>(g2.auth.state.value)
    }

    @Test
    fun reglagesIllisiblesEtVides() = runTest {
        val server = FakeServer().also { AccountFake(it) }
        val g = graph(server)
        g.accounts.savePrefs("p1", app.laststream.core.model.ProfilePrefs()).getOrThrow()
        assertEquals(0, server.count(HttpMethod.Put, "/user/profiles/p1/settings"))
        server.json(HttpMethod.Get, "/user/profiles/p1/settings", """{"error":"boom"}""", 500)
        assertNull(g.accounts.prefsOf("p1"))
    }

    @Test
    fun catalogueDesAvatarsFiltre() = runTest {
        val g = graph(FakeServer().also { AccountFake(it) })
        val c = g.accounts.avatarCatalog()
        assertEquals(listOf("jeux" to "Jeux vidéo"), c.families)
        assertEquals(listOf("amiibo-mario"), c.collections.map { it.id })
        assertTrue(c.collections[0].kid)
        assertEquals(listOf("col:amiibo-mario:mario"), c.featured.map { it.value })
        assertEquals("https://app.test/avatars/i/amiibo-mario/mario.webp", c.featured[0].imageUrl)
        assertEquals(listOf("Mario"), g.accounts.avatarsOf("amiibo-mario").map { it.name })
        assertTrue(g.accounts.avatarsOf("../x").isEmpty())
    }

    @Test
    fun synchroEtFoyer() = runTest {
        val server = FakeServer().also { AccountFake(it) }
        val g = graph(server)
        val states = g.connections.syncStates("p1")
        assertTrue(states.first { it.service == SyncService.Trakt }.available)
        assertFalse(states.first { it.service == SyncService.Simkl }.available)
        val code = g.connections.startSync("p1", SyncService.Trakt).getOrThrow()
        assertEquals(600, code.expiresInSec)
        assertEquals("https://trakt.tv/activate", code.qrUrl)
        server.json(HttpMethod.Post, "/user/profiles/p1/sync/trakt/device/poll", """{"status":"denied"}""")
        assertFalse(g.connections.awaitSync("p1", code).getOrThrow())
        val link = g.connections.createHouseholdInvite("p2").getOrThrow()
        assertEquals("https://app.test/#/foyer/tok_inv1", link.url)
        assertEquals("p1", server.last(HttpMethod.Post, "/user/profiles/p2/household-invite").headers["x-profile-id"])
    }
}
