package app.laststream.ui.screens.discover

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.ExploreText
import app.laststream.core.i18n.InsightsText
import app.laststream.core.i18n.Strings
import app.laststream.core.model.CivilDate
import app.laststream.core.model.PersonPage
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsRoundButton
import app.laststream.ui.design.LsToastHost
import app.laststream.ui.design.rememberToastState
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.browse.SkeletonRows
import app.laststream.ui.screens.browse.TitleRow
import app.laststream.ui.shell.rememberFocusMemory

/** Âge révolu à la date [at]. */
fun ageAt(birth: CivilDate, at: CivilDate): Int =
    at.year - birth.year - if (at.month < birth.month || (at.month == birth.month && at.day < birth.day)) 1 else 0

/** Date longue (« 12 mars 1970 », « March 12, 1970 »). */
fun longDate(d: CivilDate, text: InsightsText): String {
    val month = text.monthLong(d.month - 1)
    return if (text.en) "$month ${d.day}, ${d.year}" else "${d.day} ${month.lowercase()} ${d.year}"
}

/** Ligne de naissance (et de décès) d'une personnalité, null sans date de naissance. */
fun lifeLine(p: PersonPage, today: CivilDate, explore: ExploreText, insights: InsightsText): String? {
    val birth = CivilDate.parse(p.birthday) ?: return null
    val death = CivilDate.parse(p.deathday)
    return if (death != null) {
        explore.bornDied(longDate(birth, insights), longDate(death, insights), ageAt(birth, death))
    } else {
        explore.born(longDate(birth, insights), ageAt(birth, today), p.gender == 1)
    }
}

/**
 * Fiche personnalité (web : `person.ts`) : bouton Retour, en-tête voilé plein cadre, portrait, rôles, naissance,
 * Suivre + liens externes, biographie dépliable, carte IA « En deux mots », statistiques, rangées de crédits,
 * galerie Photos avec visionneuse plein écran et filmographie complète filtrable.
 */
@Composable
fun PersonScreen(id: String) {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val load = rememberLoad(id) { graph.discovery.person(id) }
    val lang = if (Strings.current.code == "en") "en-US" else "fr-FR"
    val whyText by produceState<String?>(null, id, lang) {
        value = runCatching { graph.discovery.personWhy(id, lang) }.getOrNull()?.takeIf { it.isNotBlank() }
    }
    var photoIndex by remember(id) { mutableStateOf<Int?>(null) }
    val toast = rememberToastState()

    Box(Modifier.fillMaxSize()) {
        PersonPageContent(id, load, whyText, onOpenPhoto = { photoIndex = it }, onFailed = { toast.show(it) })
        PersonBackButton { nav.back() }
        val activePhoto = photoIndex
        val photos = load.value?.photos.orEmpty()
        if (activePhoto != null && photos.isNotEmpty()) {
            PersonPhotoLightbox(load.value?.name.orEmpty(), photos, activePhoto, { photoIndex = it }) { photoIndex = null }
        }
        LsToastHost(toast, Modifier.align(Alignment.BottomCenter))
    }
}

@Composable
private fun PersonBackButton(onBack: () -> Unit) {
    val metrics = LocalLsMetrics.current
    if (metrics.isTv) return
    LsRoundButton(
        LsIcons.Back,
        onBack,
        Strings.current.back,
        Modifier.padding(start = metrics.gutter, top = if (metrics.isMobile) 12.dp else 22.dp),
    )
}

@Composable
private fun PersonPageContent(
    id: String,
    load: Load<PersonPage>,
    whyText: String?,
    onOpenPhoto: (Int) -> Unit,
    onFailed: (String) -> Unit,
) {
    val nav = LocalNavigator.current
    val text = ExploreText.current
    val memory = rememberFocusMemory()
    var filmoFilter by remember(id) { mutableStateOf("all") }
    var filmoSort by remember(id) { mutableStateOf(FilmoSort.Recent) }
    var filmoLimit by remember(id) { mutableIntStateOf(FILMO_PAGE_SIZE) }
    PageColumn(fullBleed = true) {
        item(key = "person:head") {
            LoadGate(load, text.personFailed, Modifier.padding(top = 110.dp), skeleton = { Box(Modifier.padding(top = 110.dp)) { SkeletonRows(2) } }) { p ->
                Column {
                    PersonHeroHeader(p, whyText, onFailed)
                    PersonStatsRow(p)
                }
            }
        }
        load.value?.let { p ->
            personRows(p, text).forEach { row ->
                item(key = "row:${row.id}") { TitleRow(row, memory, { nav.go(Route.Detail(it.type, it.id)) }) }
            }
            if (p.photos.isNotEmpty()) item(key = "person:photos") { PersonPhotosRow(p.name, p.photos, onOpenPhoto) }
            personFilmographySection(
                entries = p.filmography,
                filter = filmoFilter,
                sort = filmoSort,
                limit = filmoLimit,
                onFilter = { filmoFilter = it; filmoLimit = FILMO_PAGE_SIZE },
                onSort = { filmoSort = it; filmoLimit = FILMO_PAGE_SIZE },
                onShowMore = { filmoLimit += FILMO_PAGE_SIZE },
                onOpenCredit = { nav.go(Route.Detail(it.title.type, it.title.id)) },
            )
        }
    }
}
