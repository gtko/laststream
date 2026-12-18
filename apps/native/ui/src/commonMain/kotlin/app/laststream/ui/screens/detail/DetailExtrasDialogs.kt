package app.laststream.ui.screens.detail

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleDetail
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.Settings
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsDialog
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsText

/** Une raison expliquant pourquoi un titre est recommandé sur la fiche (ui/why.ts). */
data class WhyReason(val heading: String, val body: String)

/** Construction pure des raisons « Pourquoi ce titre ? » à partir de la fiche et de l'état utilisateur. */
object DetailWhyModel {
    fun reasons(
        detail: TitleDetail,
        inList: Boolean,
        following: Boolean,
        personal: DetailPersonalRating?,
        french: Boolean,
    ): List<WhyReason> = buildList {
        acclaimReason(detail, french)?.let(::add)
        genresReason(detail, french)?.let(::add)
        directorsReason(detail, french)?.let(::add)
        castReason(detail, french)?.let(::add)
        preferencesReason(inList, following, french)?.let(::add)
        personalReason(personal, french)?.let(::add)
        if (isEmpty()) {
            add(
                WhyReason(
                    if (french) "Découverte du catalogue" else "Catalog discovery",
                    if (french) "Proposé d’après les tendances et les titres similaires." else "Suggested from trending picks and similar titles.",
                ),
            )
        }
    }

    private fun acclaimReason(detail: TitleDetail, french: Boolean): WhyReason? {
        val rating = detail.summary.rating?.takeIf { it >= 7.5 } ?: return null
        val score = DetailModel.scoreText(rating, french)
        return WhyReason(
            if (french) "Plébiscité par le public" else "Audience acclaim",
            if (french) "Noté $score / 10 : parmi les titres les mieux reçus du catalogue." else "Rated $score / 10: among the highest rated titles in the catalog.",
        )
    }

    private fun genresReason(detail: TitleDetail, french: Boolean): WhyReason? {
        if (detail.genres.isEmpty()) return null
        val g = detail.genres.take(3).joinToString(" · ")
        return WhyReason(if (french) "Ambiance & genres" else "Mood & genres", if (french) "Mêle $g." else "Blends $g.")
    }

    private fun directorsReason(detail: TitleDetail, french: Boolean): WhyReason? {
        if (detail.directors.isEmpty()) return null
        val isSeries = detail.summary.type == MediaType.Series
        val heading = when {
            isSeries && french -> "Création"
            isSeries -> "Created by"
            french -> "Réalisation"
            else -> "Directed by"
        }
        return WhyReason(heading, detail.directors.take(2).joinToString(", "))
    }

    private fun castReason(detail: TitleDetail, french: Boolean): WhyReason? {
        if (detail.cast.isEmpty()) return null
        return WhyReason(if (french) "Distribution" else "Cast", detail.cast.take(3).joinToString(", ") { it.name })
    }

    private fun preferencesReason(inList: Boolean, following: Boolean, french: Boolean): WhyReason? {
        if (!inList && !following) return null
        val msg = when {
            inList && following -> if (french) "Dans ta liste et suivi pour les nouveautés." else "In your list and followed for updates."
            inList -> if (french) "Déjà enregistré dans Ma liste." else "Saved in your My List."
            else -> if (french) "Tu suis ce titre pour les prochaines sorties." else "You follow this title for upcoming releases."
        }
        return WhyReason(if (french) "Tes préférences" else "Your preferences", msg)
    }

    private fun personalReason(personal: DetailPersonalRating?, french: Boolean): WhyReason? {
        val stars = personal?.stars ?: return null
        val formatted = DetailRatingStore.formatStars(stars, french)
        return WhyReason(
            if (french) "Ta note" else "Your rating",
            if (french) "Tu l’as noté $formatted." else "You rated it $formatted.",
        )
    }
}

