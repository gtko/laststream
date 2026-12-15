package app.laststream.core.data

import app.laststream.core.model.MediaServer
import app.laststream.core.model.TvList
import app.laststream.core.repo.Settings
import app.laststream.core.sources.IndexedTitle
import app.laststream.core.sources.UnifiedOrder
import kotlinx.serialization.KSerializer
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.Json
import kotlin.random.Random

/**
 * Ce que la page Sources garde sur l'appareil (mediaServers/store.ts) : serveurs de médias et leurs inventaires, ordre de
 * la liste unique, playlists TV, extensions affichées sur l'accueil, option « Seulement ce que je possède ». Rien n'est
 * synchronisé avec le compte : un jeton Plex ou Jellyfin donne accès à toute la médiathèque.
 */
class MediaServerStore(private val settings: Settings, private val random: Random = Random.Default) {
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = false }

    private fun <T> read(key: String, ser: KSerializer<List<T>>): List<T> =
        runCatching { settings.get(key)?.let { json.decodeFromString(ser, it) } }.getOrNull().orEmpty()

    private fun <T> write(key: String, ser: KSerializer<List<T>>, value: List<T>) = settings.set(key, json.encodeToString(ser, value))

    var servers: List<MediaServer>
        get() = read(SERVERS, ListSerializer(MediaServer.serializer()))
        set(v) = write(SERVERS, ListSerializer(MediaServer.serializer()), v)

    var tvLists: List<TvList>
        get() = read(TV, ListSerializer(TvList.serializer()))
        set(v) = write(TV, ListSerializer(TvList.serializer()), v)

    var homeAddons: Set<String>
        get() = read(HOME, ListSerializer(String.serializer())).toSet()
        set(v) = write(HOME, ListSerializer(String.serializer()), v.sorted())

    var order: List<String>
        get() = UnifiedOrder.parse(settings.get(ORDER))
        set(v) = settings.set(ORDER, UnifiedOrder.encode(v))

    /** « Seulement ce que je possède » : activée par défaut (comme le web). */
    var ownedOnly: Boolean
        get() = settings.get(OWNED_ONLY) != "0"
        set(v) = settings.set(OWNED_ONLY, if (v) "1" else "0")

    fun index(serverId: String): List<IndexedTitle> = read(INDEX + serverId, ListSerializer(IndexedTitle.serializer()))

    fun saveIndex(serverId: String, titles: List<IndexedTitle>) = write(INDEX + serverId, ListSerializer(IndexedTitle.serializer()), titles)

    fun removeIndex(serverId: String) = settings.set(INDEX + serverId, null)

    /** Identifiant d'appareil exigé par Plex et Jellyfin (stable, sans lien avec le compte). */
    fun deviceId(): String = settings.get(DEVICE) ?: newId("laststream-").also { settings.set(DEVICE, it) }

    fun newId(prefix: String): String = prefix + (1..16).map { ALPHABET[random.nextInt(ALPHABET.length)] }.joinToString("")

    companion object {
        const val SERVERS = "ls.mediaServers.v1"
        const val INDEX = "ls.mediaIndex."
        const val ORDER = "laststream.sourcesOrder"
        const val OWNED_ONLY = "laststream.ownedOnly"
        const val TV = "laststream.tvLists"
        const val HOME = "laststream.addonHome"
        const val DEVICE = "laststream.mediaDeviceId"
        private const val ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789"
    }
}
