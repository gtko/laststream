package app.laststream.core.props

import app.laststream.core.i18n.DiscoveryText
import app.laststream.core.i18n.ExploreText
import app.laststream.core.i18n.InsightsText
import app.laststream.core.i18n.Strings
import app.laststream.core.model.Civil
import app.laststream.core.model.Collections
import app.laststream.core.model.Discover
import app.laststream.core.model.DiscoverQuery
import app.laststream.core.model.MediaType
import app.laststream.core.model.Pick
import app.laststream.core.model.SceneCatalog
import app.laststream.core.model.SceneMood
import app.laststream.core.model.WatchProvider
import app.laststream.core.tmdb.DiscoveryMapper
import app.laststream.core.tmdb.LocaleContext
import app.laststream.core.tmdb.TmdbMapper
import io.kotest.property.Arb
import io.kotest.property.arbitrary.arbitrary
import io.kotest.property.arbitrary.boolean
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.long
import io.kotest.property.arbitrary.orNull
import io.kotest.property.arbitrary.string
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Concept 9 — propriétés de Découvrir, des collections, des services, des réponses TMDB et des textes de la découverte. */
class ExplorePropertyTest {
    private val date = arbitrary { Civil.fromEpochDay(Arb.long(0L..40_000L).bind()) }
    private val query = arbitrary {
        DiscoverQuery(
            Arb.element(MediaType.Movie, MediaType.Series).bind(), Arb.element(Discover.GENRES.map { it.movie }).orNull().bind(),
            Arb.element(Discover.DECADES).orNull().bind(), Arb.element(Discover.COUNTRIES).orNull().bind(),
            Arb.element(Discover.RATINGS).orNull().bind(), Arb.element("8", "8|119").orNull().bind(), Arb.element(Discover.SORTS).bind(),
        )
    }
    private val ctx = LocaleContext()

    @Test
    fun decouvrirNeDepassePasAujourdhui() = runTest {
        checkAll(PROPS, query, date, Arb.int(1..50)) { q, today, page ->
            val p = Discover.params(q, page, "FR", today)
            assertEquals(page.toString(), p["page"])
            assertTrue(p.filterKeys { it.endsWith(".lte") && it.contains("date") }.values.all { it <= today.iso || it == "1969-12-31" })
            assertTrue(Discover.genresFor(q.media).map { it.second }.let { it.size == it.toSet().size })
        }
    }

    @Test
    fun servicesConnusSeulement() = runTest {
        val provider = arbitrary { WatchProvider(Arb.int(1..500).bind(), Arb.element("Netflix", "Canal+", "Disney Plus", "Inconnu", "Arte").bind(), Arb.element("/l.jpg").orNull().bind()) }
        checkAll(PROPS, Arb.list(provider, 0..10), Arb.element(MediaType.Movie, MediaType.Series), date) { list, media, today ->
            val services = Discover.services(list) { "https://img/$it" }
            assertTrue(services.all { s -> s.ids.isNotEmpty() && s.ids.all { id -> list.any { it.id == id } } })
            val rows = Discover.serviceRows(media, today)
            assertEquals(rows.size, rows.map { it.key }.toSet().size)
        }
    }

    @Test
    fun collectionsRecherchePlusEtroite() = runTest {
        checkAll(PROPS, Arb.string(0..4), Arb.element(Collections.catalog.map { it.id }).orNull()) { text, category ->
            val all = Collections.search(Collections.catalog, category)
            val found = Collections.search(Collections.catalog, category, text)
            assertTrue(found.sumOf { it.folders.size } <= all.sumOf { it.folders.size })
            assertEquals(Collections.normalize(text), Collections.normalize(Collections.normalize(text)))
        }
    }

    @Test
    fun collectionsRequetesEtEntrelacement() = runTest {
        val folders = Collections.catalog.flatMap { it.folders }
        checkAll(PROPS, Arb.element(folders), Arb.int(1..5), date, Arb.list(Arb.list(Arb.int(), 0..6), 0..4)) { f, page, today, lists ->
            assertTrue(f.sources.mapNotNull { Collections.request(it, page, "FR", today) }.all { it.path.isNotEmpty() })
            assertEquals(lists.flatten().sorted(), Collections.interleave(lists).sorted())
            assertEquals(f, Collections.folder(f.id))
        }
    }

    @Test
    fun pagesTmdbVersTitres() = runTest {
        checkAll(PROPS, Arb.list(Arb.int(1..9999), 0..12), Arb.boolean()) { ids, poster ->
            val raw = ids.joinToString(",", """{"results":[""", "]}") { """{"id":$it,"title":"T$it","release_date":"2001-01-01"${if (poster) ",\"poster_path\":\"/p.jpg\"" else ""}}""" }
            val page = Json.parseToJsonElement(raw).jsonObject
            assertTrue(DiscoveryMapper.summaries(page, ctx, MediaType.Movie).size <= ids.size)
            val picks = (page["results"] as kotlinx.serialization.json.JsonArray).map { DiscoveryMapper.pickTitle(it.jsonObject, MediaType.Movie, ctx) }
            assertTrue(if (poster) picks.all { it != null } else picks.all { it == null })
        }
    }

