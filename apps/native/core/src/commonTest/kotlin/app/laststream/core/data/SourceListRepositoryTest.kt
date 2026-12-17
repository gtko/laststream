package app.laststream.core.data

import app.laststream.core.FakeServer
import app.laststream.core.Fixtures
import app.laststream.core.Reply
import app.laststream.core.SourcesFixtures
import app.laststream.core.model.AddonStatus
import app.laststream.core.model.EntryAction
import app.laststream.core.model.MediaServerKind
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.SourceEntry
import app.laststream.core.model.SourceMode
import app.laststream.core.model.TitleSummary
import app.laststream.core.settings.InMemorySettings
import app.laststream.core.testGraph
import io.ktor.http.HttpMethod
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

class SourceListRepositoryTest {
    private val cfg = "/${Fixtures.CONFIG}"

    private suspend fun ready(server: FakeServer, settings: app.laststream.core.repo.Settings = SourcesFixtures.settingsWithPlex(), profile: String = "p1") =
        testGraph(server, settings).also {
            it.auth.signIn("alice", "secret")
            it.auth.selectProfile(profile)
        }

    private fun server() = FakeServer().also(SourcesFixtures::addons)

    @Test
    fun listeUniqueMediathequePuisExtensions() = runTest {
        val repo = ready(server()).sourceList
        repo.refresh()
        val e = repo.entries.value
        assertEquals(listOf("m:ms-1", "a:${SourcesFixtures.ADDON}", "a:t:http://t.local"), e.map { it.key })
        val addon = assertIs<SourceEntry.Addon>(e[1])
        assertEquals(AddonStatus.Ok, addon.status)
        assertEquals("1.2.0", addon.manifest?.version)
        assertTrue(addon.manifest!!.configurable)
        assertTrue(assertIs<SourceEntry.Addon>(e[2]).addon.legacy)
        assertEquals(SourceMode.Open, repo.mode.value)
        assertEquals(setOf("movie:603", "imdb:tt0133093"), repo.owned.value)
    }

    @Test
    fun ajoutEnregistreDansLaConfigDuCompte() = runTest {
        val s = server()
        val repo = ready(s).sourceList
        repo.refresh()
        assertTrue(repo.addAddon("stremio://deux.addon/cfg").isSuccess)
        assertEquals("a:https://deux.addon/cfg/manifest.json", repo.entries.value.last().key)
        val encode = s.last(HttpMethod.Post, "/config/encode").body.orEmpty()
        // L'ancienne config est passée (secrets masqués gardés par le serveur), les champs inconnus conservés.
        assertTrue(encode.contains("\"previous\":\"${Fixtures.CONFIG}\"") && encode.contains("\"token\":\"secret\"") && encode.contains("deux.addon"), encode)
        val put = s.last(HttpMethod.Put, "/user/account/config")
        assertEquals("p1", put.headers["x-profile-id"])
        assertTrue(put.body.orEmpty().contains("NEW"))
        assertEquals("duplicate", repo.addAddon("https://deux.addon/cfg/manifest.json").exceptionOrNull()?.message)
    }

    @Test
    fun seulLeProfilPrincipalChangeLesExtensions() = runTest {
        val repo = ready(server(), profile = "p2").sourceList
        repo.refresh()
        assertEquals(AccountAddons.MAIN_PROFILE_ONLY, repo.addAddon("https://deux.addon").exceptionOrNull()?.message)
    }

    @Test
    fun deplacerUnServeurSousUneExtension() = runTest {
        val s = server()
        val settings = SourcesFixtures.settingsWithPlex()
        val repo = ready(s, settings).sourceList
        repo.refresh()
        assertTrue(repo.apply("m:ms-1", EntryAction.Move(2)).isSuccess)
        assertEquals("m:ms-1", repo.entries.value[2].key)
        assertTrue(MediaServerStore(settings).servers.single().afterAddons)
        // L'ordre des extensions n'a pas changé : la config du compte n'est pas réécrite.
        assertEquals(0, s.count(HttpMethod.Put, "/user/account/config"))
        assertTrue(repo.apply("a:t:http://t.local", EntryAction.Move(0)).isSuccess)
        assertEquals(1, s.count(HttpMethod.Put, "/user/account/config"))
    }

