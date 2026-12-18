package app.laststream.ui.screens.player

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsText
import app.laststream.ui.screens.detail.tx

/** Catégories de scènes sensibles filtrables (`SensitiveCategory` dans `apps/web/src/data/sensitivePrefs.ts`). */
enum class SensitiveCategory { Violence, Nudity, Gore, Drugs, Flashing }

/** Niveau de filtrage selon le profil (enfant -> Strict, adulte -> Off ou choix manuel). */
enum class SensitiveLevel(val minSeverity: Int) {
    Off(Int.MAX_VALUE),
    Mild(3),
    Moderate(2),
    Strict(1),
    ;

    companion object {
        fun defaultForProfile(isKid: Boolean): SensitiveLevel = if (isKid) Strict else Off
    }
}

/** Action appliquée sur une scène sensible détectée. */
enum class SensitiveAction { None, Blur, Skip }

/** Segment temporel marqué comme sensible (gravité 1 = léger, 2 = modéré, 3 = fort). */
data class SensitiveSegment(
    val startSec: Double,
    val endSec: Double,
    val category: SensitiveCategory,
    val severity: Int = 2,
)

/** Décision du filtre à un instant donné (`Decision` dans `apps/web/src/sensitive/decide.ts`). */
data class SensitiveDecision(
    val hidden: Boolean,
    val action: SensitiveAction,
    val reasons: List<SensitiveCategory> = emptyList(),
    val skipToSec: Double? = null,
) {
    companion object {
        val Clear = SensitiveDecision(hidden = false, action = SensitiveAction.None)
    }
}

/**
 * Porte temporelle anti-clignotement (port exact de `SceneGate` dans `apps/web/src/sensitive/decide.ts`) :
 * le masquage tombe dès la première détection puis reste maintenu [HOLD_MS] après la dernière image signalée.
 */
class SceneGate(private val holdMs: Long = HOLD_MS) {
    private var untilMs: Long = 0L
    private var reasons: List<SensitiveCategory> = emptyList()

    fun push(hits: List<SensitiveCategory>, nowMs: Long): SensitiveDecision {
        if (hits.isNotEmpty()) {
            val keepPrevious = isHidden(nowMs - 1L)
            untilMs = nowMs + holdMs
            reasons = ((if (keepPrevious) reasons else emptyList()) + hits).distinct()
        }
        return state(nowMs)
    }

    fun state(nowMs: Long): SensitiveDecision {
        val hidden = isHidden(nowMs)
        if (!hidden) reasons = emptyList()
        return SensitiveDecision(
            hidden = hidden,
            action = if (hidden) SensitiveAction.Blur else SensitiveAction.None,
            reasons = if (hidden) reasons else emptyList(),
        )
    }

    fun reset() {
        untilMs = 0L
        reasons = emptyList()
    }

    private fun isHidden(nowMs: Long): Boolean = nowMs < untilMs

    companion object {
        const val HOLD_MS: Long = 2000L
    }
}

/**
 * Logique pure du filtre de scènes sensibles : évalue la position courante par rapport aux segments
 * et au niveau du profil (saut ou floutage).
 */
object SensitiveSceneFilter {
    fun evaluate(
        positionSec: Double,
        segments: List<SensitiveSegment>,
        level: SensitiveLevel,
        enabledCategories: Set<SensitiveCategory> = SensitiveCategory.entries.toSet(),
        preferSkip: Boolean = false,
    ): SensitiveDecision {
        if (level == SensitiveLevel.Off || !positionSec.isFinite() || segments.isEmpty()) {
            return SensitiveDecision.Clear
        }
        val active = segments.filter { seg ->
            seg.category in enabledCategories &&
                seg.severity >= level.minSeverity &&
                positionSec >= seg.startSec &&
                positionSec < seg.endSec
        }
        if (active.isEmpty()) return SensitiveDecision.Clear
        val reasons = active.map { it.category }.distinct()
        val maxEnd = active.maxOf { it.endSec }
        return SensitiveDecision(
            hidden = true,
            action = if (preferSkip) SensitiveAction.Skip else SensitiveAction.Blur,
            reasons = reasons,
            skipToSec = maxEnd,
        )
    }

    fun categoryLabel(category: SensitiveCategory, french: Boolean = true): String {
        val (fr, en) = when (category) {
            SensitiveCategory.Violence -> "Violence" to "Violence"
            SensitiveCategory.Nudity -> "Nudité" to "Nudity"
            SensitiveCategory.Gore -> "Images choquantes" to "Graphic content"
            SensitiveCategory.Drugs -> "Drogues" to "Drugs"
            SensitiveCategory.Flashing -> "Flashs lumineux" to "Flashing lights"
        }
        return if (french) fr else en
    }
}

/**
 * Voile discret et bandeau supérieur lorsque le filtre de scènes sensibles masque la vidéo.
 * Propose de passer la scène ou d'afficher malgré tout pour ce passage.
 */
@Composable
internal fun SensitiveSceneBanner(
    decision: SensitiveDecision,
    onSkip: (() -> Unit)? = null,
    onRevealOnce: (() -> Unit)? = null,
    modifier: Modifier = Modifier,
) {
    AnimatedVisibility(
        visible = decision.hidden,
        modifier = modifier.fillMaxSize(),
        enter = fadeIn(),
        exit = fadeOut(),
    ) {
        Box(
            Modifier
                .testTag("sensitive-scene-overlay")
                .fillMaxSize()
                .background(Color(0xEB0B0912)),
        ) {
            SensitiveBannerBar(
                decision = decision,
                onSkip = onSkip,
                onRevealOnce = onRevealOnce,
                modifier = Modifier.align(Alignment.TopCenter).padding(top = 76.dp, start = 20.dp, end = 20.dp),
            )
        }
    }
}

@Composable
private fun SensitiveBannerBar(
    decision: SensitiveDecision,
    onSkip: (() -> Unit)?,
    onRevealOnce: (() -> Unit)?,
    modifier: Modifier = Modifier,
) {
    val colors = Ls.colors
    val french = tx("fr", "en") == "fr"
    val labels = decision.reasons.joinToString(" · ") { SensitiveSceneFilter.categoryLabel(it, french) }
    val title = if (labels.isNotBlank()) {
        tx("Scène masquée · $labels", "Scene hidden · $labels")
    } else {
        tx("Scène sensible masquée", "Sensitive scene hidden")
    }
    Row(
        modifier
            .clip(RoundedCornerShape(14.dp))
            .background(Color(0xF2151220))
            .border(1.dp, colors.line2, RoundedCornerShape(14.dp))
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        LsIcon(LsIcons.Info, tint = colors.accent, size = 18.dp)
        LsText(title, style = Ls.type.body15.copy(fontSize = 13.5.sp, fontWeight = FontWeight.Bold), color = colors.text, maxLines = 1)
        if (onSkip != null && decision.skipToSec != null) LsButton(tx("Passer", "Skip"), onSkip, size = LsButtonSize.Small)
        if (onRevealOnce != null) LsButton(tx("Afficher", "Show"), onRevealOnce, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
    }
}
