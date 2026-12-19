package app.laststream.core

import app.laststream.core.api.LiveSocket
import app.laststream.core.api.SocketConnector
import io.ktor.http.HttpMethod
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.receiveAsFlow

/** Réponses de l'API sociale et des salons (formes de packages/protocol/src/social.ts et party.ts). */
object SocialFixtures {
    const val ROOM_ID = "abcdefghijklmnop"
    private const val H = """{"name":"Camille","tag":"7KQ2","full":"Camille#7KQ2"}"""
    const val FRIEND = """{"pid":"f1","handle":$H,"avatarColor":"#7C5CFF","status":"online","household":false,"favorite":false,"muted":false,
        "watching":{"type":"movie","tmdbId":603,"title":"Matrix","poster":"/p.jpg","paused":false,"pos":10}}"""
    private const val HOUSEHOLD = """"household":[{"pid":"p2","handle":{"name":"Léo","tag":"K3ZA","full":"Léo#K3ZA"},"avatarColor":"#FFB020","status":"offline","household":true,"favorite":false,"muted":false}]"""
    private const val INCOMING = """[{"pid":"r1","handle":{"name":"Maëlle","tag":"5TQV","full":"Maëlle#5TQV"},"avatarColor":"#FF5A36","createdAt":1}]"""
    const val FRIENDS = """{"friends":[$FRIEND],$HOUSEHOLD,"incoming":$INCOMING,"outgoing":[]}"""
    const val FRIENDS_ACCEPTED = """{"friends":[$FRIEND],$HOUSEHOLD,"incoming":[],"outgoing":[]}"""
    const val ME = """{"pid":"p1","handle":{"name":"Alice","tag":"AB2C","full":"Alice#AB2C"},"status":"online","avatarColor":"#7C5CFF"}"""
    const val PROFILE = """{"pid":"f1","handle":$H,"avatarColor":"#7C5CFF","bio":"Cinéphile","banner":{"tmdbId":603,"type":"movie","backdrop":"/b.jpg","title":"Matrix"},
        "favorites":[{"tmdbId":603,"type":"movie","title":"Matrix","poster":"/p.jpg"}],"stats":{"hoursWatched":12.5,"notes":3,"friends":4},"friendSince":1,"commonTitles":2,"mutualFriends":1}"""
    const val MESSAGE = """{"id":"m1","conv":"dm:f1","from":"f1","kind":"text","body":"Salut","reactions":[],"createdAt":5}"""
    const val CONVERSATIONS = """{"conversations":[{"conv":"dm:f1","last":$MESSAGE,"unread":1,"pid":"f1","handle":$H,"avatarColor":"#7C5CFF"},
        {"conv":"g:g1","unread":0,"group":{"id":"g1","name":"Ciné du jeudi","ownerPid":"p1","members":[$FRIEND]}}]}"""
    const val NOTES = """{"notes":[{"id":"n1","author":{"pid":"f1","handle":$H,"avatarColor":"#7C5CFF"},"pos":12,"kind":"emoji","body":"😂","createdAt":1,"media":{"type":"movie","tmdbId":603}}]}"""
    const val HISTORY = """{"items":[{"type":"movie","tmdbId":603,"title":"Matrix","pos":10,"duration":20,"watched":true,"updatedAt":3}]}"""
    const val ACTIVITY = """{"items":[{"id":"a1","pid":"f1","handle":$H,"avatarColor":"#7C5CFF","kind":"rated","media":{"type":"movie","tmdbId":603,"title":"Matrix"},"rating":4.5,"at":9},
        {"id":"a2","pid":"f1","handle":$H,"avatarColor":"#7C5CFF","kind":"inconnu","media":{"type":"movie","tmdbId":1,"title":"X"},"at":8}]}"""
    const val HOME_RECOS = """{"items":[{"friend":{"pid":"f1","handle":$H,"avatarColor":"#7C5CFF"},"media":{"type":"movie","tmdbId":27205,"title":"Inception"},"word":"Culte","createdAt":3},{"friend":{"pid":"f1","handle":$H},"media":{"type":"movie","tmdbId":1},"word":"  ","createdAt":2}],"next":2}"""
    const val HOME_WATCHING = """{"items":[{"friend":{"pid":"f1","handle":$H,"avatarColor":"#7C5CFF"},"media":{"type":"series","tmdbId":1399,"title":"GoT","season":1,"episode":2},"pos":10,"duration":20,"finished":false,"live":true,"updatedAt":1}]}"""
    val EVENING = """{"id":"e1","title":"Ciné","startsAt":${Fixtures.NOW + 3_600_000},"tz":"Europe/Paris","host":{"pid":"p1","handle":{"name":"Alice","tag":"AB2C","full":"Alice#AB2C"},"avatarColor":"#7C5CFF"},
        "isHost":true,"guests":[{"profile":{"pid":"f1","handle":$H,"avatarColor":"#7C5CFF"},"response":"yes"}],"status":"scheduled","overridden":false}"""
    const val ROOM = """{"id":"$ROOM_ID","visibility":"private","title":"Matrix","poster":"/p.jpg","language":null,"media":{"type":"movie","tmdbId":603,"imdbId":"tt0133093","season":null,"episode":null},"fingerprint":null,"host":"Alice","participants":1,"maxParticipants":20,"createdAt":1}"""
    const val PARTIES = """{"rooms":[{"id":"$ROOM_ID","title":"Matrix","poster":"/p.jpg","language":"fr","mediaType":"movie","host":"Camille","participants":2,"maxParticipants":8,"createdAt":"2026-12-15T09:00:00.000Z"}],"nextCursor":null}"""
    const val WELCOME = """{"t":"welcome","you":{"username":"Alice","host":true,"muted":false,"peerId":"x"},"room":$ROOM,"state":{"playing":false,"pos":0,"at":1,"rev":1},"serverTime":1,
        "participants":[{"username":"Alice","avatarColor":"#7C5CFF","host":true,"muted":false,"joinedAt":1,"peerId":"x","ready":false,"quality":null,"status":"searching"}],
        "chat":[{"id":"c1","from":"Camille","text":"Salut","at":1}],"settings":{"control":"all","waitLate":"always","reactions":"float"},"countdownAt":null,"vote":null}"""

