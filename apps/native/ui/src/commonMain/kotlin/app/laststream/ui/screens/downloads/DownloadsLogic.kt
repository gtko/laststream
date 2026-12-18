package app.laststream.ui.screens.downloads

import app.laststream.core.i18n.SourcesText
import app.laststream.core.model.DownloadFormat
import app.laststream.core.model.DownloadItem
import app.laststream.core.model.DownloadState
import app.laststream.core.model.Downloads

/** Ce que montre le bouton de téléchargement de la fiche. */
enum class DownloadButtonState { Idle, Queued, Running, Paused, Done, Failed }

/** Logique pure de la page Téléchargements (ui/downloads.ts, downloads/viewModel.ts). */
object DownloadsLogic {
    /** Téléchargement mis en avant (bannière) : celui en cours, sinon le premier de la file. */
    fun heroOf(items: List<DownloadItem>): DownloadItem? =
        items.firstOrNull { it.state == DownloadState.Running } ?: Downloads.queue(items).firstOrNull()

    /** Libellé d'état : « Téléchargement 42 % », « En attente », « En pause », « Échec », « Téléchargé ». */
    fun stateLabel(item: DownloadItem, t: SourcesText): String = when (item.state) {
        DownloadState.Running -> t.runningPercent(DownloadFormat.percent(item))
        DownloadState.Pending -> t.pending
        DownloadState.Paused -> t.paused
        DownloadState.Error -> t.failed
        DownloadState.Done -> t.downloaded
    }

    fun buttonState(item: DownloadItem?): DownloadButtonState = when (item?.state) {
        null -> DownloadButtonState.Idle
        DownloadState.Pending -> DownloadButtonState.Queued
        DownloadState.Running -> DownloadButtonState.Running
        DownloadState.Paused -> DownloadButtonState.Paused
        DownloadState.Done -> DownloadButtonState.Done
        DownloadState.Error -> DownloadButtonState.Failed
    }

    /** Titre de la bannière : le titre, suivi de « · S1 É2 » pour un épisode. */
    fun heroTitle(item: DownloadItem): String =
        item.title.title + if (item.season != null && item.episode != null) " · S${item.season} É${item.episode}" else ""

    /** Pastilles de la bannière : qualité, langue (majuscules), origine. */
    fun chips(item: DownloadItem): List<String> = listOfNotNull(item.match.quality, item.match.language?.uppercase(), item.match.origin)

    /** En pause ou en échec : le bouton propose de reprendre. */
    fun isStopped(item: DownloadItem): Boolean = item.state == DownloadState.Paused || item.state == DownloadState.Error

    /** Avancement du cercle du bouton (0..1). */
    fun ringFraction(item: DownloadItem?): Float = item?.let { (DownloadFormat.percent(it) ?: 0) / 100f } ?: 0f

    private val HLS_URL = Regex("\\.m3u8(?:[?#]|$)", RegexOption.IGNORE_CASE)

    /** Vrai si [url] est un lien HTTP(S) téléchargeable directement (jamais une playlist HLS `.m3u8`). */
    fun isDownloadableUrl(url: String): Boolean =
        (url.startsWith("http://", ignoreCase = true) || url.startsWith("https://", ignoreCase = true)) && !HLS_URL.containsMatchIn(url)
}

/**
 * Débit mesuré sur les derniers relevés (fenêtre glissante de [windowMs]) : octets reçus et heure de chaque relevé.
 * L'heure est passée en paramètre.
 */
class SpeedMeter(private val windowMs: Long = 5_000) {
    private val samples = ArrayDeque<Pair<Long, Long>>()

    /** Ajoute un relevé ; repart de zéro si le téléchargement a changé ou a reculé. */
    fun add(now: Long, bytes: Long) {
        if (samples.isNotEmpty() && bytes < samples.last().second) samples.clear()
        samples.addLast(now to bytes)
        while (samples.size > 2 && now - samples.first().first > windowMs) samples.removeFirst()
    }

    fun reset() = samples.clear()

    /** Octets par seconde sur la fenêtre, 0 sans au moins deux relevés. */
    fun bytesPerSec(): Long {
        if (samples.size < 2) return 0
        val (t0, b0) = samples.first()
        val (t1, b1) = samples.last()
        return DownloadFormat.speed(b0, b1, t1 - t0)
    }
}
