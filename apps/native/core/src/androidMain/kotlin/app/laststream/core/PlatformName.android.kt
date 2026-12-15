package app.laststream.core

actual fun platformDeviceName(): String =
    listOf(android.os.Build.MANUFACTURER, android.os.Build.MODEL).filter { !it.isNullOrBlank() }.distinct().joinToString(" ")
        .ifBlank { "Android" }.take(60)
