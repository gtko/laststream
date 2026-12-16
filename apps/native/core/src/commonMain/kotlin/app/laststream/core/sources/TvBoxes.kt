package app.laststream.core.sources

import app.laststream.core.model.BoxModel

/** Box connue : sa playlist M3U ouverte sur le réseau local. */
data class BoxCandidate(val model: BoxModel, val listId: String, val url: String)

/** Ce que l'utilisateur a collé dans le champ IPTV. */
data class IptvInput(val kind: Kind, val url: String, val guideUrl: String) {
    enum class Kind { M3u, Xtream, Invalid }
}

/**
 * TV en direct (apps/web/src/data/tvDetect.ts) : box et tuners du réseau local qui publient une playlist M3U (Freebox,
 * HDHomeRun, Fritz!Box), lus par l'appareil (jamais par le serveur), et liens IPTV collés (M3U ou Xtream Codes).
 */
object TvBoxes {
    val CANDIDATES = listOf(
        BoxCandidate(BoxModel.Freebox, "box", "http://mafreebox.freebox.fr/freeboxtv/playlist.m3u"),
        BoxCandidate(BoxModel.HdHomeRun, "hdhr", "http://hdhomerun.local/lineup.m3u"),
        BoxCandidate(BoxModel.FritzBox, "fritz", "http://fritz.box/dvb/m3u/tvhd.m3u"),
    )

    /** Nombre de chaînes d'une playlist M3U (lignes `#EXTINF` suivies d'une adresse), 0 si ce n'est pas une playlist. */
    fun countChannels(text: String): Int {
        val lines = text.removePrefix("﻿").lines().map { it.trim() }
        if (lines.none { it.startsWith("#EXTM3U") || it.startsWith("#EXTINF") }) return 0
        var n = 0
        var pending = false
        for (l in lines) {
            when {
                l.startsWith("#EXTINF") -> pending = true
                pending && l.isNotEmpty() && !l.startsWith("#") -> { n++; pending = false }
            }
        }
        return n
    }

    private val HTTP = Regex("^https?://[^\\s/?#]+", RegexOption.IGNORE_CASE)

    /** Lien M3U, ou compte Xtream Codes (`get.php` / `player_api.php`) dont on déduit la playlist et le guide. */
    fun readIptvInput(raw: String): IptvInput {
        val text = raw.trim()
        val origin = HTTP.find(text)?.value ?: return IptvInput(IptvInput.Kind.Invalid, "", "")
        val path = text.substring(origin.length).substringBefore('?').substringBefore('#')
        val params = text.substringAfter('?', "").substringBefore('#').split('&').filter { '=' in it }
            .associate { it.substringBefore('=') to it.substringAfter('=') }
        val user = params["username"]
        val pass = params["password"]
        val api = Regex("/(get|player_api)\\.php$", RegexOption.IGNORE_CASE).find(path)
        if (api == null || user.isNullOrEmpty() || pass.isNullOrEmpty()) return IptvInput(IptvInput.Kind.M3u, text, "")
        val root = origin + path.substring(0, api.range.first)
        val q = "username=$user&password=$pass"
        val type = params["type"]?.takeIf { api.groupValues[1].equals("get", true) } ?: "m3u_plus"
        val output = params["output"] ?: "ts"
        return IptvInput(IptvInput.Kind.Xtream, "$root/get.php?$q&type=$type&output=$output", "$root/xmltv.php?$q")
    }
}
