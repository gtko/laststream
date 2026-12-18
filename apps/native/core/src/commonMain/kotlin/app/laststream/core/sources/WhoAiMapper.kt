package app.laststream.core.sources

import app.laststream.core.api.bool
import app.laststream.core.api.num
import app.laststream.core.api.obj
import app.laststream.core.api.str
import app.laststream.core.model.FaceBox
import app.laststream.core.model.MediaType
import app.laststream.core.model.WhoAiActor
import app.laststream.core.model.WhoAiAnswer
import app.laststream.core.model.WhoAiCharacter
import app.laststream.core.model.WhoAiOtherRole
import app.laststream.core.model.WhoAiRequest
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * Sérialisation / désérialisation stricte du contrat `POST /{config}/lt/who-ai` (`services/core/src/lt/who-ai.ts`).
 */
object WhoAiMapper {
    private const val MAX_CAST = 40
    private const val MAX_LOCAL = 8

    fun encodeRequest(req: WhoAiRequest): JsonObject = buildJsonObject {
        put("image", req.image)
        put("tmdbId", req.tmdbId)
        put("type", if (req.type == MediaType.Series) "tv" else "movie")
        req.season?.let { put("season", it) }
        req.episode?.let { put("episode", it) }
        put("time", req.time.coerceAtLeast(0.0))
        put("language", req.language)
        put("title", req.title)
        put("cast", buildJsonArray {
            req.cast.take(MAX_CAST).forEach { c ->
                add(buildJsonObject {
                    put("id", c.id)
                    put("name", c.name)
                    put("role", c.role)
                })
            }
        })
        put("local", buildJsonArray {
            req.local.take(MAX_LOCAL).forEach { l ->
                add(buildJsonObject {
                    put("x", l.x.toDouble())
                    put("y", l.y.toDouble())
                    put("w", l.w.toDouble())
                    put("h", l.h.toDouble())
                    put("name", l.name)
                    put("pct", l.pct.coerceIn(0, 100))
                })
            }
        })
        req.face?.let { put("face", encodeBox(it)) }
        if (req.animated) put("animated", true)
    }

    private fun encodeBox(b: FaceBox): JsonObject = buildJsonObject {
        put("x", b.x.toDouble())
        put("y", b.y.toDouble())
        put("w", b.w.toDouble())
        put("h", b.h.toDouble())
    }

    fun parseAnswer(resp: JsonElement?): WhoAiAnswer? {
        val o = resp as? JsonObject ?: return null
        val ok = o.bool("ok") ?: return null
        val intro = o.str("intro").orEmpty()
        val actor = o.obj("actor")?.let(::parseActor)
        val character = o.obj("character")?.let { WhoAiCharacter(it.str("name").orEmpty(), it.str("note").orEmpty()) }
        val otherRole = o.obj("otherRole")?.let(::parseOtherRole)
        val trivia = (o["trivia"] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.content?.takeIf(String::isNotBlank) }.orEmpty()
        val model = o.str("model").orEmpty()
        return WhoAiAnswer(ok = ok, intro = intro, actor = actor, character = character, otherRole = otherRole, trivia = trivia, model = model)
    }

    private fun parseActor(a: JsonObject): WhoAiActor? {
        val name = a.str("name")?.takeIf { it.isNotBlank() } ?: return null
        return WhoAiActor(
            id = a.num("id")?.toInt(),
            name = name,
            note = a.str("note").orEmpty(),
            profilePath = a.str("profilePath")?.takeIf { it.isNotBlank() },
            birthday = a.str("birthday")?.takeIf { it.isNotBlank() },
            deathday = a.str("deathday")?.takeIf { it.isNotBlank() },
            age = a.num("age")?.toInt(),
        )
    }

    private fun parseOtherRole(o: JsonObject): WhoAiOtherRole? {
        val title = o.str("title")?.takeIf { it.isNotBlank() } ?: return null
        return WhoAiOtherRole(title = title, year = o.num("year")?.toInt())
    }
}
