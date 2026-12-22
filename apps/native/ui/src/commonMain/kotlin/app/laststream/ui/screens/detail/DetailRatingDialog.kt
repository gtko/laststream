package app.laststream.ui.screens.detail

import app.laststream.ui.design.navLeaf
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.DiscoveryRepository
import app.laststream.core.repo.Settings
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsDialog
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsTag
import app.laststream.ui.design.LsText
import kotlin.math.floor
import kotlin.math.roundToInt

/** Note personnelle d'une fiche : demi-étoiles (0,5..5,0), avis court et réactions rapides (ui/rate.ts). */
data class DetailPersonalRating(
    val stars: Double? = null,
    val review: String = "",
    val reactions: Set<String> = emptySet(),
) {
    val isEmpty: Boolean get() = stars == null && review.isBlank() && reactions.isEmpty()
}

/** Définition d'une réaction rapide sur une fiche. */
data class DetailReactionDef(val key: String, val emoji: String, val fr: String, val en: String)

/** Logique pure et persistance locale (Settings) de la notation, de l'avis et des réactions. */
object DetailRatingStore {
    const val REVIEW_MAX_LEN = 280
    val HALF_STEPS: List<Double> = listOf(0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5, 5.0)
    val REACTIONS: List<DetailReactionDef> = listOf(
        DetailReactionDef("love", "♥", "Coup de cœur", "Loved it"),
        DetailReactionDef("rewatch", "↻", "À revoir", "Rewatch"),
        DetailReactionDef("emotional", "✦", "Émouvant", "Moving"),
        DetailReactionDef("funny", "☺", "Drôle", "Funny"),
        DetailReactionDef("gripping", "★", "Captivant", "Gripping"),
        DetailReactionDef("surprising", "⚡", "Surprenant", "Surprising"),
    )

    private fun keyPrefix(type: MediaType, id: String): String =
        "detail.rate.${if (type == MediaType.Series) "tv" else "movie"}.$id"

    /** Arrondit au demi-point dans 0,5..5,0 ; null si absent ou <= 0. */
    fun clampStars(value: Double?): Double? {
        if (value == null || !value.isFinite() || value <= 0.0) return null
        val snapped = (value * 2.0).roundToInt() / 2.0
        return snapped.coerceIn(0.5, 5.0)
    }

    /** Cliquer la même note la retire (comportement rate.ts). */
    fun toggleStar(current: Double?, picked: Double): Double? {
        val next = clampStars(picked) ?: return null
        return if (current == next) null else next
    }

    /** Représentation texte « ★★★★½ ». */
    fun starsText(value: Double): String {
        val v = clampStars(value) ?: return ""
        val full = floor(v).toInt()
        val half = if (v - full >= 0.5) "½" else ""
        return "★".repeat(full) + half
    }

    /** Note formatée « 4,5 / 5 » (FR) ou « 4.5 / 5 » (EN). */
    fun formatStars(value: Double, french: Boolean): String {
        val v = clampStars(value) ?: return ""
        val raw = if (v % 1.0 == 0.0) "${v.toInt()}" else v.toString()
        val num = if (french) raw.replace('.', ',') else raw
        return "$num / 5"
    }

    fun toggleReaction(current: Set<String>, key: String): Set<String> =
        if (key in current) current - key else current + key

    fun sanitizeReview(text: String): String = text.trim().take(REVIEW_MAX_LEN)

    fun reactionLabel(key: String, french: Boolean): String {
        val def = REACTIONS.firstOrNull { it.key == key } ?: return key
        return "${def.emoji} ${if (french) def.fr else def.en}"
    }

    fun load(settings: Settings, type: MediaType, id: String): DetailPersonalRating {
        val p = keyPrefix(type, id)
        val stars = clampStars(settings.get("$p.stars")?.toDoubleOrNull())
        val review = sanitizeReview(settings.get("$p.review").orEmpty())
        val validKeys = REACTIONS.mapTo(mutableSetOf()) { it.key }
        val reactions = settings.get("$p.react").orEmpty()
            .split(',').map { it.trim() }.filter { it in validKeys }.toSet()
        return DetailPersonalRating(stars, review, reactions)
    }

    fun save(settings: Settings, type: MediaType, id: String, rating: DetailPersonalRating) {
        val p = keyPrefix(type, id)
        val stars = clampStars(rating.stars)
        val review = sanitizeReview(rating.review)
        val validKeys = REACTIONS.mapTo(mutableSetOf()) { it.key }
        val reactions = rating.reactions.filter { it in validKeys }.sorted()
        settings.set("$p.stars", stars?.toString())
        settings.set("$p.review", review.takeIf { it.isNotEmpty() })
        settings.set("$p.react", reactions.takeIf { it.isNotEmpty() }?.joinToString(","))
    }

