package com.laststream.app.push

/** Règles pures des notifications push (testées sans Android). */
object PushLogic {
    /** Adresse ouverte au toucher : seulement une route interne de l'app (« #/… »), jamais une adresse externe. */
    fun safeRoute(url: String?): String? {
        if (url == null || !url.startsWith("#/") || url.length > 200) return null
        return if (url.all { it.isLetterOrDigit() || it in "#/-_.?=&" }) url else null
    }

    /** Identifiant de notification stable par étiquette : un nouveau récap remplace l'ancien au lieu de s'empiler. */
    fun notificationId(tag: String?): Int = (tag ?: "laststream").hashCode() and 0x7fffffff
}
