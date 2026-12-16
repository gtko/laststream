package app.laststream.core.props

import app.laststream.core.i18n.SourceCatalogText
import app.laststream.core.i18n.SourcesText
import app.laststream.core.model.AddonCatalog
import app.laststream.core.model.AppPlatform
import app.laststream.core.model.MediaServerKind
import app.laststream.core.model.MediaType
import app.laststream.core.model.SourceCatalog
import app.laststream.core.sources.AddonManifests
import app.laststream.core.sources.AddonMetas
import app.laststream.core.sources.IptvInput
import app.laststream.core.sources.JellyfinApi
import app.laststream.core.sources.MediaFile
import app.laststream.core.sources.MediaLibrary
import app.laststream.core.sources.PlexApi
import app.laststream.core.sources.TvBoxes
import app.laststream.core.sources.UnifiedOrder
import io.kotest.property.Arb
import io.kotest.property.arbitrary.boolean
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.string
import io.kotest.property.arbitrary.stringPattern
import io.kotest.property.checkAll
import io.kotest.property.forAll
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Concept 9 — propriétés des sources : ordre unique, adresses d'extension, médiathèque, Plex, Jellyfin, TV, textes. */
class SourcesPropertyTest {
    private val ids = Arb.list(Arb.stringPattern("[a-z0-9]{1,6}"), 0..6)

    @Test
    fun unifiedOrderGardeChaqueElementUneFois() = runTest {
        checkAll(PROPS, ids, ids, Arb.list(Arb.stringPattern("[ma]:[a-z0-9]{1,6}"), 0..10)) { media, addons, saved ->
            val m = media.distinct()
            val a = addons.distinct()
            val merged = UnifiedOrder.merge(saved, m, a)
            // Chaque élément vivant une fois, rien d'autre ; chaque côté garde son propre ordre.
            assertEquals((m.map(UnifiedOrder::mediaKey) + a.map(UnifiedOrder::addonKey)).toSet(), merged.toSet())
            assertEquals(merged.size, merged.toSet().size)
            val split = UnifiedOrder.split(merged)
            assertEquals(m, split.media)
            assertEquals(a, split.addons)
            assertTrue(split.after.all { it in m })
            assertEquals(merged, UnifiedOrder.parse(UnifiedOrder.encode(merged)))
        }
    }

    @Test
    fun unifiedOrderMoveEstUnePermutation() = runTest {
        checkAll(PROPS, Arb.list(Arb.stringPattern("[ma]:[a-z]{1,4}"), 1..8), Arb.int(-3..12)) { raw, to ->
            val order = raw.distinct()
            val key = order[(to and 0x7) % order.size]
            val moved = UnifiedOrder.move(order, key, to)
            assertEquals(order.sorted(), moved.sorted())
            assertEquals(to.coerceIn(0, order.size - 1), moved.indexOf(key))
        }
    }

    @Test
    fun manifestNormaliseEstIdempotent() = runTest {
        checkAll(PROPS, Arb.stringPattern("(stremio|https?)://[a-z]{1,8}\\.[a-z]{2,3}(/[a-z0-9]{1,5}){0,3}/?(manifest\\.json)?")) { raw ->
            val n = AddonManifests.normalizeManifestUrl(raw)
            assertTrue(n.startsWith("http") && n.endsWith("/manifest.json"), n)
            assertEquals(n, AddonManifests.normalizeManifestUrl(n))
            assertTrue(AddonManifests.configureUrl(raw).endsWith("/configure"))
            assertEquals(n.removeSuffix("/manifest.json"), AddonManifests.baseOf(raw))
            assertEquals(AddonManifests.baseOf(raw) + "/catalog/movie/top.json", AddonManifests.catalogUrl(AddonManifests.baseOf(raw), "movie", "top"))
        }
    }

    @Test
    fun encodageSansCaractereReserve() = runTest {
        forAll(PROPS, Arb.string(0..20)) { s -> AddonManifests.enc(s).none { it in " /?#&" } }
    }