    /**
     * Note du compte (la même que sur le web) à l'ouverture de la fiche : elle remplace celle de l'appareil, sauf si un
     * envoi avait échoué, qui repart alors. Avis et réactions restent sur l'appareil.
     */
    suspend fun sync(settings: Settings, discovery: DiscoveryRepository, title: TitleSummary): DetailPersonalRating {
        val local = load(settings, title.type, title.id)
        if (settings.get(pendingKey(title)) != null) {
            send(settings, discovery, title, local.stars)
            return local
        }
        val remote = discovery.ratings().firstOrNull { it.type == title.type && it.id == title.id }?.rating
        val merged = local.copy(stars = clampStars(remote))
        if (merged != local) save(settings, title.type, title.id, merged)
        return merged
    }

    /** Envoie la note au compte ; vrai une fois reçue, sinon elle attend la prochaine ouverture de la fiche. */
    suspend fun send(settings: Settings, discovery: DiscoveryRepository, title: TitleSummary, stars: Double?): Boolean {
        settings.set(pendingKey(title), "1")
        val ok = discovery.setRating(title, clampStars(stars)).isSuccess
        if (ok) settings.set(pendingKey(title), null)
        return ok
    }

    private fun pendingKey(title: TitleSummary) = keyPrefix(title.type, title.id) + ".pending"
}

