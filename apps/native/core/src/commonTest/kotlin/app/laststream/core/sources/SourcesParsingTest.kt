package app.laststream.core.sources

import app.laststream.core.model.CatalogDisplay
import app.laststream.core.model.MediaServer
import app.laststream.core.model.MediaServerKind
import app.laststream.core.model.MediaType
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class SourcesParsingTest {
    private fun obj(s: String): JsonObject = Json.parseToJsonElement(s).jsonObject

    @Test
    fun ordreUniqueNouveauxElements() {
        // Un nouveau serveur se place après le dernier serveur, une nouvelle extension en bas ; les disparus sont oubliés.
        assertEquals(listOf("m:a", "a:x", "m:b", "a:y", "a:z"), UnifiedOrder.merge(listOf("m:a", "a:x", "m:b", "a:y", "m:gone"), listOf("a", "b"), listOf("x", "y", "z")))
        assertEquals(listOf("m:n", "a:x"), UnifiedOrder.merge(listOf("a:x"), listOf("n"), listOf("x")))
        assertEquals(SplitOrder(listOf("a", "b"), listOf("x"), listOf("b")), UnifiedOrder.split(listOf("m:a", "a:x", "m:b")))
        assertEquals(emptyList(), UnifiedOrder.parse("{pas du json"))
        assertEquals(listOf("m:1"), UnifiedOrder.parse("""["m:1", 3, "z:2", "a:"]"""))
        assertEquals(listOf("m:1"), UnifiedOrder.move(listOf("m:1"), "m:absent", 0))
    }

    @Test
    fun adressesDesExtensions() {
        assertEquals("https://a.b/x/manifest.json?k=1", AddonManifests.normalizeManifestUrl(" stremio://a.b/x?k=1 "))
        assertEquals("https://a.b/manifest.json", AddonManifests.normalizeManifestUrl("a.b"))
        assertEquals("", AddonManifests.normalizeManifestUrl("pas une url"))
        assertEquals("", AddonManifests.normalizeManifestUrl(null))
        assertEquals("", AddonManifests.baseOf("https://"))
        assertEquals("", AddonManifests.configureUrl(""))
        assertEquals("https://a.b/catalog/movie/top%20fr/skip=100.json", AddonManifests.catalogUrl("https://a.b", "movie", "top fr", 100))
    }

    @Test
    fun manifestEtCatalogues() {
        val m = AddonManifests.parse(obj("""{"name":"One","icon":"https://i/x.png","types":["movie"," ",3],"idPrefixes":["tt"],
            "resources":[{"name":"stream","idPrefixes":["kitsu"]}],"behaviorHints":{"configurationRequired":true},
            "catalogs":[{"type":"movie","id":"a"},{"type":"movie","id":"g","extra":[{"name":"genre","isRequired":true,"options":["Action"]}]},
            {"type":"movie","id":"h","extraRequired":["skip"]},{"type":"movie","id":"n","extra":[{"name":"genre","isRequired":true}]},{"type":"","id":"x"},"bad"]}"""))
        assertEquals("https://i/x.png", m.logo)
        assertEquals(listOf("movie"), m.types)
        assertTrue(m.hasStream && m.configurable)
        assertEquals(listOf("tt", "kitsu"), m.idPrefixes)
        assertEquals(listOf(CatalogDisplay.Home, CatalogDisplay.Home, CatalogDisplay.Hidden, CatalogDisplay.Hidden), m.catalogs.map { it.display })
        assertEquals("a", m.catalogs[0].name)
    }

    @Test
    fun fichesDUnCatalogue() {
        val metas = AddonMetas.parsePage(obj("""{"metas":[{"id":"tmdb:1","name":"A","type":"series","year":2020,"poster":"ftp://x"},
            {"id":"x1","name":"B","moviedb_id":5,"imdb_id":"tt1234567","background":"https://b"},{"id":"y","name":"C"},{"name":"sans id"}]}"""), "movie")
        assertEquals(3, metas.size)
        assertEquals(MediaType.Series, metas[0].type)
        assertEquals(2020, metas[0].year)
        assertNull(metas[0].poster)
        assertEquals("5", metas[1].tmdb)
        assertEquals("tt1234567", metas[1].imdb)
        assertNull(AddonMetas.toTitle(metas[2]))
        assertEquals("B", AddonMetas.toTitle(metas[1])?.title)
        assertTrue(AddonMetas.parsePage(obj("""{"metas":[]}"""), "channel").isEmpty())
    }

    @Test
    fun plexInventaireEtFichiers() {
        val meta = obj("""{"ratingKey":"9","title":"T","guid":"com.plexapp.agents.themoviedb://77?lang=fr",
            "Media":[{"videoResolution":"4k","container":"MKV","Part":[{"key":"/library/parts/1/a.mkv","file":"C:\\films\\a.mkv","size":5},{"key":"/autre"}]}]}""")
        assertEquals(IndexedTitle(MediaType.Movie, "9", "T", "77", null), PlexApi.titleOf(meta, MediaType.Movie))
        val f = PlexApi.filesOf(meta).single()
        assertEquals("a.mkv", f.name)
        assertEquals(2160, f.height)
        assertEquals("mkv", f.container)
        assertNull(PlexApi.titleOf(obj("""{"ratingKey":"1"}"""), MediaType.Movie))
        val eps = PlexApi.episodesOf(obj("""{"MediaContainer":{"Metadata":[{"parentIndex":1,"index":2,"Media":[{"Part":[{"key":"/library/parts/2/e.mkv"}]}]},{"index":3}]}}"""))
        assertEquals(setOf("1:2"), eps.keys)
        assertNull(PlexApi.pinOf(obj("""{"id":0,"code":"x"}"""), "c"))
        assertNull(PlexApi.tokenOf(obj("{}")))
        assertTrue(PlexApi.sectionPageUrl("http://p", "1", 500).contains("X-Plex-Container-Start=500"))
        assertEquals("http://p/library/parts/1?x=1&download=0&X-Plex-Token=t", PlexApi.streamUrl("http://p", "t", MediaFile("/library/parts/1?x=1", "n")))
    }

    @Test
    fun jellyfinInventaireEtFichiers() {
        val item = obj("""{"Type":"Movie","Id":"i","Name":"N","ProviderIds":{"Imdb":"tt0133093","Tmdb":"0"},
            "MediaSources":[{"Id":"s","Path":"/m/N.mkv","Size":9,"Container":"mkv,webm","MediaStreams":[{"Type":"Video","Height":720,"Codec":"h264"},{"Type":"Audio","Language":"fre","IsDefault":true},{"Type":"Audio","Language":"eng"}]},{"Protocol":"Http"}]}""")
        assertEquals(IndexedTitle(MediaType.Movie, "i", "N", null, "tt0133093"), JellyfinApi.titleOf(item))
        val f = JellyfinApi.filesOf(item).single()
        assertEquals(listOf("fr", "en"), f.languages)
        assertEquals("mkv", f.container)
        assertNull(JellyfinApi.titleOf(obj("""{"Type":"Episode"}""")))
        assertNull(JellyfinApi.loginOf(obj("""{"AccessToken":"t"}""")))
        val eps = JellyfinApi.episodesOf(obj("""{"Items":[{"Id":"e","ParentIndexNumber":1,"IndexNumber":1,"IndexNumberEnd":2,"MediaSources":[{"Id":"s"}]},{"Id":"z","ParentIndexNumber":1}]}"""))
        assertEquals(setOf("1:1", "1:2"), eps.keys)
        assertEquals("X-Emby-Token", JellyfinApi.authHeaders(MediaServerKind.Emby, "d", "t").keys.last())
        assertNull(JellyfinApi.lang2("  "))
        assertEquals("ko", JellyfinApi.lang2("kor"))
        assertTrue(JellyfinApi.itemsPageUrl(MediaServerKind.Emby, "http://e/emby", "u", 0).startsWith("http://e/emby/Users/u/Items"))
    }

    @Test
    fun mediathequeEtTv() {
        val server = MediaServer("s", MediaServerKind.Plex, "P", afterAddons = true)
        val stream = MediaLibrary.toStream(server, MediaFile("r", "f.mkv", height = 1080, sizeBytes = 3), "http://u", 1)
        assertTrue(stream.score < 0)
        assertEquals("1080p", stream.quality)
        assertEquals(null, MediaLibrary.find(emptyList(), MediaType.Movie, "1", null))
        assertEquals(0, TvBoxes.countChannels("pas une playlist"))
        assertEquals(IptvInput.Kind.Invalid, TvBoxes.readIptvInput("nope").kind)
        assertEquals(IptvInput.Kind.M3u, TvBoxes.readIptvInput("http://x/list.m3u").kind)
        assertFalse(TvBoxes.CANDIDATES.isEmpty())
    }
}
