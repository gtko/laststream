package com.laststream.app.push

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions

/**
 * Notifications push (LAST-1701) : Firebase sans google-services.json. Les identifiants publics de l'app (projet, appId,
 * clé d'API, expéditeur) viennent du serveur Laststream (GET /user/profiles/:id/push) : l'app les garde ici et initialise
 * Firebase à chaque démarrage du processus (LaststreamApp), y compris quand FCM réveille l'app fermée pour un message.
 */
object PushSetup {
    private const val PREFS = "laststream.push"
    const val CHANNEL_ID = "laststream.news"

    data class Config(val projectId: String, val appId: String, val apiKey: String, val senderId: String)

    fun save(context: Context, config: Config) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString("projectId", config.projectId)
            .putString("appId", config.appId)
            .putString("apiKey", config.apiKey)
            .putString("senderId", config.senderId)
            .apply()
    }

    private fun load(context: Context): Config? {
        val p = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val projectId = p.getString("projectId", null) ?: return null
        val appId = p.getString("appId", null) ?: return null
        val apiKey = p.getString("apiKey", null) ?: return null
        val senderId = p.getString("senderId", null) ?: return null
        return Config(projectId, appId, apiKey, senderId)
    }

    /** Initialise Firebase avec la configuration gardée (ou `config`) ; false si aucune n'est connue. Idempotent. */
    @Synchronized
    fun ensure(context: Context, config: Config? = null): Boolean {
        if (FirebaseApp.getApps(context).isNotEmpty()) return true
        val c = config ?: load(context) ?: return false
        return try {
            FirebaseApp.initializeApp(
                context,
                FirebaseOptions.Builder()
                    .setProjectId(c.projectId)
                    .setApplicationId(c.appId)
                    .setApiKey(c.apiKey)
                    .setGcmSenderId(c.senderId)
                    .build(),
            )
            true
        } catch (e: Exception) {
            false
        }
    }

    /** Canal des notifications de Laststream (récap du mois, et les suivantes). */
    fun ensureChannel(context: Context) {
        if (Build.VERSION.SDK_INT < 26) return
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return
        val label = if (context.resources.configuration.locales[0].language == "fr") "Nouveautés et récaps" else "News and recaps"
        manager.createNotificationChannel(NotificationChannel(CHANNEL_ID, label, NotificationManager.IMPORTANCE_DEFAULT))
    }
}
