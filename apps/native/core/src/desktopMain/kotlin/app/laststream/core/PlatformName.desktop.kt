package app.laststream.core

actual fun platformDeviceName(): String {
    val os = System.getProperty("os.name").orEmpty()
    val host = runCatching { java.net.InetAddress.getLocalHost().hostName }.getOrNull().orEmpty()
    return listOf("Laststream", os, host).filter { it.isNotBlank() }.joinToString(" · ").take(60)
}