/** Alerte « Prévenir quand la VF sort » (ui/vfWatch.ts). */
data class VfWatchEntry(
    val id: String,
    val title: String,
    val season: Int,
    val episode: Int,
    val lang: String = "fr",
    val wholeSeries: Boolean = true,
)

/** Persistance locale et libellés des rappels VF / doublage. */
object VfWatchStore {
    val DUB_LANGS: List<String> = listOf("fr", "en", "es", "de", "it")

    private fun key(id: String): String = "detail.vfwatch.$id"

    private val DUB_LABELS: Map<String, Pair<String, String>> = mapOf(
        "fr" to ("VF" to "French dub (VF)"),
        "en" to ("version anglaise" to "English dub"),
        "es" to ("version espagnole" to "Spanish dub"),
        "de" to ("version allemande" to "German dub"),
        "it" to ("version italienne" to "Italian dub"),
    )

    fun dubName(lang: String, french: Boolean): String {
        val pair = DUB_LABELS[lang] ?: DUB_LABELS.getValue("fr")
        return if (french) pair.first else pair.second
    }

    fun summaryLabel(entry: VfWatchEntry, french: Boolean): String {
        val ep = "S${entry.season} " + (if (french) "É" else "E") + entry.episode
        val scope = if (entry.wholeSeries) {
            if (french) " et suivants" else " & next"
        } else {
            ""
        }
        return "${dubName(entry.lang, french)} · $ep$scope"
    }

    fun load(settings: Settings, id: String): VfWatchEntry? {
        val raw = settings.get(key(id))?.takeIf { it.isNotBlank() } ?: return null
        val parts = raw.split('|')
        if (parts.size < 5) return null
        val season = parts[0].toIntOrNull() ?: return null
        val episode = parts[1].toIntOrNull() ?: return null
        val lang = parts[2].takeIf { it in DUB_LANGS } ?: "fr"
        val whole = parts[3] == "1"
        val title = parts.drop(4).joinToString("|")
        return VfWatchEntry(id, title, season, episode, lang, whole)
    }

    fun save(settings: Settings, entry: VfWatchEntry) {
        val lang = if (entry.lang in DUB_LANGS) entry.lang else "fr"
        val whole = if (entry.wholeSeries) "1" else "0"
        settings.set(key(entry.id), "${entry.season}|${entry.episode}|$lang|$whole|${entry.title}")
    }

    fun remove(settings: Settings, id: String) {
        settings.set(key(id), null)
    }
}

/** Dialogue « Pourquoi ce titre ? » : présente les raisons de recommandation. */
@Composable
internal fun WhyThisTitleDialog(
    visible: Boolean,
    detail: TitleDetail,
    reasons: List<WhyReason>,
    onDismiss: () -> Unit,
) {
    val colors = Ls.colors
    LsDialog(
        visible = visible,
        onDismiss = onDismiss,
        title = tx("Pourquoi ${detail.summary.title} ?", "Why ${detail.summary.title}?"),
        maxWidth = 540.dp,
    ) {
        detail.tagline?.takeIf { it.isNotBlank() }?.let {
            LsText("« $it »", style = Ls.type.body15.copy(fontWeight = FontWeight.Medium), color = colors.soft)
        }
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            for (r in reasons) {
                Column(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .background(colors.ink.copy(alpha = 0.08f))
                        .padding(12.dp),
                    verticalArrangement = Arrangement.spacedBy(3.dp),
                ) {
                    LsText(r.heading, style = Ls.type.cardMeta.copy(fontWeight = FontWeight.Bold), color = colors.text)
                    LsText(r.body, style = Ls.type.body15, color = colors.soft)
                }
            }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            LsButton(tx("Fermer", "Close"), onDismiss, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        }
    }
}

