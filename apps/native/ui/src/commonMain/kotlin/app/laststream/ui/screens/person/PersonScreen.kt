package app.laststream.ui.screens.person

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.FollowKind
import app.laststream.core.model.PersonDetail
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.FollowRepository
import app.laststream.core.repo.People
import app.laststream.ui.design.ContentRow
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsText
import app.laststream.ui.design.PosterCard
import app.laststream.ui.design.SkeletonRow
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.browse.RowsError
import app.laststream.ui.shell.LocalPageInsets
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/**
 * Source des fiches personnes de l'écran. Par défaut la démo locale ([DemoPeople]) : le branchement sur
 * `RealPersonSource` se fait par un `CompositionLocalProvider(LocalPeople provides …)` au-dessus de `App` (point
 * d'intégration de l'orchestrateur, comme `LocalAppGraph`).
 */
val LocalPeople = staticCompositionLocalOf<People> { DemoPeople }

/** Chargement de la fiche : en cours, chargée, ou en échec (« Réessayer » relance la requête). */
internal sealed interface PersonLoad {
    data object Loading : PersonLoad
    data class Done(val person: PersonDetail) : PersonLoad
    data object Failed : PersonLoad
}

/** Longueur au-delà de laquelle la biographie se replie. */
private const val BIO_FOLD = 380

/**
 * Fiche d'une personne (TMDB), comme la page web : en-tête puis une rangée par département (Interprète, Réalisation…).
 * Squelette pendant le chargement ; « Réessayer » si la fiche ne vient pas. Les titres ouvrent leur fiche.
 */
@Composable
fun PersonScreen(id: Int) {
    val people = LocalPeople.current
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val insets = LocalPageInsets.current
    val metrics = LocalLsMetrics.current
    val retry = remember { FocusRequester() }
    var attempt by remember { mutableIntStateOf(0) }
    var load by remember { mutableStateOf<PersonLoad>(PersonLoad.Loading) }
    LaunchedEffect(id, attempt) {
        load = PersonLoad.Loading
        load = try {
            PersonLoad.Done(people.person(id))
        } catch (e: CancellationException) {
            throw e
        } catch (e: Throwable) {
            PersonLoad.Failed
        }
    }
    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(top = insets.top + metrics.topbarHeight + 20.dp, bottom = insets.bottom + 96.dp),
    ) {
        when (val state = load) {
            PersonLoad.Loading -> item(key = "sk") { SkeletonRow() }
            PersonLoad.Failed -> item(key = "err") { RowsError(PersonText.loadError, Strings.current.retry, retry) { attempt++ } }
            is PersonLoad.Done -> {
                item(key = "head") { PersonHeader(state.person, graph.follows) }
                creditRowItems(creditRows(state.person.credits)) { nav.go(Route.Detail(it.type, it.id)) }
            }
        }
    }
}

/** Une rangée par département : affiches cliquables, espacées des précédentes. */
private fun LazyListScope.creditRowItems(rows: List<CreditRow>, onOpen: (TitleSummary) -> Unit) {
    rows.forEach { row ->
        item(key = "row-${row.department}") {
            ContentRow(
                row.titles,
                modifier = Modifier.padding(top = LocalLsMetrics.current.rowsGap),
                title = rowLabel(row.department),
            ) { _, title ->
                PosterCard(title.title, title.posterUrl, onClick = { onOpen(title) }, subtitle = title.year?.toString())
            }
        }
    }
}

/** En-tête de la fiche : photo, nom, dates et lieu, bouton Suivre, biographie repliable. */
@Composable
fun PersonHeader(person: PersonDetail, follows: FollowRepository) {
    val metrics = LocalLsMetrics.current
    val type = LocalLsType.current
    val colors = LocalLsColors.current
    Row(Modifier.padding(horizontal = metrics.gutter), horizontalArrangement = Arrangement.spacedBy(40.dp)) {
        LsImage(
            url = person.photoUrl,
            contentDescription = person.name,
            modifier = Modifier.width(220.dp).aspectRatio(2f / 3f).clip(RoundedCornerShape(metrics.cardRadius)),
        )
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            LsText(person.name, style = type.pageTitle)
            val life = lifeLine(person)
            if (life.isNotEmpty()) LsText(life, style = type.meta, color = colors.muted)
            PersonFollowButton(person, follows)
            PersonBiography(person.biography)
        }
    }
}

/**
 * Bouton Suivre / Ne plus suivre (suivi « personne »). Son état est lu au premier affichage ; il reste désactivé tant
 * qu'il est inconnu, et une écriture qui échoue ne change rien à l'affichage.
 */
@Composable
fun PersonFollowButton(person: PersonDetail, follows: FollowRepository) {
    val scope = rememberCoroutineScope()
    val personId = person.id.toString()
    var following by remember(person.id) { mutableStateOf<Boolean?>(null) }
    LaunchedEffect(person.id) {
        following = runCatching { follows.isFollowing(FollowKind.Person, personId) }.getOrNull()
    }
    LsButton(
        text = if (following == true) PersonText.unfollow else PersonText.follow,
        onClick = {
            val next = following != true
            scope.launch {
                runCatching { follows.setFollowing(FollowKind.Person, personId, person.name, next) }
                    .onSuccess { following = next }
            }
        },
        kind = LsButtonKind.Outline,
        enabled = following != null,
    )
}

/** Biographie : tronquée à [BIO_FOLD] caractères, avec un bouton pour la lire en entier (ou la replier). */
@Composable
private fun PersonBiography(text: String) {
    if (text.isEmpty()) return
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    var expanded by remember { mutableStateOf(false) }
    val folded = text.length > BIO_FOLD && !expanded
    LsText(
        if (folded) text.take(BIO_FOLD).trimEnd() + "…" else text,
        modifier = Modifier.widthIn(max = 640.dp),
        style = type.bodySmall,
        color = colors.muted,
    )
    if (text.length > BIO_FOLD) {
        LsButton(if (expanded) PersonText.readLess else PersonText.readMore, { expanded = !expanded }, kind = LsButtonKind.Ghost)
    }
}
