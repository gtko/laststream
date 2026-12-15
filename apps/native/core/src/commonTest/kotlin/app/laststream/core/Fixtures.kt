package app.laststream.core

import app.laststream.core.api.parseIsoMillis
import io.ktor.http.HttpMethod

/** Réponses JSON reprises des formes du serveur (services/core/src/user/routes.ts, lt/…, engine/format.ts). */
object Fixtures {
    const val BASE = "https://app.test"
    const val CONFIG = "eyJjZmciOjF9"
    val NOW: Long = parseIsoMillis("2026-12-15T10:00:00.000Z")!!

    const val LOGIN = """{"token":"tok-1","expiresAt":"2027-01-14T10:00:00.000Z"}"""
    const val ME = """{"account":{"id":"acc-1","username":"alice","isOwner":false,"createdAt":"2025-01-01T00:00:00.000Z","role":"member"},"lockedProfileId":null,"subscription":{"enabled":false,"required":false},"community":false}"""
    const val PROFILES = """{"profiles":[
      {"id":"p1","name":"Alice","avatarColor":"#7C5CFF","avatar":"col:pixar:woody","isKid":false,"kidMaxAge":null,"hasPin":false,"allowedCatalogs":[],"createdAt":"2025-01-01T00:00:00.000Z","isAdminProfile":false,"isMainProfile":true},
      {"id":"p2","name":"Léo","avatarColor":"#FFB020","avatar":"dicebear:bottts:leo","isKid":true,"kidMaxAge":10,"hasPin":true,"allowedCatalogs":[],"createdAt":"2025-01-02T00:00:00.000Z","isAdminProfile":false,"isMainProfile":false}
    ]}"""
    const val SETTINGS = """{"settings":{"region":"BE","theme":{"id":"nuit","accent":"#ff5500"},"autoplay":true}}"""
    const val ACCOUNT_CONFIG = """{"config":"$CONFIG"}"""
    const val LIBRARY = """{"items":[
      {"type":"movie","tmdbId":603,"imdbId":"tt0133093","title":"Matrix","poster":"https://image.tmdb.org/t/p/w342/matrix.jpg","addedAt":"2026-12-01T10:00:00.000Z","visibility":"private"},
      {"type":"series","tmdbId":null,"imdbId":"tt999","title":"Sans TMDB","poster":null,"addedAt":"2026-12-01T10:00:00.000Z"}
    ]}"""
    const val CONTINUE = """{"items":[
      {"type":"series","tmdbId":1399,"imdbId":"tt0944947","season":2,"episode":3,"positionSec":600,"durationSec":3000,"updatedAt":"2026-12-14T20:00:00.000Z","suggested":false}
    ]}"""
    const val TV_1399 = """{"id":1399,"name":"Le Trône de fer","original_name":"Game of Thrones","original_language":"en","poster_path":"/got.jpg","backdrop_path":"/gotb.jpg","first_air_date":"2011-04-17","overview":"Neuf familles nobles…","vote_average":8.4}"""

    /** Fiche film TMDB avec `append_to_response` (extrait réaliste). */
    const val MOVIE_DETAIL = """{"id":603,"title":"Matrix","original_title":"The Matrix","original_language":"en","release_date":"1999-03-31",
      "poster_path":"/p.jpg","backdrop_path":"/b.jpg","overview":"Programmeur le jour…","tagline":"Bienvenue dans le monde réel.",
      "runtime":136,"vote_average":8.2,"status":"Released","imdb_id":"tt0133093","genres":[{"id":28,"name":"Action"},{"id":878,"name":"Science-Fiction"}],
      "credits":{"cast":[{"id":6384,"name":"Keanu Reeves","character":"Neo","profile_path":"/k.jpg"}],"crew":[{"id":9339,"name":"Lana Wachowski","job":"Director"},{"id":9340,"name":"Lilly Wachowski","job":"Director"},{"id":1,"name":"X","job":"Writer"}]},
      "videos":{"results":[
        {"key":"en-trailer","site":"YouTube","type":"Trailer","iso_639_1":"en","official":true,"published_at":"2020-01-01"},
        {"key":"fr-teaser","site":"YouTube","type":"Teaser","iso_639_1":"fr","official":true,"published_at":"2019-01-01"},
        {"key":"fr-trailer","site":"YouTube","type":"Trailer","iso_639_1":"fr","official":false,"published_at":"2018-01-01"},
        {"key":"vimeo","site":"Vimeo","type":"Trailer","iso_639_1":"fr"}]},
      "images":{"logos":[{"file_path":"/logo-en.png","iso_639_1":"en","vote_average":5.0},{"file_path":"/logo-fr.svg","iso_639_1":"fr","vote_average":9.0},{"file_path":"/logo-fr.png","iso_639_1":"fr","vote_average":4.0}]},
      "translations":{"translations":[{"iso_3166_1":"CA","iso_639_1":"fr","data":{"title":"La Matrice"}},{"iso_3166_1":"FR","iso_639_1":"fr","data":{"title":"Matrix"}}]},
      "external_ids":{"imdb_id":"tt0133093"},
      "release_dates":{"results":[{"iso_3166_1":"FR","release_dates":[{"certification":"","type":3},{"certification":"12","type":3}]}]},
      "recommendations":{"results":[
        {"id":604,"title":"Matrix Reloaded","poster_path":"/r.jpg","release_date":"2003-05-15","media_type":"movie"},
        {"id":9999,"title":"Futur","poster_path":"/f.jpg","release_date":"2099-01-01","media_type":"movie"},
        {"id":605,"title":"Sans affiche","poster_path":null,"release_date":"2003-11-05","media_type":"movie"}]},
      "similar":{"results":[]}}"""

