package com.laststream.app.update

import java.io.InputStream
import java.security.MessageDigest

object UpdateLogic {
    private val SHA256 = Regex("^[0-9a-f]{64}$")

    fun sha256Hex(input: InputStream): String {
        val md = MessageDigest.getInstance("SHA-256")
        val buf = ByteArray(64 * 1024)
        while (true) {
            val n = input.read(buf)
            if (n < 0) break
            md.update(buf, 0, n)
        }
        return md.digest().joinToString("") { "%02x".format(it) }
    }

    fun isSha256(s: String?): Boolean = s != null && SHA256.matches(s.trim().lowercase())

    fun sameHash(expected: String, actual: String): Boolean =
        MessageDigest.isEqual(expected.trim().lowercase().toByteArray(), actual.trim().lowercase().toByteArray())

    fun isDownloadUrl(url: String?): Boolean = url != null && url.startsWith("https://") && url.length > 12 && !url.contains(" ")

    fun fileName(versionCode: Long): String = "laststream-$versionCode.apk"

    fun percent(done: Long, total: Long): Int = if (total <= 0) -1 else ((done * 100) / total).toInt().coerceIn(0, 100)

    fun otherSigner(installed: Set<String>, apk: Set<String>): Boolean =
        installed.isNotEmpty() && apk.isNotEmpty() && installed.intersect(apk).isEmpty()
}