/** Dialogue « Prévenir quand la VF sort » : choix de la langue de doublage et de la portée. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun VfWatchDialog(
    visible: Boolean,
    title: TitleSummary,
    season: Int,
    episode: Int,
    current: VfWatchEntry?,
    onSave: (VfWatchEntry) -> Unit,
    onRemove: () -> Unit,
    onDismiss: () -> Unit,
) {
    val french = Strings.current.code != "en"
    var lang by remember(visible, current) { mutableStateOf(current?.lang ?: "fr") }
    var wholeSeries by remember(visible, current) { mutableStateOf(current?.wholeSeries ?: true) }
    val epCode = "S$season " + (if (french) "É" else "E") + episode

    LsDialog(
        visible = visible,
        onDismiss = onDismiss,
        title = tx("Rappel VF · ${title.title}", "Dub alert · ${title.title}"),
        maxWidth = 540.dp,
    ) {
        LsText(
            tx("On te prévient dès qu’une copie doublée apparaît pour $epCode.", "We will alert you as soon as a dubbed copy appears for $epCode."),
            style = Ls.type.body15,
            color = Ls.colors.muted,
        )
        VfWatchLangRow(lang = lang, french = french, onPick = { lang = it })
        VfWatchScopeRow(epCode = epCode, wholeSeries = wholeSeries, onPick = { wholeSeries = it })
        VfWatchFooter(
            active = current != null,
            onRemove = onRemove,
            onDismiss = onDismiss,
            onSave = { onSave(VfWatchEntry(title.id, title.title, season, episode, lang, wholeSeries)) },
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun VfWatchLangRow(lang: String, french: Boolean, onPick: (String) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        LsText(tx("Langue attendue", "Expected language"), style = Ls.type.cardMeta, color = Ls.colors.dim)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for (code in VfWatchStore.DUB_LANGS) {
                LsChip(text = VfWatchStore.dubName(code, french), selected = lang == code, onClick = { onPick(code) })
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun VfWatchScopeRow(epCode: String, wholeSeries: Boolean, onPick: (Boolean) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        LsText(tx("Portée", "Scope"), style = Ls.type.cardMeta, color = Ls.colors.dim)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            LsChip(tx("Cet épisode et les suivants", "This episode and next"), wholeSeries, { onPick(true) })
            LsChip(tx("Seulement $epCode", "Only $epCode"), !wholeSeries, { onPick(false) })
        }
    }
}

@Composable
private fun VfWatchFooter(active: Boolean, onRemove: () -> Unit, onDismiss: () -> Unit, onSave: () -> Unit) {
    Row(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.End),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (active) LsButton(tx("Désactiver", "Turn off"), onRemove, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        LsButton(tx("Annuler", "Cancel"), onDismiss, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        LsButton(tx("Activer l’alerte", "Enable alert"), onSave, kind = LsButtonKind.Primary, icon = LsIcons.BellOn, size = LsButtonSize.Small)
    }
}

/** Dialogue de confirmation pour masquer / réafficher un titre (ui/hidden.ts). */
@Composable
internal fun HideTitleConfirmDialog(
    visible: Boolean,
    title: String,
    hidden: Boolean,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
) {
    LsDialog(
        visible = visible,
        onDismiss = onDismiss,
        title = if (hidden) tx("Réafficher $title ?", "Unhide $title?") else tx("Masquer $title ?", "Hide $title?"),
        maxWidth = 480.dp,
    ) {
        LsText(
            if (hidden) {
                tx("Ce titre réapparaîtra sur l’accueil et dans tes recommandations.", "This title will appear again on Home and in your recommendations.")
            } else {
                tx("Ce titre ne sera plus proposé sur l’accueil. Tu pourras toujours le réafficher plus tard.", "This title will no longer be suggested on Home. You can always unhide it later.")
            },
            style = Ls.type.body15,
            color = Ls.colors.muted,
        )
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.End)) {
            LsButton(tx("Annuler", "Cancel"), onDismiss, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
            LsButton(
                if (hidden) tx("Réafficher", "Unhide") else tx("Masquer", "Hide"),
                onConfirm,
                kind = LsButtonKind.Primary,
                icon = if (hidden) LsIcons.Eye else LsIcons.EyeOff,
                size = LsButtonSize.Small,
            )
        }
    }
}
