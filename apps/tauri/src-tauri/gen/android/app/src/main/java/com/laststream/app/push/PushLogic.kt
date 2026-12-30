package com.laststream.app.push

object PushLogic {
    fun safeRoute(url: String?): String? {
        if (url == null || !url.startsWith("#/") || url.length > 200) return null
        return if (url.all { it.isLetterOrDigit() || it in "#/-_.?=&" }) url else null
    }

    fun notificationId(tag: String?): Int = (tag ?: "laststream").hashCode() and 0x7fffffff
}