    @Test
    fun actionsSurUneExtension() = runTest {
        val s = server()
        val settings = SourcesFixtures.settingsWithPlex()
        val repo = ready(s, settings).sourceList
        repo.refresh()
        val key = "a:${SourcesFixtures.ADDON}"
        repo.apply(key, EntryAction.Rename("Une"))
        repo.apply(key, EntryAction.Enable(false))
        assertEquals("Une", repo.entries.value[1].name)
        assertFalse(repo.entries.value[1].enabled)
        assertTrue(s.last(HttpMethod.Post, "/config/encode").body.orEmpty().contains("\"enabled\":false"))
        repo.apply(key, EntryAction.HomeCatalogs(true))
        assertTrue(MediaServerStore(settings).homeAddons.contains(SourcesFixtures.ADDON))
        repo.apply(key, EntryAction.Remove)
        assertTrue(repo.entries.value.none { it.key == key })
        assertTrue(MediaServerStore(settings).homeAddons.isEmpty())
    }

    @Test
    fun catalogueSurLAccueil() = runTest {
        val s = server()
        s.json(HttpMethod.Get, "$cfg/lt/tmdb/find/tt0133093", """{"movie_results":[{"id":604}]}""")
        val repo = ready(s).sourceList
        repo.refresh()
        assertTrue(repo.homeRows().isEmpty())
        repo.apply("a:${SourcesFixtures.ADDON}", EntryAction.HomeCatalogs(true))
        val rows = repo.homeRows()
        assertEquals(1, rows.size, "le catalogue à recherche obligatoire n'est pas sur l'accueil")
        assertEquals("Populaires · One", rows[0].title)
        assertEquals(listOf("603", "604"), rows[0].items.map { it.id })
    }

    @Test
    fun titreDExtensionSansTmdbOuvreSaFiche() = runTest {
        val s = server()
        s.json(HttpMethod.Get, "/catalog/movie/top.json", """{"metas":[{"id":"kitsu:9","type":"movie","name":"Akira","poster":"https://img/a.jpg","releaseInfo":"1988"}]}""")
        val repo = ready(s).sourceList
        repo.refresh()
        repo.apply("a:${SourcesFixtures.ADDON}", EntryAction.HomeCatalogs(true))
        val card = repo.homeRows().single().items.single()
        val ref = assertNotNull(app.laststream.core.model.AddonRefs.decode(card.id))
        assertEquals(app.laststream.core.model.AddonRef("https://addon.one", "movie", "kitsu:9"), ref)
        // Sans route `meta` : l'aperçu de la rangée.
        assertEquals("Akira", repo.addonTitle(ref)?.name)
        s.json(HttpMethod.Get, "/meta/movie/kitsu%3A9.json", """{"meta":{"name":"Akira (1988)","genres":["SF"],"runtime":124}}""")
        val fiche = assertNotNull(repo.addonTitle(ref))
        assertEquals("Akira (1988)", fiche.name)
        assertEquals("124 min", fiche.runtime)
        assertEquals(1988, fiche.year)
        s.json(HttpMethod.Get, "/stream/movie/kitsu%3A9.json", """{"streams":[{"name":"One","title":"Akira 1080p","url":"https://cdn.test/akira.mkv"},{"infoHash":"abc"}]}""")
        val streams = repo.addonStreams(ref, "kitsu:9")
        assertEquals(listOf("https://cdn.test/akira.mkv"), streams.map { it.url })
        assertEquals("One", streams.single().origin)
    }

