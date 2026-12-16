package app.laststream.core

import io.ktor.http.HttpMethod
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put

/**
 * Routes du compte avec état, par-dessus [Fixtures.account] : profils (création, modification, suppression), réglages
 * fusionnés clé par clé (comme `writeSettings` du serveur), catalogue d'avatars, synchro Trakt / Simkl et invitations au
 * foyer. Mêmes formes que services/core/src/user/routes.ts.
 */
class AccountFake(private val server: FakeServer) {
    val profiles = mutableListOf(
        profile("p1", "Alice", "#7C5CFF", main = true),
        profile("p2", "Léo", "#FFB020", kid = true, pin = true),
    )
    val settings = mutableMapOf<String, MutableMap<String, JsonElement>>()
    val invites = mutableListOf<JsonObject>()
    var linked = false
    private var next = 3

    init {
        Fixtures.account(server)
        server.on(HttpMethod.Get, "/user/profiles") { Reply(200, list()) }
        server.on(HttpMethod.Post, "/user/profiles") { r ->
            val b = body(r)
            val p = profile("p${next++}", b.s("name") ?: "?", b.s("avatarColor") ?: "#3b82f6", kid = b.b("isKid") == true, pin = b["pin"] is JsonPrimitive)
            profiles += p
            Reply(201, p.toString())
        }
        server.on(HttpMethod.Patch, "/user/profiles/[^/]+") { r -> patch(r) }
        server.on(HttpMethod.Delete, "/user/profiles/[^/]+") { r ->
            profiles.removeAll { it.s("id") == r.path.substringAfterLast('/') }
            Reply(204)
        }
        server.on(HttpMethod.Get, "/user/profiles/[^/]+/settings") { r -> Reply(200, settingsOf(r)) }
        server.on(HttpMethod.Put, "/user/profiles/[^/]+/settings") { r ->
            settings.getOrPut(pid(r)) { mutableMapOf() }.putAll(body(r))
            Reply(200, settingsOf(r))
        }
        server.json(HttpMethod.Get, "/user/signup-info", """{"serverEmpty":false,"inviteOnly":true,"maintenance":false}""")
        server.json(HttpMethod.Post, "/user/register", """{"account":{"id":"acc-2","username":"zoe"}}""", 201)
        server.on(HttpMethod.Delete, "/user/account") { Reply(204) }
        server.json(HttpMethod.Get, "/avatars/catalog.json", CATALOG)
        server.json(HttpMethod.Get, "/avatars/c/amiibo-mario.json", """{"id":"amiibo-mario","characters":[{"id":"mario","name":"Mario"},{"id":"Bad id","name":"X"}]}""")
        sync()
        household()
        referrals()
    }

    /** Billets de parrainage (`/user/invites`) : l'état change avec « envoyé », le mot et la régénération. */
    val tickets = mutableListOf("free", "used")
    var ticketMessage: String? = null

    private fun ticket(i: Int): String {
        val msg = ticketMessage?.let { "\"$it\"" } ?: "null"
        val invitee = if (tickets[i] == "used") "\"Camille\"" else "null"
        return """{"id":"t$i","code":"LS-CODE-$i","state":"${tickets[i]}","createdAt":"x","sentAt":null,"usedAt":null,"revokedAt":null,"message":$msg,"picks":[],"expiresAt":null,"number":${1000 + i},"invitee":$invitee}"""
    }

    private fun referrals() {
        server.on(HttpMethod.Get, "/user/invites") { Reply(200, """{"quota":2,"invites":[${tickets.indices.joinToString(",") { ticket(it) }}]}""") }
        server.on(HttpMethod.Put, "/user/invites/t[0-9]+/sent") { r ->
            val i = r.path.split('/')[3].drop(1).toInt()
            if (tickets[i] == "used") return@on Reply(409, """{"error":"invite_used"}""")
            tickets[i] = if (body(r).b("sent") == true) "sent" else "free"
            Reply(204)
        }
        server.on(HttpMethod.Put, "/user/invites/t[0-9]+") { r ->
            ticketMessage = body(r).s("message")
            Reply(200, """{"invite":${ticket(r.path.substringAfterLast('/').drop(1).toInt())}}""")
        }
        server.on(HttpMethod.Delete, "/user/invites/t[0-9]+") { r ->
            val i = r.path.substringAfterLast('/').drop(1).toInt()
            tickets[i] = "free"
            Reply(200, """{"invite":${ticket(i)}}""")
        }
    }

