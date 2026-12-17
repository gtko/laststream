package app.laststream.ui.screens.sources

import app.laststream.core.i18n.SourceCatalogText
import app.laststream.core.i18n.SourcesText
import app.laststream.core.model.AddonStatus
import app.laststream.core.model.CatalogItem
import app.laststream.core.model.CatalogState
import app.laststream.core.model.MediaServer
import app.laststream.core.model.MediaServerKind
import app.laststream.core.model.SourceEntry

/** Action proposée sur une ligne (menu « … » à la souris, OK à la télécommande). */
enum class RowAction { Toggle, Rename, Move, MoveUp, MoveDown, Configure, HomeCatalogs, Remove }

/**
 * Logique pure de la page Sources (settings-sources.ts, sourcesTv.ts) : sous-titre et état d'une ligne, actions du menu,
 * place d'arrivée d'un glisser, OK maintenu de la télécommande. Testée sans interface.
 */
object SourcesLogic {
    /** OK maintenu au-delà de ce délai : la ligne est prise pour être déplacée (sinon : menu des actions). */
    const val HOLD_MS = 550L

    /** Mention d'une tuile du catalogue « Que veux-tu ajouter ? » : « Bientôt », « Indisponible ici », rien si prête. */
    fun tileBadge(state: CatalogState, t: SourcesText): String? = when (state) {
        CatalogState.Ready -> null
        CatalogState.Soon -> t.soon
        CatalogState.Off -> t.unavailableHere
    }

    /** Texte d'une tuile : motif d'indisponibilité, sinon description. */
    fun tileNote(item: CatalogItem, en: Boolean): String =
        if (item.state == CatalogState.Off) SourceCatalogText.offNote(item.id, en) else SourceCatalogText.description(item.id, en)

    /** Sous-titre d'une ligne : « Extension Stremio · v1.2 · Films, Séries · description », ou l'adresse du serveur. */
    fun subtitle(e: SourceEntry, t: SourcesText): String = when (e) {
        is SourceEntry.Media -> listOf(kindLabel(e.server, t.en), hostOf(e.server.url), t.titlesCount(e.server.titles).takeIf { e.server.kind != MediaServerKind.Debrid })
            .filter { !it.isNullOrBlank() }.joinToString(" · ")
        is SourceEntry.Addon -> if (e.addon.legacy) t.legacySource else {
            val m = e.manifest
            listOf(t.stremioAddon, m?.version?.takeIf { it.isNotBlank() }?.let { "v$it" }, m?.types?.joinToString(", ") { typeLabel(it, t.en) }?.ifBlank { null }, m?.description?.ifBlank { null })
                .filterNotNull().joinToString(" · ").ifBlank { hostOf(e.addon.url) }
        }
    }

    /** Genre du serveur ; pour un débrideur, le nom du service (« Real-Debrid »). */
    private fun kindLabel(server: MediaServer, en: Boolean): String =
        server.debrid?.takeIf { server.kind == MediaServerKind.Debrid }?.let { SourceCatalogText.name(it, en).ifBlank { null } } ?: server.kind.label

    private fun typeLabel(type: String, en: Boolean): String = when (type) {
        "movie" -> if (en) "Movies" else "Films"
        "series" -> if (en) "Shows" else "Séries"
        "anime" -> if (en) "Anime" else "Animés"
        "tv" -> "TV"
        "channel" -> if (en) "Channels" else "Chaînes"
        else -> type
    }

    /** Hôte d'une adresse (« nas.local:8096 »), vide si illisible. */
    fun hostOf(url: String): String = Regex("^[a-z]+://([^/?#]+)", RegexOption.IGNORE_CASE).find(url.trim())?.groupValues?.get(1).orEmpty()

    /** État de la pastille : celui de l'extension ; un serveur est « disponible » une fois inventorié. */
    fun status(e: SourceEntry): AddonStatus = when (e) {
        is SourceEntry.Addon -> e.status
        is SourceEntry.Media -> if (e.server.titles == null && e.server.kind != MediaServerKind.Debrid) AddonStatus.Loading else AddonStatus.Ok
    }

