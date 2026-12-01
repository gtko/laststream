package com.laststream.app.push

import android.app.PendingIntent
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.laststream.app.MainActivity
import com.laststream.app.R

/**
 * Messages FCM « data » du serveur Laststream (title, body, url, tag) : l'app affiche elle-même la notification, qu'elle
 * soit ouverte, en arrière-plan ou fermée. Un toucher ouvre l'app sur `url` (route interne, voir PushPlugin).
 */
class LaststreamMessagingService : FirebaseMessagingService() {
    override fun onMessageReceived(message: RemoteMessage) {
        val data = message.data
        val title = data["title"]?.take(120) ?: return
        val body = data["body"]?.take(300) ?: ""
        val tag = data["tag"]?.take(80)
        PushSetup.ensureChannel(this)
        val open = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            PushLogic.safeRoute(data["url"])?.let { putExtra(PushPlugin.EXTRA_ROUTE, it) }
        }
        val id = PushLogic.notificationId(tag)
        val pending = PendingIntent.getActivity(this, id, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val notification = NotificationCompat.Builder(this, PushSetup.CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_laststream)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setContentIntent(pending)
            .setAutoCancel(true)
            .build()
        try {
            NotificationManagerCompat.from(this).notify(id, notification)
        } catch (e: SecurityException) {
            // Permission de notifier retirée : rien à afficher.
        }
    }

    /** Nouveau jeton : l'app le renvoie au serveur à sa prochaine ouverture (PushPlugin.token, comparé côté JS). */
    override fun onNewToken(token: String) {}
}