    private fun sync() {
        server.on(HttpMethod.Get, "/user/profiles/[^/]+/sync") {
            val link = if (linked) """{"service":"trakt","connected":true,"username":"alice","options":{"history":true,"watchlist":true,"scrobble":true,"playback":true},"lastSyncAt":null,"lastError":null,"connectedAt":"x"}""" else "null"
            Reply(200, """{"services":{"trakt":{"available":true,"configured":true,"link":$link},"simkl":{"available":false,"configured":false,"link":null}}}""")
        }
        server.json(HttpMethod.Post, "/user/profiles/[^/]+/sync/trakt/device", """{"userCode":"AB12CD34","verificationUrl":"https://trakt.tv/activate","expiresAt":"2026-12-15T10:10:00.000Z","interval":1,"pending":"pend"}""")
        server.on(HttpMethod.Post, "/user/profiles/[^/]+/sync/trakt/device/poll") { linked = true; Reply(200, """{"status":"connected","link":null}""") }
        server.on(HttpMethod.Delete, "/user/profiles/[^/]+/sync/trakt") { linked = false; Reply(204) }
        server.json(HttpMethod.Post, "/user/profiles/[^/]+/sync/trakt/run", """{"unchanged":true,"counts":{},"link":null}""")
    }

    private fun household() {
        server.on(HttpMethod.Get, "/user/household-invites") { Reply(200, """{"invites":[${invites.joinToString(",")}]}""") }
        server.on(HttpMethod.Post, "/user/profiles/[^/]+/household-invite") { r ->
            val id = "inv${invites.size + 1}"
            invites += buildJsonObject {
                put("id", id); put("profileId", r.path.split('/')[3]); put("profileName", "Léo")
                put("createdAt", "x"); put("expiresAt", "2026-12-18T10:00:00.000Z"); put("state", "pending")
            }
            Reply(201, """{"id":"$id","token":"tok_$id","expiresAt":"2026-12-18T10:00:00.000Z"}""")
        }
        server.on(HttpMethod.Delete, "/user/household-invites/[^/]+") { Reply(204) }
    }

    private fun patch(r: Recorded): Reply {
        val id = r.path.substringAfterLast('/')
        val i = profiles.indexOfFirst { it.s("id") == id }
        if (i < 0) return Reply(404, """{"error":"profile_not_found"}""")
        val merged = JsonObject(profiles[i] + body(r).filterKeys { it != "pin" } + pinOf(body(r), profiles[i]))
        profiles[i] = merged
        return Reply(200, merged.toString())
    }

    private fun pinOf(b: JsonObject, p: JsonObject): Map<String, JsonElement> = when {
        "pin" !in b -> emptyMap()
        b["pin"] is JsonNull -> mapOf("hasPin" to JsonPrimitive(false))
        else -> mapOf("hasPin" to JsonPrimitive(true))
    }.ifEmpty { mapOf("hasPin" to (p["hasPin"] ?: JsonPrimitive(false))) }

    private fun pid(r: Recorded) = r.path.split('/')[3]
    private fun settingsOf(r: Recorded) = """{"settings":${JsonObject(settings[pid(r)].orEmpty())}}"""
    private fun list() = """{"profiles":[${profiles.joinToString(",")}]}"""
    private fun body(r: Recorded): JsonObject = r.body?.let { Json.parseToJsonElement(it).jsonObject } ?: JsonObject(emptyMap())
    private fun JsonObject.s(k: String) = (this[k] as? JsonPrimitive)?.takeIf { it.isString }?.content
    private fun JsonObject.b(k: String) = (this[k] as? JsonPrimitive)?.booleanOrNull

    companion object {
        fun profile(id: String, name: String, color: String, main: Boolean = false, kid: Boolean = false, pin: Boolean = false): JsonObject = buildJsonObject {
            put("id", id); put("name", name); put("avatarColor", color); put("avatar", JsonNull); put("isKid", kid)
            put("kidMaxAge", if (kid) JsonPrimitive(10) else JsonNull); put("hasPin", pin); put("allowedCatalogs", kotlinx.serialization.json.JsonArray(emptyList()))
            put("isMainProfile", main); put("createdAt", "2025-01-01T00:00:00.000Z")
        }

        const val CATALOG = """{"version":"1","families":[{"id":"jeux","label":"Jeux vidéo"},{"id":"","label":"sans id"}],
          "collections":[{"id":"amiibo-mario","family":"jeux","name":"Mario","kid":true,"total":40,"previews":["mario","luigi"]},{"id":"Bad","name":"X"},{"id":"no-name"}],
          "featured":["col:amiibo-mario:mario","dicebear:bottts:x"]}"""
    }
}
