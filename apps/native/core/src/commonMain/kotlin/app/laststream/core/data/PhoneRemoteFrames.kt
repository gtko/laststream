package app.laststream.core.data

import app.laststream.core.model.MediaType
import app.laststream.core.model.PairedPhone
import app.laststream.core.model.PhoneCommand
import app.laststream.core.model.PhoneKey
import app.laststream.core.model.RemotePage
import app.laststream.core.model.RemotePlayerState
import app.laststream.core.model.RemoteScreenState
import app.laststream.core.model.RemoteTrack
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject

/** Trames de la télécommande (services/core/src/remote/protocol.ts) : lecture des commandes, écriture de l'état. */
internal object PhoneRemoteFrames {
    private val TITLE_KEY = Regex("(movie|tv):(\\d{1,9})")

    private val KEYS = mapOf("up" to PhoneKey.Up, "down" to PhoneKey.Down, "left" to PhoneKey.Left, "right" to PhoneKey.Right)

    private val SIMPLE: Map<String, PhoneCommand> = mapOf(
        "ok" to PhoneCommand.Press(PhoneKey.Ok),
        "back" to PhoneCommand.Press(PhoneKey.Back),
        "home" to PhoneCommand.Home,
        "toggle" to PhoneCommand.Toggle,
        "play" to PhoneCommand.Play,
        "pause" to PhoneCommand.Pause,
        "next" to PhoneCommand.NextEpisode,
        "skip" to PhoneCommand.Skip,
        "stop" to PhoneCommand.Stop,
    )

    private fun JsonObject.text(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
    private fun JsonObject.number(key: String): Double? = (this[key] as? JsonPrimitive)?.doubleOrNull?.takeIf { it.isFinite() }
    private fun JsonObject.flag(key: String): Boolean? = (this[key] as? JsonPrimitive)?.booleanOrNull

    /** Titre `movie:603` ou `tv:1399`. */
    fun titleKey(c: JsonObject): Pair<MediaType, String>? {
        val m = TITLE_KEY.matchEntire(c.text("key") ?: return null) ?: return null
        return (if (m.groupValues[1] == "tv") MediaType.Series else MediaType.Movie) to m.groupValues[2]
    }

    /** Commande `c` d'une trame `cmd` ; null si elle est inconnue ou incomplète. */
    fun command(c: JsonObject): PhoneCommand? {
        val name = c.text("a") ?: return null
        return SIMPLE[name] ?: when (name) {
            "nav" -> KEYS[c.text("d")]?.let(PhoneCommand::Press)
            "search" -> PhoneCommand.Search(c.text("q").orEmpty())
            "open" -> titleKey(c)?.let { (type, id) -> PhoneCommand.Open(type, id, c.flag("play") == true) }
            else -> playback(name, c)
        }
    }

    private fun playback(name: String, c: JsonObject): PhoneCommand? = when (name) {
        "seek" -> c.number("by")?.let(PhoneCommand::SeekBy)
        "seekTo" -> c.number("t")?.let(PhoneCommand::SeekTo)
        "vol" -> c.number("v")?.let { PhoneCommand.Volume(it.coerceIn(0.0, 1.0)) }
        "mute" -> c.flag("on")?.let(PhoneCommand::Mute)
        "audio" -> c.text("id")?.let(PhoneCommand::AudioTrack)
        "sub" -> PhoneCommand.SubtitleTrack(c.text("id"))
        else -> null
    }

    /** Liste des téléphones d'une trame `hello` ou `remotes`. */
    fun phones(list: JsonArray?): List<PairedPhone> = list.orEmpty().mapNotNull { el ->
        val o = el as? JsonObject ?: return@mapNotNull null
        val id = o.text("rid") ?: return@mapNotNull null
        PairedPhone(id, o.text("name")?.takeIf { it.isNotBlank() } ?: "Téléphone", o.flag("online") == true)
    }

    fun simple(type: String): String = buildJsonObject { put("t", type) }.toString()

    fun revoke(id: String): String = buildJsonObject { put("t", "revoke"); put("rid", id) }.toString()

    fun data(phone: String, request: Double?, body: JsonObject): String = buildJsonObject {
        put("t", "data")
        put("rid", phone)
        putJsonObject("d") {
            body.forEach { (k, v) -> put(k, v) }
            if (request != null) put("r", request.toLong())
        }
    }.toString()

    /** Trame `state` ; [at] : instant de l'envoi, pour que le téléphone fasse avancer la position. */
    fun state(s: RemoteScreenState, at: Long): String = buildJsonObject {
        put("t", "state")
        putJsonObject("s") {
            put("v", 1)
            put("route", when (s.page) { RemotePage.Home -> "home"; RemotePage.Search -> "search"; RemotePage.Other -> "page" })
            put("player", s.player?.let(::player) ?: JsonNull)
            put("input", JsonNull)
            put("at", at)
        }
    }.toString()

    private fun player(p: RemotePlayerState): JsonObject = buildJsonObject {
        put("title", p.title.take(TITLE_MAX))
        put("sub", p.subtitle.take(TITLE_MAX))
        put("ready", p.ready)
        put("paused", p.paused)
        put("time", p.positionSec)
        put("dur", p.durationSec)
        put("vol", p.volume)
        put("muted", p.muted)
        tracks("audio", p.audio)
        tracks("subs", p.subtitles)
        put("canNext", p.canNext)
        put("canSkip", p.canSkip)
    }

    private fun JsonObjectBuilder.tracks(name: String, list: List<RemoteTrack>) = putJsonArray(name) {
        for (t in list.take(TRACKS_MAX)) add(buildJsonObject { put("id", t.id); put("label", t.label.take(LABEL_MAX)); put("on", t.on) })
    }

    /** Bornes du serveur : une trame fait au plus 16 000 caractères. */
    private const val TITLE_MAX = 200
    private const val LABEL_MAX = 80
    private const val TRACKS_MAX = 60
}
