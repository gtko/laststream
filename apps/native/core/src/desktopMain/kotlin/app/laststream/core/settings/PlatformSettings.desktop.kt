package app.laststream.core.settings

import app.laststream.core.repo.Settings
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject

/**
 * Paramètres du bureau dans un fichier JSON (objet clé → texte). Écriture atomique (fichier temporaire puis renommage) :
 * un arrêt brutal ne laisse jamais un fichier à moitié écrit.
 */
class FileSettings(private val file: File) : Settings {
    private val lock = Any()
    private val values: MutableMap<String, String> = read()

    private fun read(): MutableMap<String, String> = runCatching {
        if (!file.isFile) return@runCatching mutableMapOf()
        Json.parseToJsonElement(file.readText()).jsonObject.entries
            .mapNotNull { (k, v) -> (v as? JsonPrimitive)?.takeIf { it.isString }?.let { k to it.content } }
            .toMap(mutableMapOf())
    }.getOrDefault(mutableMapOf())

    override fun get(key: String): String? = synchronized(lock) { values[key] }

    override fun set(key: String, value: String?) = synchronized(lock) {
        if (value == null) values.remove(key) else values[key] = value
        write()
    }

    private fun write() {
        file.parentFile?.mkdirs()
        val text = Json.encodeToString(JsonObject.serializer(), JsonObject(values.mapValues { JsonPrimitive(it.value) }))
        val tmp = File(file.parentFile, file.name + ".tmp")
        tmp.writeText(text)
        Files.move(tmp.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
    }

    companion object {
        /** `%APPDATA%\Laststream\settings.json` sous Windows, `~/.laststream/settings.json` ailleurs. */
        fun defaultFile(
            osName: String = System.getProperty("os.name").orEmpty(),
            appData: String? = System.getenv("APPDATA"),
            home: String = System.getProperty("user.home").orEmpty(),
        ): File =
            if (osName.startsWith("Windows", ignoreCase = true) && !appData.isNullOrBlank()) File(File(appData, "Laststream"), "settings.json")
            else File(File(home, ".laststream"), "settings.json")
    }
}

actual fun createPlatformSettings(platformContext: Any?): Settings = FileSettings(FileSettings.defaultFile())