    fun statusLabel(s: AddonStatus, t: SourcesText): String = when (s) {
        AddonStatus.Ok -> t.statusOk
        AddonStatus.Warn -> t.statusWarn
        AddonStatus.Error -> t.statusError
        AddonStatus.Loading -> t.statusLoading
        AddonStatus.Unknown -> t.statusUnknown
    }

    /** Page de configuration d'une extension (`/manifest.json` → `/configure`), null si elle n'en déclare pas. */
    fun configureUrl(e: SourceEntry): String? {
        val a = e as? SourceEntry.Addon ?: return null
        if (a.addon.legacy || a.manifest?.configurable != true) return null
        return a.addon.key.takeIf { it.contains("/manifest.json", ignoreCase = true) }?.replace(Regex("/manifest\\.json", RegexOption.IGNORE_CASE), "/configure")
    }

    /** Actions du menu d'une ligne, dans l'ordre du web (« Déplacer » seulement s'il y a plus d'une ligne). */
    fun actions(e: SourceEntry, index: Int, count: Int, tv: Boolean): List<RowAction> = buildList {
        add(RowAction.Toggle)
        if (configureUrl(e) != null) add(RowAction.Configure)
        add(RowAction.Rename)
        if (tv && count > 1) add(RowAction.Move)
        if (!tv && index > 0) add(RowAction.MoveUp)
        if (!tv && index < count - 1) add(RowAction.MoveDown)
        if (e is SourceEntry.Addon && !e.addon.legacy && e.manifest?.catalogs?.isNotEmpty() == true) add(RowAction.HomeCatalogs)
        add(RowAction.Remove)
    }

    /**
     * Index d'arrivée d'une ligne glissée de [from] de [offset] pixels, d'après la hauteur de chaque ligne et l'écart
     * entre deux lignes : la ligne passe la suivante quand son centre en dépasse le milieu.
     */
    fun dropIndex(from: Int, offset: Float, heights: List<Int>, gap: Int): Int {
        if (from !in heights.indices) return from
        var to = from
        var rest = offset
        if (offset > 0) {
            while (to < heights.lastIndex && rest > (heights[to + 1] + gap) / 2f) {
                rest -= heights[to + 1] + gap
                to++
            }
        } else {
            while (to > 0 && -rest > (heights[to - 1] + gap) / 2f) {
                rest += heights[to - 1] + gap
                to--
            }
        }
        return to
    }

    /** Couleur de marque d'un serveur (pastille du logo), en ARGB. */
    fun brandColor(kind: MediaServerKind, debrid: String?): Long = when (kind) {
        MediaServerKind.Plex -> 0xFFE5A00D
        MediaServerKind.Jellyfin -> 0xFFAA5CC3
        MediaServerKind.Emby -> 0xFF52B54B
        MediaServerKind.Debrid -> when (debrid) {
            "alldebrid" -> 0xFFF2C94C
            "torbox" -> 0xFF04BF8A
            "premiumize" -> 0xFFF5A623
            else -> 0xFF7FB2FF
        }
        else -> 0xFF6B6678
    }
}

/**
 * OK de la télécommande sur une ligne : un appui bref ouvre les actions, un appui maintenu [SourcesLogic.HOLD_MS] prend
 * la ligne pour la déplacer (sans attendre le relâché). L'heure est passée en paramètre.
 */
class OkHold(private val holdMs: Long = SourcesLogic.HOLD_MS) {
    private var downAt: Long? = null
    private var fired = false

    /** Appui (les répétitions de la touche maintenue sont ignorées) ; vrai pour le premier appui. */
    fun down(now: Long): Boolean {
        if (downAt != null) return false
        downAt = now
        fired = false
        return true
    }

    /** Vrai une seule fois, quand l'appui dure depuis [holdMs]. */
    fun shouldGrab(now: Long): Boolean {
        val at = downAt ?: return false
        if (fired || now - at < holdMs) return false
        fired = true
        return true
    }

    /** Relâché : vrai si c'était un appui bref (menu des actions). */
    fun up(now: Long): Boolean {
        val at = downAt ?: return false
        downAt = null
        return !fired && now - at < holdMs
    }
}