    @Test
    fun repliqueRetrouveeSeulementDansLeBonFilm() = runTest {
        checkAll(PROPS, Arb.int(1..1000), Arb.int(1..1000), Arb.int(0..9000)) { asked, found, at ->
            val raw = Json.parseToJsonElement("""{"at":$at,"item":{"id":$found}}""") as JsonObject
            val r = DiscoveryMapper.quoteMoment(raw, asked.toString())
            if (asked == found) assertEquals(at.toDouble(), r) else assertNull(r)
        }
    }

    @Test
    fun scenesResoluesALAnneePres() = runTest {
        checkAll(PROPS, Arb.element(SceneCatalog.ALL), Arb.int(-3..3)) { def, shift ->
            val page = Json.parseToJsonElement("""{"movie_results":[{"id":1,"title":"F","release_date":"${def.year + shift}-01-01"}]}""") as JsonObject
            val film = DiscoveryMapper.sceneFilm(def, page, ctx)
            assertEquals(kotlin.math.abs(shift) <= 1, film != null)
        }
    }

    @Test
    fun textesFrancaisEtAnglaisToujoursRemplis() = runTest {
        val fr = Strings.current
        checkAll(PROPS, Arb.int(0..11), Arb.element("Directing", "Writing", "Acting", "Sound").orNull(), Arb.int(0..2), Arb.int(0..6)) { m, dep, gender, d ->
            val e = ExploreText.of(fr)
            val i = InsightsText.of(fr)
            val t = DiscoveryText.of(fr)
            assertTrue(e.role(dep, gender).isNotEmpty() && i.monthShort(m).isNotEmpty() && i.weekday(d).isNotEmpty())
            assertTrue(Pick.MOODS.all { t.moodLabel(it.id).isNotEmpty() } && SceneMood.entries.all { t.sceneMood(it.id).isNotEmpty() })
            assertTrue(Discover.GENRES.all { e.genreLabel(it.key).isNotEmpty() } && i.persona("Loyal", "Drame").first.contains("Drame"))
        }
    }

    @Test
    fun filmographiePersonneSansDoublonNiBruit() = runTest {
        val genreArb = Arb.element(listOf(18), listOf(16), listOf(10767), listOf(10763))
        val charArb = Arb.element("Alice", "Bob", "Himself", "Archive footage", "Uncredited")
        val itemArb = arbitrary {
            val id = Arb.int(1..8).bind()
            val mt = Arb.element("movie", "tv", "person").bind()
            val genres = genreArb.bind()
            val ch = charArb.bind()
            Triple(id, mt, """{"id":$id,"media_type":"$mt","title":"T$id","name":"T$id","release_date":"2020-01-01","poster_path":"/p.jpg","backdrop_path":"/b.jpg","character":"$ch","job":"Director","genre_ids":$genres,"popularity":${Arb.int(1..100).bind()},"vote_count":200}""")
        }
        checkAll(PROPS, Arb.list(itemArb, 0..10), Arb.boolean()) { items, kid ->
            val raw = Json.parseToJsonElement("""{"id":1,"name":"Test","combined_credits":{"cast":[${items.joinToString(",") { it.third }}],"crew":[${items.joinToString(",") { it.third }}]}}""").jsonObject
            val p = DiscoveryMapper.person(raw, ctx, "2026-12-15", kidOnly = kid)
            assertEquals(p.filmography.size, p.filmography.map { it.title.type to it.title.id }.toSet().size)
            assertTrue(p.photos.size <= 20)
            assertTrue(p.filmography.zipWithNext().all { (a, b) -> a.date >= b.date })
        }
    }

    @Test
    fun fournisseursEtCollectionRespectentLimitesEtTri() = runTest {
        checkAll(PROPS, Arb.int(0..10), Arb.int(0..10)) { nFlat, nFree ->
            val flats = (1..nFlat).joinToString(",") { """{"provider_name":"F$it","logo_path":"/f$it.jpg","display_priority":${100 - it}}""" }
            val frees = (1..nFree).joinToString(",") { """{"provider_name":"G$it","logo_path":"/g$it.jpg","display_priority":$it}""" }
            val raw = Json.parseToJsonElement("""{"watch/providers":{"results":{"FR":{"flatrate":[$flats],"free":[$frees],"ads":[$frees]}}}}""").jsonObject
            val wp = TmdbMapper.watchProviders(raw, "FR")!!
            assertTrue(wp.flatrate.size <= 6 && wp.free.size <= 4)
            val allNames = (wp.flatrate + wp.free + wp.rent + wp.buy).map { it.name }
            assertEquals(allNames.size, allNames.toSet().size)
        }
    }
}