    /** Routes sociales et salons du profil p1 sur [s] (le compte vient de `Fixtures.account`). */
    fun install(s: FakeServer) {
        s.json(HttpMethod.Get, "/user/social/me", ME)
        var accepted = false
        s.on(HttpMethod.Get, "/user/social/friends") { Reply(200, if (accepted) FRIENDS_ACCEPTED else FRIENDS) }
        s.json(HttpMethod.Post, "/user/social/requests", """{"request":{"pid":"r9","handle":{"name":"Hugo","tag":"M4XP","full":"Hugo#M4XP"},"avatarColor":"#19C3A6","createdAt":2}}""", 201)
        s.on(HttpMethod.Post, "/user/social/requests/r1/accept") { accepted = true; Reply(200, """{"friend":$FRIEND}""") }
        s.on(HttpMethod.Delete, "/user/social/requests/.*") { Reply(204) }
        s.on(HttpMethod.Delete, "/user/social/friends/.*") { Reply(204) }
        s.json(HttpMethod.Put, "/user/social/friends/f1/relation", FRIEND)
        s.on(HttpMethod.Post, "/user/social/friends/f1/join-request") { Reply(204) }
        s.json(HttpMethod.Put, "/user/social/status", """{"status":"dnd"}""")
        s.json(HttpMethod.Put, "/user/social/profile", PROFILE.replace("\"f1\"", "\"p1\""))
        s.json(HttpMethod.Get, "/user/social/friends/f1/profile", PROFILE)
        s.json(HttpMethod.Get, "/user/social/profile", PROFILE.replace("\"f1\"", "\"p1\""))
        s.json(HttpMethod.Get, "/user/social/friends/f1/notes", NOTES)
        s.json(HttpMethod.Get, "/user/social/notes", NOTES)
        s.json(HttpMethod.Get, "/user/social/notes/heatmap", """{"buckets":[0,2,0,0,1,0,0,0,0,3]}""")
        s.on(HttpMethod.Post, "/user/social/notes") { Reply(201, """{"note":{"id":"n9","author":{"pid":"p1","handle":$H,"avatarColor":"#FF6B5B"},"pos":30,"kind":"emoji","body":"🔥","createdAt":2}}""") }
        // La dernière route déclarée prime (FakeServer.on).
        s.on(HttpMethod.Delete, "/user/social/notes/.*") { Reply(404, """{"error":"note_not_found"}""") }
        s.on(HttpMethod.Delete, "/user/social/notes/n9") { Reply(204) }
        s.json(HttpMethod.Get, "/user/social/friends/f1/history", HISTORY)
        s.json(HttpMethod.Get, "/user/social/activity", ACTIVITY)
        s.json(HttpMethod.Get, "/user/social/home/watching", HOME_WATCHING)
        s.json(HttpMethod.Get, "/user/social/home/recommendations", HOME_RECOS)
        s.json(HttpMethod.Get, "/user/social/conversations", CONVERSATIONS)
        s.json(HttpMethod.Get, "/user/social/conv/dm:f1/messages", """{"messages":[$MESSAGE]}""")
        s.on(HttpMethod.Post, "/user/social/conv/dm:f1/messages") { Reply(201, """{"message":${MESSAGE.replace("\"from\":\"f1\"", "\"from\":\"p1\"").replace("Salut", "Coucou")}}""") }
        s.on(HttpMethod.Put, "/user/social/conv/.*/read") { Reply(204) }
        s.json(HttpMethod.Get, "/user/social/evenings", """{"items":[$EVENING],"nextCursor":null}""")
        s.json(HttpMethod.Post, "/user/social/evenings", EVENING, 201)
        s.on(HttpMethod.Put, "/user/social/evenings/e1/response") { Reply(204) }
        s.on(HttpMethod.Delete, "/user/social/evenings/e1") { Reply(204) }
        s.json(HttpMethod.Post, "/user/social/evenings/e1/open", EVENING.replace("\"overridden\":false", "\"overridden\":false,\"party\":{\"partyId\":\"$ROOM_ID\",\"title\":\"Ciné\"}"))
        s.json(HttpMethod.Get, "/party", PARTIES)
        s.json(HttpMethod.Post, "/party", """{"room":$ROOM}""", 201)
        s.json(HttpMethod.Get, "/party/$ROOM_ID", """{"room":$ROOM}""")
        s.json(HttpMethod.Post, "/party/$ROOM_ID/join", """{"ticket":"tk","expiresAt":"x","wsPath":"/party/$ROOM_ID/ws?ticket=tk","room":$ROOM}""")
        s.json(HttpMethod.Post, "/party/$ROOM_ID/invite-link", """{"token":"jeton","expiresAt":"x"}""", 201)
        s.json(HttpMethod.Post, "/party/$ROOM_ID/invite", """{"message":{}}""", 201)
        s.on(HttpMethod.Delete, "/party/$ROOM_ID") { Reply(204) }
    }
}

/** Fausse WebSocket : les trames du serveur se poussent avec [push], celles du client se lisent dans [sent]. */
class FakeSocket : LiveSocket {
    private val frames = Channel<String>(Channel.UNLIMITED)
    val sent = mutableListOf<String>()
    override var closeCode: Int? = null
    override val incoming: Flow<String> = frames.receiveAsFlow()

    fun push(text: String) {
        frames.trySend(text)
    }

    /** Fermeture côté serveur avec [code]. */
    fun serverClose(code: Int) {
        closeCode = code
        frames.close()
    }

    override suspend fun send(text: String) {
        sent += text
    }

    override suspend fun close(code: Int) {
        if (closeCode == null) closeCode = code
        frames.close()
    }
}

/** Connecteur qui rend les [FakeSocket] dans l'ordre (une par connexion) et note les adresses ouvertes. */
class FakeConnector(private val sockets: MutableList<FakeSocket> = mutableListOf()) : SocketConnector {
    val urls = mutableListOf<String>()
    val opened = mutableListOf<FakeSocket>()

    override suspend fun open(url: String): LiveSocket {
        urls += url
        val s = sockets.removeFirstOrNull() ?: FakeSocket()
        opened += s
        return s
    }
}
