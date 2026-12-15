package app.laststream.core.settings

import app.laststream.core.repo.Settings

/**
 * Paramètres persistants de la plateforme : Android SharedPreferences (`platformContext` = `Context`), bureau fichier JSON
 * dans le dossier utilisateur (`platformContext` ignoré).
 */
expect fun createPlatformSettings(platformContext: Any?): Settings

/** Paramètres en mémoire (tests, mode démo). */
class InMemorySettings(initial: Map<String, String> = emptyMap()) : Settings {
    private val values = initial.toMutableMap()
    override fun get(key: String): String? = values[key]
    override fun set(key: String, value: String?) {
        if (value == null) values.remove(key) else values[key] = value
    }
}
