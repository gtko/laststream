package app.laststream.core.settings

import android.content.Context
import app.laststream.core.repo.Settings

/** SharedPreferences privées de l'app (`laststream`). */
class AndroidSettings(context: Context) : Settings {
    private val prefs = context.applicationContext.getSharedPreferences("laststream", Context.MODE_PRIVATE)
    override fun get(key: String): String? = prefs.getString(key, null)
    override fun set(key: String, value: String?) {
        prefs.edit().apply { if (value == null) remove(key) else putString(key, value) }.apply()
    }
}

actual fun createPlatformSettings(platformContext: Any?): Settings {
    val context = platformContext as? Context
        ?: throw IllegalArgumentException("createAppGraph attend le Context Android")
    return AndroidSettings(context)
}
