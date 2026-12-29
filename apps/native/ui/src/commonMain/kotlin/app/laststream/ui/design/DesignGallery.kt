package app.laststream.ui.design

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.delete
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.unit.dp

/** Images de démonstration de la galerie (affiches et fonds par identifiant du catalogue factice) ; vides : replis. */
class GalleryArt(val poster: (Int) -> Painter? = { null }, val backdrop: (Int) -> Painter? = { null }) {
    companion object {
        val None = GalleryArt()
    }
}

/** Partie de la galerie à montrer (les tests en font des captures séparées). */
enum class GallerySection { All, Home, Rows, Controls, Search }

/** Titres factices du catalogue de démonstration (apps/site/guides-capture/mock-catalog.mjs). */
private val DemoTitles = listOf(
    1001 to "Les Gardiens du phare", 1002 to "Nuit polaire", 1003 to "Le Dernier Cartographe", 1004 to "Rivages de cendre",
    1005 to "L’Écho du désert", 1006 to "Le Chant des marées", 1007 to "Horizon vert", 1008 to "Les Clés de Sélène",
    1009 to "Petit Renard et la forêt", 1010 to "Kiko et le dragon de papier",
)

private val DemoMeta = listOf("Aventure · 2025 · ★ 7,6", "Thriller · 2024 · ★ 7,1", "Fantastique · 2025 · ★ 7,9", "Horreur · 2025 · ★ 6,9", "Western · 2024 · ★ 7,3")