    @Test
    fun fichiersDeLaMediathequePourUnTitre() = runTest {
        val s = server()
        s.json(HttpMethod.Get, "/library/metadata/42", """{"MediaContainer":{"Metadata":[{"title":"Matrix","Media":[{"height":1080,"videoCodec":"hevc","Part":[{"key":"/library/parts/7/file.mkv","file":"/films/Matrix.mkv","size":123,"container":"mkv"}]}]}]}}""")
        val repo = ready(s).sourceList
        repo.refresh()
        val streams = repo.ownedStreams(PlayRequest(TitleSummary("603", MediaType.Movie, "Matrix")))
        assertEquals(1, streams.size)
        assertTrue(streams[0].url.startsWith("http://nas:32400/library/parts/7/file.mkv?") && streams[0].url.contains("X-Plex-Token=ptok"), streams[0].url)
        assertEquals("1080p", streams[0].quality)
        assertTrue(repo.ownedStreams(PlayRequest(TitleSummary("1", MediaType.Movie, "Autre"))).isEmpty())
    }

    @Test
    fun connexionPlexParCodePin() = runTest {
        val s = server()
        s.json(HttpMethod.Post, "/api/v2/pins", """{"id":77,"code":"ABCD"}""")
        var polls = 0
        s.on(HttpMethod.Get, "/api/v2/pins/77") { polls++; Reply(200, if (polls < 2) """{"id":77}""" else """{"id":77,"authToken":"usertok"}""") }
        s.json(HttpMethod.Get, "/api/v2/resources", """[{"name":"NAS","provides":"server","owned":true,"accessToken":"srvtok","connections":[{"uri":"http://10.0.0.2:32400","local":true,"protocol":"http"}]},{"name":"Lecteur","provides":"player","connections":[{"uri":"http://x"}]}]""")
        s.json(HttpMethod.Get, "/identity", """{"MediaContainer":{}}""")
        s.json(HttpMethod.Get, "/library/sections", """{"MediaContainer":{"Directory":[{"key":"1","type":"movie"},{"key":"9","type":"artist"}]}}""")
        s.json(HttpMethod.Get, "/library/sections/1/all", """{"MediaContainer":{"Metadata":[{"ratingKey":"5","title":"Dune","Guid":[{"id":"tmdb://438631"},{"id":"imdb://tt1160419"}]},{"ratingKey":"6","title":"Sans id"}]}}""")
        val repo = ready(s, InMemorySettings()).sourceList
        val pin = repo.startPlexLogin().getOrThrow()
        assertEquals("ABCD", pin.code)
        assertTrue(pin.authUrl.startsWith("https://app.plex.tv/auth#?clientID="))
        assertTrue(repo.awaitPlexLogin(pin).getOrThrow())
        val plex = assertIs<SourceEntry.Media>(repo.entries.value.single { it is SourceEntry.Media })
        assertEquals("http://10.0.0.2:32400", plex.server.url)
        assertEquals("srvtok", plex.server.token)
        assertEquals(1, plex.server.titles)
        assertTrue("movie:438631" in repo.owned.value)
    }

    @Test
    fun codePlexExpire() = runTest {
        val s = server()
        s.on(HttpMethod.Get, "/api/v2/pins/78") { Reply(404, "{}") }
        val repo = ready(s, InMemorySettings()).sourceList
        assertFalse(repo.awaitPlexLogin(app.laststream.core.model.PlexPin(78, "X", "u")).getOrThrow())
    }

