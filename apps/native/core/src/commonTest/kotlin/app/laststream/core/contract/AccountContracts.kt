package app.laststream.core.contract

import app.laststream.core.AccountFake
import app.laststream.core.FakeServer
import app.laststream.core.demo.DemoGraph
import app.laststream.core.model.LangPrefs
import app.laststream.core.model.ProfileDraft
import app.laststream.core.model.ProfilePrefs
import app.laststream.core.model.SyncService
import app.laststream.core.repo.AccountRepository
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.AuthState
import app.laststream.core.repo.ConnectionsRepository
import app.laststream.core.testGraph
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

// Concept 3 — Contrats du compte et des services reliés, exécutés sur la démo et sur l'implémentation réelle (faux serveur).

abstract class AccountRepositoryContract {
    /** Graphe connecté, profil principal [profileId] ouvert. */
    abstract suspend fun ready(): AppGraph
    abstract val profileId: String

    private fun profiles(g: AppGraph) = assertIs<AuthState.SignedIn>(g.auth.state.value).account.profiles

    @Test
    fun creerModifierSupprimerUnProfil() = runTest {
        val g = ready()
        val created = g.accounts.createProfile(ProfileDraft(name = " Zoé ", color = "#19c3a6", kid = true, kidMaxAge = 12)).getOrThrow()
        assertEquals("Zoé", created.name)
        assertTrue(created.kid)
        assertTrue(profiles(g).any { it.id == created.id && it.name == "Zoé" })
        val renamed = g.accounts.updateProfile(created.id, ProfileDraft(name = "Zoé B")).getOrThrow()
        assertEquals("Zoé B", renamed.name)
        assertEquals("Zoé B", profiles(g).first { it.id == created.id }.name)
        assertTrue(g.accounts.deleteProfile(created.id).isSuccess)
        assertFalse(profiles(g).any { it.id == created.id })
    }

    @Test
    fun leProfilOuvertSuitSesChangements() = runTest {
        val g = ready()
        g.accounts.updateProfile(profileId, ProfileDraft(color = "#ec4899")).getOrThrow()
        assertEquals("#ec4899", assertIs<AuthState.SignedIn>(g.auth.state.value).profile?.color)
    }

    @Test
    fun lesReglagesEnregistresSontRelus() = runTest {
        val g = ready()
        val prefs = ProfilePrefs(region = "BE", skipIntro = true, langPrefs = LangPrefs(audio = "en"), homeGenres = listOf("27", "anime"), customPalettes = PALETTES)
        assertTrue(g.accounts.savePrefs(profileId, prefs).isSuccess)
        val back = assertNotNull(g.accounts.prefsOf(profileId))
        assertEquals("BE", back.region)
        assertEquals(true, back.skipIntro)
        assertEquals("en", back.langPrefs?.audio)
        assertEquals(listOf("27", "anime"), back.homeGenres)
        assertEquals(PALETTES, back.customPalettes)
    }

    @Test
    fun lesAvatarsSontDesCollections() = runTest {
        val g = ready()
        val catalog = g.accounts.avatarCatalog()
        assertTrue(catalog.collections.isNotEmpty())
        val col = catalog.collections.first { it.id == "amiibo-mario" }
        val avatars = g.accounts.avatarsOf(col.id)
        assertTrue(avatars.isNotEmpty())
        assertTrue(avatars.all { it.value.startsWith("col:${col.id}:") && it.imageUrl.endsWith(".webp") })
    }

    @Test
    fun supprimerLeCompteDeconnecte() = runTest {
        val g = ready()
        assertTrue(g.accounts.deleteAccount("motdepasse").isSuccess)
        assertEquals(AuthState.SignedOut, g.auth.state.value)
    }

    private companion object {
        const val PALETTES = """[{"name":"Mer","colors":{"bg":"#001122","surface":"#112233","text":"#eeeeee","accent":"#33ccff"}}]"""
    }
}

abstract class ConnectionsRepositoryContract {
    abstract suspend fun ready(): ConnectionsRepository
    abstract val profileId: String

    @Test
    fun relierPuisDelierTrakt() = runTest {
        val c = ready()
        assertEquals(SyncService.entries, c.syncStates(profileId).map { it.service })
        val code = c.startSync(profileId, SyncService.Trakt).getOrThrow()
        assertTrue(code.userCode.isNotBlank())
        assertEquals(true, c.awaitSync(profileId, code).getOrThrow())
        assertTrue(c.syncStates(profileId).first { it.service == SyncService.Trakt }.connected)
        assertTrue(c.runSync(profileId, SyncService.Trakt).isSuccess)
        assertTrue(c.unlinkSync(profileId, SyncService.Trakt).isSuccess)
        assertFalse(c.syncStates(profileId).first { it.service == SyncService.Trakt }.connected)
    }

    @Test
    fun uneInvitationCreeeEstListee() = runTest {
        val c = ready()
        val link = c.createHouseholdInvite("p2").getOrThrow()
        assertTrue(link.url.contains("/#/foyer/"))
        assertTrue(c.householdInvites().any { it.id == link.id && it.profileId == "p2" })
        assertTrue(c.revokeHouseholdInvite(link.id).isSuccess)
    }

    @Test
    fun lesBilletsDeParrainageSEnvoient() = runTest {
        val c = ready()
        val tickets = c.referrals()
        val free = tickets.first { it.state == "free" }
        assertTrue(free.url.contains("/?invite="))
        assertTrue(tickets.any { it.state == "used" && it.invitee != null })
        assertTrue(c.markReferralSent(free.id, true).isSuccess)
        assertEquals("sent", c.referrals().first { it.id == free.id }.state)
        assertEquals("Salut", c.updateReferralMessage(free.id, "Salut").getOrThrow().message)
        assertEquals("free", c.regenerateReferral(free.id).getOrThrow().state)
        assertTrue(c.markReferralSent(tickets.first { it.state == "used" }.id, true).isFailure)
    }
}

private suspend fun demoReady() = DemoGraph().also { it.auth.signIn("", ""); it.auth.selectProfile("p1") }

private suspend fun realReady() = testGraph(FakeServer().also { AccountFake(it) }).also {
    it.auth.signIn("alice", "secret")
    it.auth.selectProfile("p1")
}

class DemoAccountContractTest : AccountRepositoryContract() {
    override suspend fun ready() = demoReady()
    override val profileId = "p1"
}

class RealAccountContractTest : AccountRepositoryContract() {
    override suspend fun ready() = realReady()
    override val profileId = "p1"
}

class DemoConnectionsContractTest : ConnectionsRepositoryContract() {
    override suspend fun ready() = demoReady().connections
    override val profileId = "p1"
}

class RealConnectionsContractTest : ConnectionsRepositoryContract() {
    override suspend fun ready() = realReady().connections
    override val profileId = "p1"
}