/** Bandeau « TA NOTE » sous les actions (parité Tauri `rate.ts`) : libellé, valeur, 5 étoiles et réactions. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun PersonalRatingStrip(rating: DetailPersonalRating, onOpen: () -> Unit, modifier: Modifier = Modifier) {
    val french = Strings.current.code != "en"
    val colors = Ls.colors
    val type = Ls.type
    val valueText = rating.stars?.let { DetailRatingStore.formatStars(it, french) } ?: tx("Noter ce titre", "Rate this title")
    Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(
            Modifier
                .clip(RoundedCornerShape(12.dp))
                .background(colors.ink.copy(alpha = 0.08f))
                .border(1.dp, colors.ink.copy(alpha = 0.12f), RoundedCornerShape(12.dp))
                .navLeaf()
                .clickable(role = Role.Button, onClick = onOpen)
                .padding(horizontal = 14.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                LsText(tx("Ta note", "Your rating"), style = type.eyebrow.copy(fontSize = 11.sp), color = colors.dim, uppercase = true, maxLines = 1)
                LsText(valueText, style = type.body15.copy(fontSize = 14.sp, fontWeight = FontWeight.SemiBold), color = if (rating.stars != null) colors.text else colors.soft, maxLines = 1)
            }
            RatingStarsPreview(rating.stars ?: 0.0)
        }
        if (rating.reactions.isNotEmpty()) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                for (key in rating.reactions) LsTag(DetailRatingStore.reactionLabel(key, french))
            }
        }
        if (rating.review.isNotBlank()) {
            LsText("« ${rating.review} »", style = type.cardMeta.copy(fontSize = 13.sp), color = colors.soft, maxLines = 2)
        }
    }
}

@Composable
private fun RatingStarsPreview(stars: Double) {
    val colors = Ls.colors
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
        for (i in 1..5) {
            val lit = stars >= i - 0.5
            val tint = when {
                stars >= i -> colors.accent
                lit -> colors.accent.copy(alpha = 0.55f)
                else -> colors.dim
            }
            LsIcon(if (lit) LsIcons.StarOn else LsIcons.Star, tint = tint, size = 18.dp)
        }
    }
}

/** Dialogue de notation 1-5 étoiles / demi-étoiles, réactions et avis court. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun DetailRatingDialog(
    visible: Boolean,
    title: String,
    initial: DetailPersonalRating,
    onSave: (DetailPersonalRating) -> Unit,
    onDismiss: () -> Unit,
) {
    val french = Strings.current.code != "en"
    var stars by remember(visible, initial) { mutableStateOf(initial.stars) }
    var review by remember(visible, initial) { mutableStateOf(initial.review) }
    var reactions by remember(visible, initial) { mutableStateOf(initial.reactions) }

    LsDialog(
        visible = visible,
        onDismiss = onDismiss,
        title = tx("Noter $title", "Rate $title"),
        maxWidth = 560.dp,
    ) {
        StarsPickerRow(stars = stars, french = french, onPick = { stars = DetailRatingStore.toggleStar(stars, it) })
        HalfStepsBar(stars = stars, french = french, onPick = { stars = DetailRatingStore.toggleStar(stars, it) })
        ReactionsPicker(reactions = reactions, french = french, onToggle = { reactions = DetailRatingStore.toggleReaction(reactions, it) })
        ReviewInputBox(review = review, onChange = { review = it.take(DetailRatingStore.REVIEW_MAX_LEN) })
        RatingDialogFooter(
            canClear = stars != null || review.isNotBlank() || reactions.isNotEmpty(),
            onClear = { stars = null; review = ""; reactions = emptySet() },
            onCancel = onDismiss,
            onConfirm = { onSave(DetailPersonalRating(stars, DetailRatingStore.sanitizeReview(review), reactions)) },
        )
    }
}

@Composable
private fun StarsPickerRow(stars: Double?, french: Boolean, onPick: (Double) -> Unit) {
    val colors = Ls.colors
    Row(
        Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            for (i in 1..5) {
                StarButton(index = i, stars = stars ?: 0.0, french = french, onPick = onPick)
            }
        }
        val text = stars?.let { DetailRatingStore.formatStars(it, french) } ?: tx("Pas encore noté", "Not rated yet")
        LsText(text, style = Ls.type.body15.copy(fontWeight = FontWeight.Bold), color = if (stars != null) colors.text else colors.dim)
    }
}

@Composable
private fun StarButton(index: Int, stars: Double, french: Boolean, onPick: (Double) -> Unit) {
    val colors = Ls.colors
    val full = stars >= index
    val half = !full && stars >= index - 0.5
    val lit = full || half
    val desc = starContentDesc(index, french)
    val tint = when {
        full -> colors.accent
        half -> colors.accent.copy(alpha = 0.55f)
        else -> colors.muted
    }
    Box(
        Modifier
            .size(40.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(if (lit) colors.accent.copy(alpha = 0.16f) else colors.ink.copy(alpha = 0.08f))
            .navLeaf()
            .clickable(role = Role.Button) { onPick(index.toDouble()) }
            .semantics { contentDescription = desc },
        contentAlignment = Alignment.Center,
    ) {
        LsIcon(if (lit) LsIcons.StarOn else LsIcons.Star, tint = tint, size = 22.dp)
    }
}

private fun starContentDesc(index: Int, french: Boolean): String {
    val unit = if (french) "étoile" else "star"
    return "$index $unit" + if (index > 1) "s" else ""
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun HalfStepsBar(stars: Double?, french: Boolean, onPick: (Double) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        LsText(tx("Demi-étoiles", "Half-star precision"), style = Ls.type.cardMeta, color = Ls.colors.dim)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            for (step in DetailRatingStore.HALF_STEPS) {
                val label = if (french) step.toString().replace('.', ',') else step.toString()
                LsChip(text = "$label ★", selected = stars == step, onClick = { onPick(step) })
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ReactionsPicker(reactions: Set<String>, french: Boolean, onToggle: (String) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        LsText(tx("Réactions", "Reactions"), style = Ls.type.cardMeta, color = Ls.colors.dim)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for (def in DetailRatingStore.REACTIONS) {
                LsChip(
                    text = DetailRatingStore.reactionLabel(def.key, french),
                    selected = def.key in reactions,
                    onClick = { onToggle(def.key) },
                )
            }
        }
    }
}

@Composable
private fun ReviewInputBox(review: String, onChange: (String) -> Unit) {
    val colors = Ls.colors
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            LsText(tx("Ton avis (optionnel)", "Your review (optional)"), style = Ls.type.cardMeta, color = colors.dim)
            LsText("${review.length}/${DetailRatingStore.REVIEW_MAX_LEN}", style = Ls.type.cardMeta, color = colors.dim)
        }
        Box(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 76.dp)
                .clip(RoundedCornerShape(12.dp))
                .background(colors.bg.copy(alpha = 0.7f))
                .border(1.dp, colors.line2, RoundedCornerShape(12.dp))
                .padding(12.dp),
        ) {
            if (review.isEmpty()) {
                LsText(tx("Un mot sur ce titre…", "Write a short thought…"), style = Ls.type.body15, color = colors.dim)
            }
            BasicTextField(
                value = review,
                onValueChange = onChange,
                modifier = Modifier.navLeaf().fillMaxWidth(),
                textStyle = Ls.type.body15.copy(color = colors.text),
                cursorBrush = SolidColor(colors.accent),
                maxLines = 4,
            )
        }
    }
}

@Composable
private fun RatingDialogFooter(canClear: Boolean, onClear: () -> Unit, onCancel: () -> Unit, onConfirm: () -> Unit) {
    Row(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.End),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (canClear) {
            LsButton(tx("Effacer", "Clear"), onClear, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        }
        LsButton(tx("Annuler", "Cancel"), onCancel, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        LsButton(tx("Enregistrer", "Save"), onConfirm, kind = LsButtonKind.Primary, size = LsButtonSize.Small)
    }
}
