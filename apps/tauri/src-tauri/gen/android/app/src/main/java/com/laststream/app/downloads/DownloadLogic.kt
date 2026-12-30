package com.laststream.app.downloads

import java.io.IOException
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.URL

object DownloadCode {
    const val LINK_EXPIRED = "link_expired"
    const val CONTENT = "content"
    const val NETWORK = "network"
    const val RANGE_MISMATCH = "range_mismatch"
    const val QUOTA_EXCEEDED = "quota_exceeded"
    const val STORE_FULL = "store_full"
    const val STORE_FAILED = "store_failed"
    const val CANCELLED = "cancelled"

    fun retryable(code: String): Boolean = code == LINK_EXPIRED || code == NETWORK
}

data class JobSnapshot(val title: String, val bytesDone: Long, val bytesTotal: Long?)

data class NotificationContent(val title: String, val text: String, val percent: Int)

object DownloadLogic {
    const val CHANNEL_ID = "downloads"
    const val FALLBACK_TITLE = "Téléchargement"
    private const val MAX_TITLE = 80

    fun cleanTitle(raw: String?): String {
        val t = (raw ?: "").filter { !it.isISOControl() }.trim()
        return if (t.isEmpty()) FALLBACK_TITLE else if (t.length > MAX_TITLE) t.substring(0, MAX_TITLE - 1).trimEnd() + "…" else t
    }

    fun aggregatePercent(jobs: List<JobSnapshot>): Int {
        val known = jobs.filter { (it.bytesTotal ?: 0L) > 0L }
        if (known.isEmpty()) return -1
        val total = known.sumOf { it.bytesTotal!! }
        val done = known.sumOf { it.bytesDone.coerceIn(0L, it.bytesTotal!!) }
        return ((done * 100) / total).toInt().coerceIn(0, 100)
    }

    fun notification(jobs: List<JobSnapshot>): NotificationContent {
        if (jobs.isEmpty()) return NotificationContent("Téléchargements", "En attente du prochain téléchargement", -1)
        val percent = aggregatePercent(jobs)
        val title = if (jobs.size > 1) "${jobs.size} téléchargements" else cleanTitle(jobs.firstOrNull()?.title)
        val text = if (percent >= 0) "Téléchargement en cours · $percent %" else "Téléchargement en cours"
        return NotificationContent(title, text, percent)
    }

    fun diskErrorCode(e: Throwable): String {
        var t: Throwable? = e
        var depth = 0
        while (t != null && depth < 5) {
            val m = (t.message ?: "").lowercase()
            if (m.contains("no space left") || m.contains("enospc") || m.contains("disk quota")) return DownloadCode.STORE_FULL
            t = t.cause
            depth++
        }
        return DownloadCode.STORE_FAILED
    }

    private val LABEL = Regex("^[a-z0-9]([a-z0-9-]*[a-z0-9])?$")
    private val TLD = Regex("^([a-z]{2,63}|xn--[a-z0-9-]{1,59})$")
    private val LOCAL_SUFFIXES = listOf(".local", ".internal", ".localhost")

    fun isPublicHostName(host: String?): Boolean {
        val h = (host ?: "").lowercase().removeSuffix(".")
        if (h.isEmpty() || h.length > 253 || !h.contains('.')) return false
        if (h == "localhost" || LOCAL_SUFFIXES.any { h.endsWith(it) }) return false
        val labels = h.split('.')
        if (labels.any { it.length > 63 || !LABEL.matches(it) }) return false
        return TLD.matches(labels.last())
    }

    fun isPublicAddress(addr: InetAddress): Boolean {
        if (addr.isAnyLocalAddress || addr.isLoopbackAddress || addr.isLinkLocalAddress || addr.isSiteLocalAddress || addr.isMulticastAddress) return false
        val b = addr.address.map { it.toInt() and 0xff }
        if (addr is Inet4Address) return isPublicV4(b[0], b[1], b[2])
        if (addr is Inet6Address) {
            if ((b[0] and 0xfe) == 0xfc) return false
            if ((0..11).all { b[it] == 0 }) return isPublicV4(b[12], b[13], b[14])
            if (b[0] == 0x20 && b[1] == 0x02) return isPublicV4(b[2], b[3], b[4])
            if (b[0] == 0x20 && b[1] == 0x01 && b[2] == 0x00 && b[3] == 0x00) return false
            if (b[0] == 0x00 && b[1] == 0x64 && b[2] == 0xff && b[3] == 0x9b && b[4] == 0x00 && b[5] == 0x01) return false
            val nat64 = b[0] == 0x00 && b[1] == 0x64 && b[2] == 0xff && b[3] == 0x9b && (4..11).all { b[it] == 0 }
            if (nat64) return isPublicV4(b[12], b[13], b[14])
            if (b[0] == 0x20 && b[1] == 0x01 && b[2] == 0x0d && b[3] == 0xb8) return false
        }
        return true
    }

    private fun isPublicV4(a: Int, b: Int, c: Int): Boolean = when {
        a == 0 || a >= 224 -> false
        a == 10 || a == 127 -> false
        a == 172 && b in 16..31 -> false
        a == 192 && b == 168 -> false
        a == 169 && b == 254 -> false
        a == 100 && b in 64..127 -> false
        a == 192 && b == 0 && (c == 0 || c == 2) -> false
        a == 192 && b == 88 && c == 99 -> false
        a == 198 && (b == 18 || b == 19) -> false
        a == 198 && b == 51 && c == 100 -> false
        a == 203 && b == 0 && c == 113 -> false
        else -> true
    }

    fun isUrlAllowed(protocol: String?, host: String?, port: Int, userInfo: String?, allowInsecure: Boolean): Boolean {
        if (host.isNullOrEmpty()) return false
        if (allowInsecure) return protocol == "https" || protocol == "http"
        return protocol == "https" && userInfo == null && (port == -1 || port == 443) && isPublicHostName(host)
    }

    fun isUrlAllowed(url: URL, allowInsecure: Boolean): Boolean =
        isUrlAllowed(url.protocol, url.host, url.port, url.userInfo, allowInsecure)

    fun isRedirectAllowed(from: URL, to: URL, allowInsecure: Boolean): Boolean =
        isUrlAllowed(to, allowInsecure) && !(from.protocol == "https" && to.protocol != "https")

    fun codeOf(e: Throwable): String = when (e) {
        is TransferException -> e.code
        is IOException -> diskErrorCode(e)
        else -> DownloadCode.STORE_FAILED
    }
}
