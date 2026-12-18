package app.laststream.core.contract

import app.laststream.core.FakeServer
import app.laststream.core.Fixtures
import app.laststream.core.Reply
import app.laststream.core.demo.DemoGraph
import app.laststream.core.model.SceneCatalog
import app.laststream.core.testGraph
import io.ktor.http.HttpMethod
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

// Implémentations des contrats de la découverte : démo et réelle (API sur faux serveur, séance « à plusieurs » tenue en
// mémoire par le faux serveur).

private const val CFG = "/${Fixtures.CONFIG}"
private const val TMDB = "$CFG/lt/tmdb"

/** Page TMDB de [n] titres (affiche, genres, sortie le 16 décembre 2026, dans la semaine de Fixtures.NOW). */
fun tmdbPage(n: Int = 10, tv: Boolean = false, from: Int = 100): String = (0 until n).joinToString(",", """{"page":1,"total_pages":3,"results":[""", "]}") { i ->
    val name = if (tv) "\"name\":\"Série $i\",\"original_name\":\"Show $i\",\"first_air_date\":\"2026-12-16\"" else "\"title\":\"Film $i\",\"original_title\":\"Movie $i\",\"release_date\":\"2026-12-16\""
    """{"id":${from + i},$name,"original_language":"en","poster_path":"/p$i.jpg","backdrop_path":"/b$i.jpg","genre_ids":[${if (i % 2 == 0) 16 else 28},35],"vote_average":7.${i % 10},"vote_count":500,"popularity":${100 - i}}"""
}

/** Séance unique du faux serveur. */
private class PickServer {
    var session: JsonObject? = null
    val mine = LinkedHashMap<String, Int>()

    fun reply(): Reply = Reply(200, """{"session":${render() ?: "null"}}""")

    private fun render(): String? {
        val s = session ?: return null
        val deck = s["deck"] ?: JsonArray(emptyList())
        val mineJson = mine.entries.joinToString(",", "{", "}") { "\"${it.key}\":${it.value}" }
        return """{"id":"sess-1","createdBy":"p1","deck":$deck,"members":[{"id":"p1","name":"Alice"}],"joined":true,"mine":$mineJson}"""
    }

    fun install(s: FakeServer) {
        s.on(HttpMethod.Get, "/user/profiles/p1/pick") { reply() }
        s.on(HttpMethod.Post, "/user/profiles/p1/pick") { r -> session = Json.parseToJsonElement(r.body ?: "{}").jsonObject; mine.clear(); reply() }
        s.on(HttpMethod.Post, "/user/profiles/p1/pick/sess-1/join") { reply() }
        s.on(HttpMethod.Post, "/user/profiles/p1/pick/sess-1/votes") { r ->
            (Json.parseToJsonElement(r.body ?: "{}").jsonObject["votes"] as? JsonArray).orEmpty().forEach { v ->
                mine[v.jsonObject.getValue("k").jsonPrimitive.content] = v.jsonObject.getValue("v").jsonPrimitive.content.toInt()
            }
            reply()
        }
        s.on(HttpMethod.Delete, "/user/profiles/p1/pick/sess-1") { session = null; Reply(204) }
    }
}

/** Faux serveur de la découverte : TMDB (discover, find, personne, fiches), profil (historique, année, notes, suivis), IA. */
fun discoveryServer(): FakeServer = FakeServer().also { s ->
    Fixtures.account(s)
    val scene = SceneCatalog.ALL.first()
    s.json(HttpMethod.Get, "$TMDB/discover/movie", tmdbPage())
    s.json(HttpMethod.Get, "$TMDB/discover/tv", tmdbPage(tv = true, from = 300))
    s.json(HttpMethod.Get, "$TMDB/movie/[0-9]+", Fixtures.MOVIE_DETAIL)
    s.json(HttpMethod.Get, "$TMDB/find/${scene.imdb}", """{"movie_results":[{"id":603,"title":"Scène","release_date":"${scene.year}-05-01","poster_path":"/s.jpg"}]}""")
    s.json(HttpMethod.Post, "$CFG/lt/quote", """{"at":321.5,"item":{"id":603,"type":"movie"}}""")
    s.json(HttpMethod.Get, "$TMDB/watch/providers/(movie|tv)", """{"results":[{"provider_id":8,"provider_name":"Netflix","logo_path":"/n.jpg","display_priority":1}]}""")
    s.json(HttpMethod.Get, "$TMDB/person/12345", """{"id":12345,"name":"Agnès Varda","gender":1,"known_for_department":"Directing","birthday":"1928-05-30",
        "external_ids":{"imdb_id":"nm0889513"},
        "images":{"profiles":[{"file_path":"/v1.jpg"}]},
        "combined_credits":{"cast":[],"crew":[{"id":7,"media_type":"movie","title":"Cléo de 5 à 7","job":"Director","release_date":"1962-04-11","poster_path":"/c.jpg","backdrop_path":"/cb.jpg","vote_count":900,"popularity":20}]}}""")
    s.json(HttpMethod.Post, "$CFG/lt/person-why", """{"text":"Cinéaste majeure de la Nouvelle Vague."}""")
    s.json(HttpMethod.Get, "/user/profiles/p1/watched", """{"items":[{"type":"movie","tmdbId":603,"watched":2,"lastWatchedAt":"2026-12-10T21:00:00.000Z"}]}""")
    s.json(HttpMethod.Get, "/user/profiles/p1/year/2026", """{"items":[{"type":"movie","tmdbId":603,"watchedSec":7800,"finished":true,"at":"2026-12-10T21:00:00.000Z"}]}""")
    s.json(HttpMethod.Get, "/user/profiles/p1/ratings", """{"items":[{"type":"movie","tmdbId":603,"rating":4.5}]}""")
    s.json(HttpMethod.Get, "/user/profiles/p1/follows", """{"items":[{"type":"movie","tmdbId":603}]}""")
    s.json(HttpMethod.Get, "$CFG/lt/editorial", """{"collections":[{"id":"ed1","title":"Pépites","type":"movie","pitch":"Des films à part.","params":{"with_genres":"16"}}]}""")
    PickServer().install(s)
}

private suspend fun realDiscovery() = testGraph(discoveryServer()).also {
    it.auth.signIn("alice", "secret")
    it.auth.selectProfile("p1")
}

class DemoTonightContractTest : TonightRepositoryContract() {
    override suspend fun ready() = DemoGraph().tonight
}

class RealTonightContractTest : TonightRepositoryContract() {
    override suspend fun ready() = realDiscovery().tonight
}

class DemoDiscoveryContractTest : DiscoveryRepositoryContract() {
    override suspend fun ready() = DemoGraph().discovery
}

class RealDiscoveryContractTest : DiscoveryRepositoryContract() {
    override suspend fun ready() = realDiscovery().discovery
}
