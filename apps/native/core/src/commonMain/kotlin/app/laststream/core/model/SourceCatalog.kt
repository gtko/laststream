package app.laststream.core.model

/** Plateforme de l'app native : ce qu'une source peut faire en dépend (dossiers sur ordinateur seulement…). */
enum class AppPlatform { Phone, Tv, Desktop }

/** `Ready` : on peut l'ajouter ; `Soon` : prévue ; `Off` : impossible ici (avec la raison). */
enum class CatalogState { Ready, Soon, Off }

/** Entrée de « Que veux-tu ajouter ? ». [id] sert aux textes (SourcesStrings) et au logo. */
data class CatalogItem(val id: String, val keywords: String, val state: CatalogState)

data class CatalogCategory(val id: String, val items: List<CatalogItem>)

/**
 * Catalogue des sources proposées dans « Que veux-tu ajouter ? » (apps/web/src/ui/sourceCatalog.ts) : une seule grille
 * par catégories ; rien n'est caché sans explication, une source indisponible reste visible avec son motif.
 */
object SourceCatalog {
    /** Sources ajoutables par l'app native (les autres sont annoncées « bientôt » ou indisponibles). */
    val READY = setOf("plex", "jellyfin", "emby", "stremio", "realdebrid", "alldebrid", "torbox", "premiumize", "m3u", "link")

    private fun state(id: String, platform: AppPlatform): CatalogState = when {
        id in READY -> CatalogState.Ready
        id == "folder" && platform != AppPlatform.Desktop -> CatalogState.Off
        else -> CatalogState.Soon
    }

    private val CATEGORIES = listOf(
        "files" to listOf("folder" to "nas disque usb synology qnap", "share" to "nas samba smb webdav ftp freebox box", "link" to "url http"),
        "servers" to listOf("plex" to "", "jellyfin" to "", "emby" to "", "kodi" to "xbmc"),
        "cloud" to listOf("gdrive" to "cloud google drive", "onedrive" to "cloud microsoft", "dropbox" to "cloud", "pcloud" to "cloud", "nextcloud" to "cloud webdav owncloud"),
        "addons" to listOf("stremio" to "addon extension torrentio", "realdebrid" to "debrid débrideur rd", "alldebrid" to "debrid débrideur ad", "torbox" to "debrid débrideur", "premiumize" to "debrid débrideur pm"),
        "tv" to listOf("m3u" to "iptv m3u8 xtream tv chaînes box freebox"),
    )

    /** Catalogue résolu pour [platform]. */
    fun forPlatform(platform: AppPlatform): List<CatalogCategory> = CATEGORIES.map { (cat, items) ->
        CatalogCategory(cat, items.map { (id, kw) -> CatalogItem(id, kw, state(id, platform)) })
    }

    /** Filtre de la recherche de la grille : nom ou mots-clés qui contiennent la saisie (casse et accents ignorés). */
    fun filter(categories: List<CatalogCategory>, query: String, nameOf: (String) -> String): List<CatalogCategory> {
        val q = fold(query.trim())
        if (q.isEmpty()) return categories
        return categories.map { c -> c.copy(items = c.items.filter { fold(nameOf(it.id) + " " + it.keywords + " " + it.id).contains(q) }) }
            .filter { it.items.isNotEmpty() }
    }

    private fun fold(s: String): String = s.lowercase()
        .replace(Regex("[àâä]"), "a").replace(Regex("[éèêë]"), "e").replace(Regex("[îï]"), "i").replace(Regex("[ôö]"), "o").replace(Regex("[ùûü]"), "u")
}