    /** Réponse de /lt/series/:id/episodes (lt/episodes.ts). */
    const val EPISODES_1399 = """{"source":"tvdb","seasons":[
        {"number":0,"name":"Épisodes spéciaux","episodeCount":2,"airDate":null,"poster":null},
        {"number":1,"name":"Saison 1","episodeCount":2,"airDate":"2011-04-17","poster":"https://image.tmdb.org/t/p/w500/s1.jpg"},
        {"number":2,"name":"Saison 2","episodeCount":3,"airDate":"2012-04-01","poster":null}],
      "episodes":[
        {"season":1,"episode":1,"absolute":1,"name":"L'hiver vient","overview":"…","airDate":"2011-04-17","runtime":62,"still":"https://image.tmdb.org/t/p/w500/e1.jpg","tmdbSeason":1,"tmdbEpisode":1,"streamId":"tt0944947:1:1"},
        {"season":1,"episode":2,"absolute":2,"name":"La route royale","overview":null,"airDate":"2011-04-24","runtime":56,"still":null,"tmdbSeason":1,"tmdbEpisode":2,"streamId":"tt0944947:1:2"},
        {"season":2,"episode":3,"absolute":5,"name":"Ce que l'on dit est mort","overview":null,"airDate":"2012-04-15","runtime":53,"still":null,"tmdbSeason":2,"tmdbEpisode":3,"streamId":"tt0944947:2:3"}]}"""

    /** Réponse de /{config}/stream/... (engine/format.ts) : un lien /play, un lien direct avec en-têtes, un torrent « client ». */
    const val STREAMS = """{"streams":[
      {"name":"Laststream 1080p","description":"Matrix 1999 MULTi 1080p WEB-DL\n💾 4.2 Go","url":"https://app.test/play/abc","behaviorHints":{"filename":"Matrix.1999.MULTi.1080p.WEB-DL.mkv","videoSize":4500000000,"bingeGroup":"lastaddon|1080p|multi|WEB-DL","notWebReady":false},
        "laststream":{"resolution":"1080p","height":1080,"source":"WEB-DL","codec":"AVC","hdr":[],"languages":["multi"],"sizeBytes":4500000000,"cached":true,"score":540,"estBitrateKbps":4400,"origins":[{"kind":"addon","name":"Torrentio"}]}},
      {"name":"Laststream 2160p","description":"Matrix 2160p","url":"https://cdn.example/m.mkv","behaviorHints":{"proxyHeaders":{"request":{"Referer":"https://example.org/","User-Agent":"Mozilla/5.0"}},"notWebReady":true},
        "laststream":{"resolution":"2160p","height":2160,"source":"BluRay","codec":"HEVC","hdr":["HDR10"],"languages":["en"],"cached":true,"score":610,"estBitrateKbps":null}},
      {"name":"Laststream 720p","description":"client","infoHash":"0123456789abcdef0123456789abcdef01234567","behaviorHints":{"lastDebrid":"client"},
        "laststream":{"resolution":"720p","height":720,"source":"WEBRip","codec":"AVC","hdr":[],"languages":["fr"],"cached":false,"score":300,"estBitrateKbps":null}}
    ],"pending":[],"deviceFetch":[{"addonId":"MonAddon","url":"https://addon.example/cfg/stream/movie/tt0133093.json"},{"addonId":"bad","url":"ftp://nope"}]}"""

    /** Réponse brute d'une extension Stremio interrogée par l'appareil. */
    const val ADDON_STREAMS = """{"streams":[
      {"name":"MonAddon\n720p","title":"Matrix 1999 FRENCH 720p 1.4 GB","url":"https://addon.example/dl/1.mp4"},
      {"name":"MonAddon","title":"torrent","infoHash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}]}"""

    /** Routes d'un compte simple : connexion, profils, réglages, config, bibliothèque, reprise vide. */
    fun account(server: FakeServer) {
        server.json(HttpMethod.Post, "/user/login", LOGIN)
        server.json(HttpMethod.Get, "/user/me", ME)
        server.json(HttpMethod.Get, "/user/profiles", PROFILES)
        server.json(HttpMethod.Get, "/user/profiles/[^/]+/settings", SETTINGS)
        server.json(HttpMethod.Get, "/user/account/config", ACCOUNT_CONFIG)
        server.json(HttpMethod.Get, "/user/profiles/[^/]+/library", LIBRARY)
        server.json(HttpMethod.Get, "/user/profiles/[^/]+/continue", """{"items":[]}""")
        server.json(HttpMethod.Post, "/user/logout", "")
    }
}
