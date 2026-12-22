package app.laststream.core.data

import java.util.zip.InflaterInputStream

actual fun zlibInflate(bytes: ByteArray): ByteArray = InflaterInputStream(bytes.inputStream()).use { it.readBytes() }
