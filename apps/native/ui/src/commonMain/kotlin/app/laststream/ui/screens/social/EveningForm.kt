package app.laststream.ui.screens.social

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.SocialStrings
import app.laststream.core.model.Friend
import app.laststream.core.model.NewEvening
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsDialog
import app.laststream.ui.design.LsText
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.nav.LocalAppGraph
import kotlinx.coroutines.launch

/** Jours proposés dans le formulaire (aujourd'hui et les 13 suivants). */
const val EVENING_DAYS = 14

/** Heure par défaut d'une soirée : 21 h (data/eveningForm.ts `defaultStart`). */
const val EVENING_DEFAULT_MIN = 21 * 60

/** Pas du réglage de l'heure. */
const val EVENING_STEP_MIN = 15

/** Titre d'une soirée : 80 caractères au plus (`TITLE_MAX`). */
const val EVENING_TITLE_MAX = 80

/** Invités au plus (`MAX_GUESTS`). */
const val EVENING_MAX_GUESTS = 19

/** Problème du formulaire : titre vide ou heure passée. */
enum class EveningProblem { NoTitle, Past, Failed }

/**
 * Saisie de la feuille : jour (0 = aujourd'hui), heure (minutes), répétition (0 une fois, 1 chaque semaine, 2 toutes les
 * 2 semaines), invités, envoi en cours et problème affiché.
 */
@androidx.compose.runtime.Stable
class EveningWhen {
    var day by mutableIntStateOf(0)
    var minute by mutableIntStateOf(EVENING_DEFAULT_MIN)
    var repeat by mutableIntStateOf(0)
    var picked by mutableStateOf(setOf<String>())
    var busy by mutableStateOf(false)
    var problem by mutableStateOf<EveningProblem?>(null)

    /** Coche ou décoche un invité (19 au plus). */
    fun toggle(pid: String) {
        picked = when {
            pid in picked -> picked - pid
            picked.size < EVENING_MAX_GUESTS -> picked + pid
            else -> picked
        }
    }

    /** Soirée à créer à partir du titre saisi, ou null (et [problem] renseigné) si la saisie est refusée. */
    fun draft(rawTitle: String, now: Long, offsetMin: Int, zone: String): NewEvening? {
        val name = rawTitle.trim().take(EVENING_TITLE_MAX)
        val at = eveningStart(now, offsetMin, day, minute)
        problem = when {
            name.isEmpty() -> EveningProblem.NoTitle
            at <= now -> EveningProblem.Past
            else -> null
        }
        return if (problem == null) NewEvening(name, at, zone, picked.toList(), repeat.takeIf { it > 0 }) else null
    }
}

/** Instant (ms) du début : jour local [dayOffset] après celui de [now], à [minuteOfDay] minutes, pour un décalage donné. */
fun eveningStart(now: Long, offsetMin: Int, dayOffset: Int, minuteOfDay: Int): Long {
    val (dayStart, _) = localDayBounds(now, offsetMin)
    return dayStart + dayOffset * 86_400_000L + minuteOfDay * 60_000L
}

/** Heure suivante ou précédente, bornée à la journée. */
fun stepMinute(minuteOfDay: Int, delta: Int): Int = (minuteOfDay + delta).coerceIn(0, 24 * 60 - EVENING_STEP_MIN)

/**
 * Feuille « Planifier une soirée » (eveningForm.ts) : titre, jour (Ce soir, Demain, puis les jours suivants), heure réglée
 * par pas de 15 min, répétition (Une fois, Chaque semaine, Toutes les 2 semaines), invités (amis et foyer, 19 au plus).
 * Un seul envoi à la fois ; l'heure passée est refusée.
 */