/**
 * Galerie du design system : la une, les rangées (reprise, affiches, Top 10, vignettes), le rail ou la barre d'onglets,
 * les contrôles (boutons, pastilles, onglets, progression, squelettes, notification, dialogue), la recherche TV.
 * Sert de référence visuelle et de test de rendu (ui/src/desktopTest).
 *
 * @param focusFirstCard met le focus télécommande sur la première affiche (anneau et zoom visibles sur la capture).
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun DesignGallery(
    modifier: Modifier = Modifier,
    art: GalleryArt = GalleryArt.None,
    section: GallerySection = GallerySection.All,
    focusFirstCard: Boolean = false,
    railOpen: Boolean = false,
) {
    val metrics = LocalLsMetrics.current
    var current by remember { mutableStateOf("home") }
    val toast = rememberToastState()
    var dialog by remember { mutableStateOf(false) }
    val firstCard = remember { FocusRequester() }
    if (focusFirstCard) {
        LaunchedEffect(Unit) {
            // La carte est composée par la rangée paresseuse après ce premier passage : quelques essais.
            repeat(20) {
                val ok = runCatching { firstCard.requestFocus(androidx.compose.ui.focus.FocusDirection.Enter) }.getOrElse { false }
                if (ok) return@LaunchedEffect
                kotlinx.coroutines.delay(50)
            }
        }
    }
    Box(modifier.fillMaxSize()) {
        RailScaffold(rail = {
            Rail(
                RailEntries.main(social = false), current, { current = it },
                profileName = "Alex", profileColor = LocalLsColors.current.accent, onProfile = {}, forceOpen = railOpen,
            )
        }) {
            Column(
                Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = if (!metrics.isMobile) 64.dp else metrics.tabBarHeight + 24.dp),
            ) {
                if (section == GallerySection.All || section == GallerySection.Home) {
                    GalleryHero(art)
                    Spacer(Modifier.height(if (metrics.isMobile) 20.dp else 40.dp))
                }
                if (section == GallerySection.All || section == GallerySection.Home || section == GallerySection.Rows) {
                    if (section == GallerySection.Rows) {
                        LsText("Films", Modifier.padding(start = metrics.gutter, top = 72.dp, bottom = 32.dp), style = LocalLsType.current.pageTitle)
                    }
                    GalleryRows(art, firstCard, postersFirst = section == GallerySection.Rows)
                }
                if (section == GallerySection.All || section == GallerySection.Controls) GalleryControls(onToast = { toast.show("Ajouté à Ma liste", "Annuler") {} }, onDialog = { dialog = true })
                if (section == GallerySection.All || section == GallerySection.Search) GallerySearch()
            }
        }
        if (metrics.isMobile) {
            LsTabBar(TabBarEntries.default, current, { current = it }, Modifier.align(Alignment.BottomCenter), profileName = "Alex", profileColor = LocalLsColors.current.teal)
        }
        LsToastHost(toast, Modifier.align(Alignment.BottomCenter).padding(bottom = if (metrics.isMobile) metrics.tabBarHeight else 0.dp))
        LsDialog(dialog, { dialog = false }, title = "Sources") {
            LsText("Choisis la source de lecture. Les sources de ton foyer passent en premier.", color = LocalLsColors.current.muted)
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                LsButton("Lire", { dialog = false }, icon = LsIcons.Play)
                LsButton("Annuler", { dialog = false }, kind = LsButtonKind.Ghost)
            }
        }
    }
}

@Composable
private fun GalleryHero(art: GalleryArt) {
    var index by remember { mutableIntStateOf(0) }
    val slides = remember(art) {
        listOf(
            HeroSlide(
                key = "1001", title = "Les Gardiens du phare", eyebrow = "Tendance n°1 · Film",
                meta = listOf("2025", "Aventure · Fantastique", "1 h 58"), cert = "-12", score = "7,6", scoreValue = 7.6, scoreLabel = "Très bien",
                description = "Sur une île battue par les tempêtes, deux gardiens découvrent que le phare veille sur bien plus qu’une côte.",
                backdropPainter = art.backdrop(1001),
            ),
            HeroSlide(
                key = "1003", title = "Le Dernier Cartographe", eyebrow = "Nouveauté · Film",
                meta = listOf("2025", "Fantastique · Aventure", "2 h 11"), cert = "-16", score = "7,9", scoreValue = 7.9, scoreLabel = "Très bien",
                description = "Un cartographe part dessiner les terres qui n’existent sur aucune carte.",
                backdropPainter = art.backdrop(1003),
            ),
        )
    }
    Hero(
        slides[index % slides.size],
        dots = { HeroDots(8, index, { index = it }) },
    ) {
        HeroButtons(onPlay = {}, onInfo = {}, onTrailer = {}, trailerEnabled = false)
    }
}

@Composable
private fun GalleryRows(art: GalleryArt, firstCard: FocusRequester, postersFirst: Boolean) {
    val metrics = LocalLsMetrics.current
    Column(verticalArrangement = Arrangement.spacedBy(metrics.rowsGap)) {
        if (postersFirst) PosterRow(art, firstCard)
        ContentRow(DemoTitles.take(4), title = "Reprendre la lecture", key = { it.first }) { i, (id, name) ->
            ContinueCard(
                name, null, progress = listOf(0.35f, 0.7f, 0.12f, 0.5f)[i % 4], onClick = {},
                painter = art.backdrop(id) ?: art.poster(id), code = if (i % 2 == 0) "S1 E3 · « La lanterne »" else "04:15 · 35 %",
                left = "reste 8 min", isNew = if (i == 1) "Nouvel épisode" else null, onRemove = {}, onMore = {},
            )
        }
        if (!postersFirst) PosterRow(art, firstCard)
        ContentRow(DemoTitles.take(6), title = "Top 10 cette semaine", key = { it.first }) { i, (id, name) ->
            Top10Card(i + 1, name, null, onClick = {}, painter = art.poster(id))
        }
        ContentRow(DemoTitles.drop(4), title = "Nouveautés", key = { it.first }) { i, (id, name) ->
            LandscapeCard(name, null, onClick = {}, painter = art.backdrop(id) ?: art.poster(id), overlay = DemoMeta[i % DemoMeta.size], progress = if (i == 0) 0.4f else null)
        }
    }
}

@Composable
private fun PosterRow(art: GalleryArt, firstCard: FocusRequester) {
    ContentRow(DemoTitles, title = "Films populaires", key = { it.first }) { i, (id, name) ->
        PosterCard(
            name, null, onClick = {}, painter = art.poster(id), overlay = DemoMeta[i % DemoMeta.size],
            subtitle = "Film · " + (2024 + (i % 2)),
            modifier = if (i == 0) Modifier.focusRequester(firstCard) else Modifier,
            badge = if (i == 2) "+2" else null,
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun GalleryControls(onToast: () -> Unit, onDialog: () -> Unit) {
    val metrics = LocalLsMetrics.current
    val type = LocalLsType.current
    var chip by remember { mutableIntStateOf(0) }
    var tab by remember { mutableIntStateOf(0) }
    Column(
        Modifier.fillMaxWidth().padding(start = metrics.gutter, end = metrics.gutter, top = 48.dp),
        verticalArrangement = Arrangement.spacedBy(22.dp),
    ) {
        LsText("Composants", style = type.pageTitle)
        LsTabs(listOf("Tout", "Films", "Séries", "Documentaires"), tab, { tab = it })
        FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            LsButton("Lecture", {}, icon = LsIcons.Play)
            LsButton("Bande-annonce", {}, kind = LsButtonKind.Ghost, icon = LsIcons.Play, enabled = false)
            LsButton("Plus d’infos", {}, kind = LsButtonKind.Ghost, icon = LsIcons.Info)
            LsButton("Notification", onToast, kind = LsButtonKind.Outline, size = LsButtonSize.Small)
            LsButton("Dialogue", onDialog, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            listOf("À regarder plus tard", "Ma bibliothèque", "Vus").forEachIndexed { i, s ->
                LsChip(s, chip == i, { chip = i }, count = if (i == 1) "6" else null)
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            LsRoundButton(LsIcons.Back, {}, "Retour")
            LsRoundButton(LsIcons.Share, {}, "Partager")
            LsRoundButton(LsIcons.Sound, {}, "Son", selected = true)
            LsIconButton(LsIcons.Search, {}, "Rechercher")
            LsEyebrow("Tendance n°1 · Film")
            LsTag("VF")
            LsScore("7,6", "Très bien", 7.6)
            LsBadge("+2")
        }
        Column(Modifier.widthIn(max = 420.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            LsProgressBar(0.35f)
            LsProgressBar(0.7f, rounded = true, track = LocalLsColors.current.line2)
        }
        SkeletonRow(startPadding = 0.dp, count = if (metrics.isMobile) 2 else 5)
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Brand()
            LogoMark(size = 44.dp)
            listOf(LsIcons.Home, LsIcons.Search, LsIcons.Dice, LsIcons.Layers, LsIcons.Film, LsIcons.Star, LsIcons.Tv, LsIcons.Compass, LsIcons.List, LsIcons.Download, LsIcons.Gear)
                .take(if (metrics.isMobile) 4 else 11)
                .forEach { LsIcon(it, tint = LocalLsColors.current.muted) }
        }
    }
}

@Composable
private fun GallerySearch() {
    val metrics = LocalLsMetrics.current
    val query = rememberTextFieldState("gard")
    Row(
        Modifier.fillMaxWidth().padding(start = metrics.gutter, end = metrics.gutter, top = 48.dp),
        horizontalArrangement = Arrangement.spacedBy(32.dp),
    ) {
        Column(Modifier.width(if (metrics.isMobile) 340.dp else 360.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            LsSearchField(query, readOnly = true)
            OnScreenKeyboard(
                onChar = { c -> query.edit { append(c) } },
                onBackspace = { query.edit { if (length > 0) delete(length - 1, length) } },
                onClear = { query.clearText() },
                onPhone = {}, onVoice = {},
            )
        }
        if (!metrics.isMobile) {
            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                LsText("Meilleur résultat", style = LocalLsType.current.rowTitle)
                Box(Modifier.width(200.dp)) { LsSkeleton(Modifier.fillMaxWidth().height(300.dp)) }
                LsText("Clavier à l’écran de la recherche TV.", color = Color.Unspecified)
            }
        }
    }
}
