package app.laststream.core.data

import app.laststream.core.api.bool
import app.laststream.core.api.obj
import app.laststream.core.api.str
import app.laststream.core.model.GenreRule
import app.laststream.core.model.LangPrefs
import app.laststream.core.model.ProfilePrefs
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.put

/**
 * Réglages du profil ↔ JSON du compte, mêmes clés que `snapshotPrefs` / `applyPrefs` du web (data/prefsSync.ts) :
 * `theme {id, accent}`, `palette`, `region`, `autoplay`, `bandwidth`, `skip*`, `lateNight`, `hideSpoilers`, `sensitive`,
 * `trailerAutoplay`, `langPrefs {…}`, `langDubOnly`, `homeGenres`, `customPalettes`.
 */
object PrefsJson {
    fun decode(o: JsonObject): ProfilePrefs = ProfilePrefs(
        themeId = o.obj("theme")?.str("id"),
        accent = o.obj("theme")?.str("accent"),
        palette = o.str("palette"),
        region = o.str("region"),
        autoplay = o.bool("autoplay"),
        bandwidth = bandwidthOf(o["bandwidth"]),
        skipIntro = o.bool("skipIntro"),
        skipRecap = o.bool("skipRecap"),
        skipNext = o.bool("skipNext"),
        skipFiller = o.bool("skipFiller"),
        lateNight = o.bool("lateNight"),
        hideSpoilers = o.bool("hideSpoilers"),
        sensitive = o.str("sensitive"),
        trailerAutoplay = o.bool("trailerAutoplay"),
        langPrefs = o.obj("langPrefs")?.let(::langOf),
        langDubOnly = o.bool("langDubOnly"),
        homeGenres = (o["homeGenres"] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.content?.takeIf { s -> s.isNotBlank() } },
        customPalettes = (o["customPalettes"] as? JsonArray)?.toString(),
    )

    fun encode(p: ProfilePrefs): JsonObject = buildJsonObject {
        if (p.themeId != null || p.accent != null) {
            put("theme", buildJsonObject { p.themeId?.let { put("id", it) }; p.accent?.let { put("accent", it) } })
        }
        opt("palette", p.palette)
        opt("region", p.region)
        opt("autoplay", p.autoplay)
        p.bandwidth?.let { b -> put("bandwidth", b.toIntOrNull()?.let(::JsonPrimitive) ?: JsonPrimitive("auto")) }
        opt("skipIntro", p.skipIntro)
        opt("skipRecap", p.skipRecap)
        opt("skipNext", p.skipNext)
        opt("skipFiller", p.skipFiller)
        opt("lateNight", p.lateNight)
        opt("hideSpoilers", p.hideSpoilers)
        opt("sensitive", p.sensitive)
        opt("trailerAutoplay", p.trailerAutoplay)
        p.langPrefs?.let { put("langPrefs", langJson(it)) }
        opt("langDubOnly", p.langDubOnly)
        p.homeGenres?.let { g -> put("homeGenres", JsonArray(g.map { it.toIntOrNull()?.let(::JsonPrimitive) ?: JsonPrimitive(it) })) }
        p.customPalettes?.let { raw -> runCatching { Json.parseToJsonElement(raw) as JsonArray }.getOrNull()?.let { put("customPalettes", it) } }
    }

    private fun JsonObjectBuilder.opt(key: String, v: String?) { if (v != null) put(key, v) }
    private fun JsonObjectBuilder.opt(key: String, v: Boolean?) { if (v != null) put(key, v) }

    private fun bandwidthOf(e: JsonElement?): String? {
        val p = e as? JsonPrimitive ?: return null
        if (p.isString) return if (p.content == "auto") "auto" else null
        return p.doubleOrNull?.toInt()?.toString()
    }

    private val DEFAULT = LangPrefs()

    private fun langOf(o: JsonObject) = LangPrefs(
        audio = o.str("audio") ?: DEFAULT.audio,
        audio2 = o.str("audio2") ?: DEFAULT.audio2,
        subsOn = o.bool("subsOn") ?: DEFAULT.subsOn,
        subs = o.str("subs") ?: DEFAULT.subs,
        learn = o.bool("learn") ?: DEFAULT.learn,
        learnLang = o.str("learnLang") ?: DEFAULT.learnLang,
        anime = ruleOf(o.obj("anime"), DEFAULT.anime),
        cartoon = ruleOf(o.obj("cartoon"), DEFAULT.cartoon),
        docs = ruleOf(o.obj("docs"), DEFAULT.docs),
        series = ruleOf(o.obj("series"), DEFAULT.series),
    )

    private fun ruleOf(o: JsonObject?, d: GenreRule): GenreRule = if (o == null) d else GenreRule(
        on = o.bool("on") ?: d.on,
        audio = o.str("audio") ?: d.audio,
        subs = o.str("subs") ?: d.subs,
        ifForeign = o.bool("ifForeign") ?: d.ifForeign,
    )

    private fun langJson(l: LangPrefs) = buildJsonObject {
        put("audio", l.audio)
        put("audio2", l.audio2)
        put("subsOn", l.subsOn)
        put("subs", l.subs)
        put("learn", l.learn)
        put("learnLang", l.learnLang)
        put("anime", ruleJson(l.anime))
        put("cartoon", ruleJson(l.cartoon))
        put("docs", ruleJson(l.docs))
        put("series", ruleJson(l.series))
    }

    private fun ruleJson(r: GenreRule) = buildJsonObject {
        put("on", r.on)
        put("audio", r.audio)
        put("subs", r.subs)
        put("ifForeign", r.ifForeign)
    }
}