@Composable
fun EveningFormDialog(visible: Boolean, friends: List<Friend>, onDismiss: () -> Unit, onPlanned: () -> Unit) {
    val s = SocialStrings.current
    val graph = LocalAppGraph.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val scope = rememberCoroutineScope()
    val title = rememberTextFieldState()
    val w = remember(visible) { EveningWhen() }
    val now = nowMs()
    val off = offsetAt(now)
    val submit = {
        val draft = w.draft(title.text.toString(), nowMs(), off, localZoneId())
        if (draft != null && !w.busy) {
            w.busy = true
            scope.launch {
                graph.social.evenings.createEvening(draft).onSuccess { onPlanned() }.onFailure { w.problem = EveningProblem.Failed }
                w.busy = false
            }
        }
        Unit
    }
    LsDialog(visible, onDismiss, title = s.planEvening, maxWidth = 620.dp) {
        Column(Modifier.fillMaxWidth().heightIn(max = 620.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            FormField(s.titleLabel) { SocialField(title, s.titlePlaceholder, Modifier.fillMaxWidth(), invalid = w.problem == EveningProblem.NoTitle) }
            WhenFields(w, now, off)
            GuestsField(friends, w)
            LsText(s.roomOpensWindow, style = type.bodySmall, color = colors.dim)
            w.problem?.let { LsText(problemText(it, s), style = type.bodySmall, color = colors.dangerText) }
            Row(Modifier.fillMaxWidth().padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.End)) {
                LsButton(s.cancel, onDismiss, kind = LsButtonKind.Ghost)
                LsButton(s.plan, submit, enabled = !w.busy)
            }
        }
    }
}

/** Message d'un problème du formulaire. */
fun problemText(p: EveningProblem, s: SocialStrings): String = when (p) {
    EveningProblem.NoTitle -> s.titlePlaceholder
    EveningProblem.Past, EveningProblem.Failed -> s.errGeneric
}

/** Invités : amis et foyer à cocher avec leur avatar (comme « Avec qui ? » du web). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun GuestsField(friends: List<Friend>, w: EveningWhen) {
    val s = SocialStrings.current
    val count = if (w.picked.isNotEmpty()) " · ${w.picked.size}" else ""
    FormField(s.guests + count) {
        if (friends.isEmpty()) LsText(s.noOneToInvite, style = LocalLsType.current.bodySmall, color = LocalLsColors.current.dim)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            friends.forEach { f -> GuestPickChip(f, f.pid in w.picked) { w.toggle(f.pid) } }
        }
    }
}

@Composable
private fun GuestPickChip(f: Friend, selected: Boolean, onClick: () -> Unit) {
    val colors = LocalLsColors.current
    val interaction = rememberLsInteraction()
    val shape = RoundedCornerShape(999.dp)
    val bg = if (selected) colors.primary else colors.surface2
    val fg = if (selected) colors.onPrimary else colors.text
    val border = if (selected) colors.primary else colors.line
    Row(
        Modifier.clip(shape).background(bg).border(1.dp, border, shape)
            .lsClickable(interaction, onClick, label = f.displayName)
            .padding(start = 6.dp, end = 12.dp, top = 5.dp, bottom = 5.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        FriendAvatar(f.displayName, f.avatarColor, 24.dp, avatar = f.avatar)
        LsText(f.displayName, style = LocalLsType.current.chip, color = fg, maxLines = 1)
    }
}

/** Jour, heure et répétition de la soirée. */
@Composable
private fun WhenFields(w: EveningWhen, now: Long, off: Int) {
    val s = SocialStrings.current
    val type = LocalLsType.current
    FormField(s.dateLabel) {
        LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            items((0 until EVENING_DAYS).toList()) { d ->
                LsChip(dayLabel(eveningStart(now, off, d, w.minute), now, off, s), w.day == d, { w.day = d })
            }
        }
    }
    FormField(s.timeLabel) {
        Row(horizontalArrangement = Arrangement.spacedBy(FormGap), verticalAlignment = Alignment.CenterVertically) {
            LsButton("−", { w.minute = stepMinute(w.minute, -EVENING_STEP_MIN) }, kind = LsButtonKind.Ghost, contentDescription = "-15 min")
            LsText(timeLabel(eveningStart(now, off, w.day, w.minute), off, s.isEnglish), style = type.rowTitle.copy(fontSize = 24.sp))
            LsButton("+", { w.minute = stepMinute(w.minute, EVENING_STEP_MIN) }, kind = LsButtonKind.Ghost, contentDescription = "+15 min")
        }
    }
    FormField(s.repeat) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf(s.once, s.everyWeek, s.everyOtherWeek).forEachIndexed { i, label -> LsChip(label, w.repeat == i, { w.repeat = i }) }
        }
    }
}