    @Test
    fun addonMetasRangeeSansDoublon() = runTest {
        checkAll(PROPS, Arb.list(Arb.stringPattern("[0-9]{1,3}"), 0..8), Arb.element("movie", "series", "tv", "other")) { tmdbIds, type ->
            val cat = AddonCatalog(type, "top", "Top")
            val titles = tmdbIds.map { app.laststream.core.model.TitleSummary(it, MediaType.Movie, "t$it") }
            val row = AddonMetas.row("https://a.b", "Addon", cat, titles)
            if (titles.isEmpty()) assertEquals(null, row) else assertEquals(tmdbIds.distinct().size, row!!.items.size)
            assertEquals(AddonMetas.typeOf(type) != null, AddonMetas.homeCatalogs(listOf(cat)).isNotEmpty())
        }
    }

    @Test
    fun mediathequeQualiteEtCles() = runTest {
        checkAll(PROPS, Arb.int(0..5000), Arb.stringPattern("[0-9]{1,6}"), Arb.boolean()) { h, tmdb, movie ->
            val q = MediaLibrary.quality(h)
            assertEquals(h <= 0, q == null)
            assertTrue(q == null || q.endsWith("p"), "$q")
            val type = if (movie) MediaType.Movie else MediaType.Series
            val keys = MediaLibrary.ownedKeys(type, tmdb, "tt$tmdb")
            assertEquals(2, keys.size)
            val owned = MediaLibrary.ownedSet(listOf(app.laststream.core.sources.IndexedTitle(type, "k", tmdb = tmdb)))
            assertTrue(keys.first() in owned)
            assertEquals("1:$h", MediaLibrary.episodeKey(1, h))
        }
    }

    @Test
    fun plexEtJellyfinAdressesDeLecture() = runTest {
        checkAll(PROPS, Arb.stringPattern("[a-z0-9]{4,10}"), Arb.stringPattern("/[a-z]{1,6}/[0-9]{1,4}")) { token, ref ->
            val file = MediaFile(ref = ref, name = "f", sourceId = "s")
            assertTrue(PlexApi.streamUrl("http://nas:32400", token, file).contains(token))
            assertEquals(token, PlexApi.headers("client", token)["X-Plex-Token"])
            val jf = JellyfinApi.streamUrl(MediaServerKind.Jellyfin, "http://nas:8096/", token, file)
            assertTrue(jf.startsWith("http://nas:8096/") && jf.contains(token), jf)
            assertTrue(JellyfinApi.apiBase(MediaServerKind.Emby, "http://e:8096").endsWith("/emby"))
        }
    }

    @Test
    fun tvBoxesCompteLesChaines() = runTest {
        checkAll(PROPS, Arb.int(0..40)) { n ->
            val text = "#EXTM3U\n" + (1..n).joinToString("") { "#EXTINF:-1,Chaîne $it\nhttp://tv/$it\n" }
            assertEquals(n, TvBoxes.countChannels(text))
            val x = TvBoxes.readIptvInput("http://iptv.test/get.php?username=u$n&password=p")
            assertEquals(IptvInput.Kind.Xtream, x.kind)
            assertTrue(x.guideUrl.contains("xmltv.php"))
        }
    }

    @Test
    fun catalogueEtTextesToujoursRemplis() = runTest {
        checkAll(PROPS, Arb.element(AppPlatform.entries), Arb.boolean(), Arb.string(0..6)) { platform, en, q ->
            val cats = SourceCatalog.forPlatform(platform)
            val filtered = SourceCatalog.filter(cats, q) { SourceCatalogText.name(it, en) }
            assertTrue(filtered.flatMap { it.items }.all { i -> cats.flatMap { it.items }.contains(i) })
            for (c in cats) assertTrue(SourceCatalogText.category(c.id, en).isNotBlank())
            for (i in cats.flatMap { it.items }) assertTrue(SourceCatalogText.name(i.id, en).isNotBlank())
            val t = SourcesText.of(if (en) "en" else "fr")
            assertTrue(t.error(q).isNotBlank() && t.downloadError(q).isNotBlank() && t.titlesCount(q.length).isNotBlank())
        }
    }
}