    @Test
    fun connexionJellyfin() = runTest {
        val s = server()
        s.json(HttpMethod.Get, "/System/Info/Public", """{"ServerName":"NAS"}""")
        s.json(HttpMethod.Post, "/Users/AuthenticateByName", """{"AccessToken":"jtok","User":{"Id":"u1"}}""")
        s.json(HttpMethod.Get, "/Users/u1/Items", """{"Items":[{"Type":"Movie","Id":"i1","Name":"Dune","ProviderIds":{"Tmdb":"438631"}},{"Type":"Episode","Id":"e"}],"TotalRecordCount":2}""")
        val repo = ready(s, InMemorySettings()).sourceList
        assertTrue(repo.connectServer(MediaServerKind.Jellyfin, "nas.local:8096/", "alice", "pw").isSuccess)
        val login = s.last(HttpMethod.Post, "/Users/AuthenticateByName")
        assertTrue(login.headers["authorization"].orEmpty().startsWith("MediaBrowser "))
        assertTrue(login.body.orEmpty().contains("\"Pw\":\"pw\""))
        val jf = assertIs<SourceEntry.Media>(repo.entries.value.single())
        assertEquals("http://nas.local:8096", jf.server.url)
        assertEquals(1, jf.server.titles)
        // Sans extension dans le compte : seulement la médiathèque.
        s.json(HttpMethod.Post, "/config/decode", """{"sources":[]}""")
        repo.refresh()
        assertEquals(SourceMode.Owned, repo.mode.value)
    }

    @Test
    fun identifiantsJellyfinRefuses() = runTest {
        val s = server()
        s.json(HttpMethod.Get, "/System/Info/Public", "{}")
        s.on(HttpMethod.Post, "/Users/AuthenticateByName") { Reply(401, "{}") }
        val repo = ready(s, InMemorySettings()).sourceList
        assertEquals("denied", repo.connectServer(MediaServerKind.Jellyfin, "http://e", "a", "b").exceptionOrNull()?.message)
        // Emby : API sous /emby, qui ne répond pas ici.
        assertEquals("server_unreachable", repo.connectServer(MediaServerKind.Emby, "http://e", "a", "b").exceptionOrNull()?.message)
        assertEquals("missing_fields", repo.connectServer(MediaServerKind.Emby, "http://e", " ", "b").exceptionOrNull()?.message)
    }

    @Test
    fun cleDeDebrideurVerifieeDepuisLAppareil() = runTest {
        val s = server()
        s.json(HttpMethod.Get, "/rest/1.0/user", """{"username":"a"}""")
        val repo = ready(s, InMemorySettings()).sourceList
        assertTrue(repo.addDebrid("realdebrid", " key ").isSuccess)
        assertEquals("Bearer key", s.last(HttpMethod.Get, "/rest/1.0/user").headers["authorization"])
        assertEquals("Real-Debrid", repo.entries.value.single().name)
        s.on(HttpMethod.Get, "/rest/1.0/user") { Reply(401, "{}") }
        assertTrue(repo.addDebrid("realdebrid", "bad").isFailure)
        s.json(HttpMethod.Get, "/api/account/info", """{"status":"success","customer_id":"1"}""")
        assertTrue(repo.addDebrid("premiumize", "pmkey").isSuccess)
        assertTrue(repo.entries.value.any { it.name == "Premiumize" })
        s.json(HttpMethod.Get, "/api/account/info", """{"status":"error","message":"bad key"}""")
        assertEquals("denied", repo.addDebrid("premiumize", "bad").exceptionOrNull()?.message)
        assertTrue(repo.addDebrid("inconnu", "k").isFailure)
    }

    @Test
    fun boxEtPlaylistsTv() = runTest {
        val s = server()
        s.on(HttpMethod.Get, "/freeboxtv/playlist.m3u") { Reply(200, "#EXTM3U\n#EXTINF:-1,TF1\nhttp://tv/1\n#EXTINF:-1,F2\nhttp://tv/2\n") }
        val repo = ready(s, InMemorySettings()).sourceList
        val boxes = repo.detectBoxes()
        assertEquals(3, boxes.size)
        assertEquals(2, boxes.first().channels)
        assertEquals(0, boxes.last().channels)
        assertTrue(repo.addTvList("", boxes.first().url).isSuccess)
        assertEquals("box", repo.tvLists.value.single().id)
        assertNotNull(repo.tvLists.value.single().box)
        assertTrue(repo.removeTvList("box").isSuccess)
        assertTrue(repo.tvLists.value.isEmpty())
        assertEquals("unreachable", repo.addTvList("x", "http://ailleurs/liste.m3u").exceptionOrNull()?.message)
    }
}
