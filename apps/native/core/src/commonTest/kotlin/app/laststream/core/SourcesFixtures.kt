package app.laststream.core

import app.laststream.core.api.ApiClient
import app.laststream.core.api.SessionStore
import app.laststream.core.data.DownloadTransfer
import app.laststream.core.data.MemoryDownloadStore
import app.laststream.core.data.RealDownloadsRepository
import app.laststream.core.model.MediaServer
import app.laststream.core.model.MediaServerKind
import app.laststream.core.model.StreamSource
import app.laststream.core.repo.Settings
import app.laststream.core.settings.InMemorySettings
import io.ktor.http.HttpMethod
import kotlinx.coroutines.CoroutineScope
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json

/** Réponses des extensions, de la configuration du compte et des serveurs de médias pour les tests des sources. */
object SourcesFixtures {
    const val ADDON = "https://addon.one/manifest.json"
    const val MANIFEST = """{"id":"one","name":"One","version":"1.2.0","description":"Films","logo":"https://addon.one/logo.png",
      "types":["movie","series"],"resources":["catalog",{"name":"stream","types":["movie"]}],"behaviorHints":{"configurable":true},
      "catalogs":[{"type":"movie","id":"top","name":"Populaires"},{"type":"movie","id":"hidden","name":"Caché","extra":[{"name":"search","isRequired":true}]}]}"""
    const val DECODED = """{"region":"FR","sources":[{"type":"upstream","url":"$ADDON","name":"One","token":"secret"},{"type":"torznab","name":"Vieux","baseUrl":"http://t.local"}]}"""
    const val CATALOG = """{"metas":[{"id":"tmdb:603","type":"movie","name":"Matrix","poster":"https://img/p.jpg","releaseInfo":"1999"},{"id":"tt0133093","type":"movie","name":"Matrix bis"},{"id":"x","type":"movie"}]}"""

    /** Compte, configuration chiffrée et extension servis par [server]. */
    fun addons(server: FakeServer) {
        Fixtures.account(server)
        server.json(HttpMethod.Post, "/config/decode", DECODED)
        server.json(HttpMethod.Post, "/config/encode", """{"config":"NEW"}""")
        server.on(HttpMethod.Put, "/user/account/config") { Reply(204) }
        server.json(HttpMethod.Get, "/manifest.json", MANIFEST)
        server.json(HttpMethod.Get, "/catalog/movie/top.json", CATALOG)
    }

    val plex = MediaServer("ms-1", MediaServerKind.Plex, "Plex du salon", "http://nas:32400", "ptok", titles = 1)

    /** Paramètres avec un serveur Plex déjà connecté et inventorié. */
    fun settingsWithPlex(): Settings = InMemorySettings(mapOf("laststream.uiLang" to "fr")).also {
        it.set("ls.mediaServers.v1", Json.encodeToString(ListSerializer(MediaServer.serializer()), listOf(plex)))
        it.set("ls.mediaIndex.ms-1", """[{"type":"Movie","key":"42","title":"Matrix","tmdb":"603","imdb":"tt0133093"}]""")
    }

    val film = StreamSource("s1", "Film", "https://cdn.test/film.mkv", "One", "1080p", sizeBytes = 10, filename = "Film.2020.1080p.mkv")

    /** Téléchargements réels sur [server], transferts dans [scope], flux résolu : [film]. */
    fun downloads(server: FakeServer, scope: CoroutineScope, settings: Settings = InMemorySettings(), store: MemoryDownloadStore = MemoryDownloadStore()): RealDownloadsRepository {
        val api = ApiClient(server.engine, Fixtures.BASE, SessionStore(settings) { Fixtures.NOW }) { Fixtures.NOW }
        return RealDownloadsRepository(settings, store, DownloadTransfer(api, store), { listOf(film) }, scope, { Fixtures.NOW }, pause = {})
    }
}
