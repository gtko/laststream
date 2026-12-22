package app.laststream.ui.screens.detail

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import app.laststream.core.i18n.Strings
import app.laststream.core.model.CastMember
import app.laststream.core.model.Episode
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.StreamSource
import app.laststream.core.model.TitleDetail
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.TitleRatings
import app.laststream.ui.design.ContentRow
import app.laststream.ui.design.FocusableCard
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsDialog
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsLayout
import app.laststream.ui.design.LsPlayerIcons
import app.laststream.ui.design.LsProgressBar
import app.laststream.ui.design.LsSkeleton
import app.laststream.ui.design.LsText
import app.laststream.ui.design.PosterCard
import app.laststream.ui.design.navLeaf
import app.laststream.ui.design.rememberShimmer
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.player.SourceChoice
import app.laststream.ui.screens.player.SourceRow
import app.laststream.ui.screens.settings.rememberAppPreferences

/** Épisodes (`#f-p-eps`) : pastilles des saisons, heure de fin de saison, rangée d'épisodes avec progression et « vu ». */
@Composable
internal fun EpisodesSection(
    detail: TitleDetail,
    season: Int?,
    onSeason: (Int) -> Unit,
    episodes: List<Episode>?,
    target: PlayTarget,
    now: Long,
    onPlay: (Episode) -> Unit,
    watch: EpisodeWatch,
) {
    val metrics = Ls.metrics
    val s = Strings.current
    val french = s.code != "en"
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        SectionTitle(s.episodes)
        val seasons = DetailModel.orderedSeasons(detail.seasons)
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = metrics.gutter, vertical = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            for (se in seasons) {
                LsChip(if (se.number == 0) tx("Bonus", "Extras") else s.seasonNumber(se.number), se.number == season, { onSeason(se.number) })
            }
        }
        if (episodes != null) {
            val (lens, first) = DetailModel.remainingEpisodes(episodes, today(now), detail.runtimeMin)
            val ends = EndTime.seasonEndsText(lens, first, now, utcOffsetMinutes(now), french)
            if (ends.isNotBlank()) {
                LsText(ends, Modifier.padding(horizontal = metrics.gutter), style = Ls.type.body15.copy(fontSize = 14.sp), color = Ls.colors.muted)
            }
        }
        val width = if (metrics.isMobile) 270.dp else 360.dp
        if (episodes == null) {
            val shimmer = rememberShimmer()
            Row(Modifier.padding(start = metrics.gutter, top = 14.dp, bottom = 24.dp), horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                repeat(3) { LsSkeleton(Modifier.width(width).aspectRatio(16f / 9f), shimmer = shimmer) }
            }
        } else if (episodes.isEmpty()) {
            LsText(tx("Aucun épisode pour cette saison.", "No episodes for this season."), Modifier.padding(horizontal = metrics.gutter), style = Ls.type.body15, color = Ls.colors.dim)
        } else {
            val next = DetailModel.nextEpisode(episodes, target)
            WatchBar(watch)
            val hide = rememberAppPreferences().options.hideSpoilers.on
            var revealed by remember(season) { mutableStateOf(false) }
            val spoilers = hide && !revealed
            if (spoilers && episodes.any { !watch.isWatched(it) }) {
                LsButton(tx("Révéler les épisodes non vus", "Reveal unwatched episodes"), { revealed = true }, Modifier.padding(horizontal = metrics.gutter), kind = LsButtonKind.Ghost)
            }
            ContentRow(episodes, key = { "${it.season}:${it.number}" }, itemSpacing = 20.dp, grow = 1.03f) { _, e ->
                val epEnds = if (watch.isWatched(e)) "" else EndTime.episodeEndsText(e.runtimeMin ?: detail.runtimeMin, e.positionSec, now, utcOffsetMinutes(now), french)
                EpisodeCard(DetailModel.shownEpisode(e, watch.isWatched(e), spoilers), e.number == next, width, french, epEnds, { watch.onToggle(e) }) { onPlay(e) }
            }
        }
    }
}

/** Carte d'épisode (`.ep`) : image 16:9 (numéro si absente), barre de progression, pastille « vu », « À suivre ». */
@Composable
private fun EpisodeCard(e: Episode, isNext: Boolean, width: androidx.compose.ui.unit.Dp, french: Boolean, endsText: String = "", onToggleWatched: () -> Unit, onClick: () -> Unit) {
    val colors = Ls.colors
    val type = Ls.type
    FocusableCard(onClick, Modifier.width(width), grow = 1.03f, onLongClick = onToggleWatched, contentDescription = e.title) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Box(
                Modifier.fillMaxWidth().aspectRatio(16f / 9f)
                    .then(if (isNext && !active) Modifier.border(2.dp, colors.accent, RoundedCornerShape(12.dp)) else Modifier)
                    .cardMedia(12.dp),
            ) {
                LsImage(e.stillUrl, null, Modifier.matchParentSize(), fallback = {
                    LsText(
                        e.number.toString(), Modifier.align(Alignment.Center),
                        style = type.heroTitle.copy(fontSize = 34.sp, letterSpacing = 0.02.em), color = colors.ink.copy(alpha = 0.92f),
                    )
                })
                val p = e.progress
                if (!e.watched && p != null && p > 0f) {
                    LsProgressBar(p, Modifier.align(Alignment.BottomStart).zIndex(2f), track = colors.ink.copy(alpha = 0.22f))
                }
                EpisodeWatchedBadge(e, Modifier.align(Alignment.TopEnd).padding(10.dp), onToggleWatched)
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                LsText(
                    "${e.number}. ${e.title}", Modifier.weight(1f, fill = false),
                    style = type.body15.copy(fontSize = 16.sp, fontWeight = FontWeight.Bold, lineHeight = 1.3.em),
                    color = if (e.watched) colors.dim else colors.text, maxLines = 1,
                )
                if (isNext) {
                    LsText(
                        tx("À suivre", "Up next"),
                        Modifier.clip(RoundedCornerShape(5.dp)).background(colors.accent).padding(horizontal = 7.dp, vertical = 2.dp),
                        style = type.contLeft.copy(fontSize = 11.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.04.em),
                        color = colors.onAccent, maxLines = 1, uppercase = true,
                    )
                }
            }
            val meta = listOf(DetailModel.fillerLabel(e, french), DetailModel.episodeMeta(e, french), endsText).filter { it.isNotBlank() }.joinToString(" · ")
            if (meta.isNotEmpty()) LsText(meta, style = type.cardMeta, color = colors.dim, maxLines = 1)
            e.overview?.takeIf { it.isNotBlank() }?.let {
                LsText(it, style = type.body15.copy(fontSize = 14.sp, lineHeight = 1.5.em), color = colors.muted, maxLines = 2)
            }
        }
    }
}

@Composable
private fun EpisodeWatchedBadge(e: Episode, modifier: Modifier, onToggle: () -> Unit) {
    val colors = Ls.colors
    val toggleDesc = if (e.watched) "${DetailStrings.markUnwatched} · ${e.title}" else "${DetailStrings.markWatched} · ${e.title}"
    val tv = Ls.metrics.isTv
    // Télécommande : OK maintenu sur la carte coche l'épisode ; la pastille ne montre que ceux déjà vus.
    if (tv && !e.watched) return
    Box(
        modifier
            .size(34.dp)
            .clip(CircleShape)
            .background(if (e.watched) colors.accent else colors.bg.copy(alpha = 0.72f))
            .then(if (tv) Modifier else Modifier.navLeaf().clickable(onClick = onToggle)),
        contentAlignment = Alignment.Center,
    ) {
        LsIcon(LsPlayerIcons.Check, tint = if (e.watched) colors.onAccent else colors.text, size = 16.dp, contentDescription = toggleDesc)
    }
}

/** Casting (`.cast-row`) : photo ronde (initiales sans photo), nom et rôle. */
@Composable
internal fun CastSection(cast: List<CastMember>) {
    val metrics = Ls.metrics
    val colors = Ls.colors
    val type = Ls.type
    val photo = if (metrics.isMobile) 96.dp else 120.dp
    val nav = LocalNavigator.current
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        SectionTitle(Strings.current.cast)
        ContentRow(cast, key = { it.id }, itemSpacing = 22.dp, grow = 1.05f) { _, p ->
            // Ouvre la page de la personne (id TMDB).
            FocusableCard({ nav.go(Route.Person(p.id)) }, Modifier.width(if (metrics.isMobile) 110.dp else 140.dp), grow = 1.05f, contentDescription = p.name) {
                Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Box(Modifier.size(photo).cardMedia(photo / 2)) {
                        LsImage(p.photoUrl, p.name, Modifier.matchParentSize(), fallback = {
                            LsText(DetailModel.initials(p.name), Modifier.align(Alignment.Center), style = type.rowTitle.copy(fontSize = 30.sp), color = colors.muted)
                        })
                    }
                    Spacer(Modifier.size(4.dp))
                    LsText(p.name, style = type.body15.copy(fontWeight = FontWeight.Bold, lineHeight = 1.25.em), color = colors.text, maxLines = 2, align = TextAlign.Center)
                    p.character?.takeIf { it.isNotBlank() }?.let {
                        LsText(it, style = type.cardMeta.copy(lineHeight = 1.3.em), color = colors.dim, maxLines = 2, align = TextAlign.Center)
                    }
                }
            }
        }
    }
}

/** Titres similaires (`.f-posters`) : rangée d'affiches. */
@Composable
internal fun SimilarSection(items: List<TitleSummary>, onOpen: (TitleSummary) -> Unit) {
    val metrics = Ls.metrics
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        SectionTitle(Strings.current.similarTitles)
        ContentRow(items, key = { it.type.name + it.id }, itemSpacing = 20.dp) { _, it ->
            PosterCard(it.title, it.posterUrl, { onOpen(it) }, width = if (metrics.isMobile) 140.dp else 200.dp, subtitle = it.year?.toString())
        }
    }
}

/** Infos (`.f-infos-wrap`) : synopsis complet et générique à gauche, détails et notes externes à droite. */
@Composable
internal fun InfosSection(detail: TitleDetail, ratings: TitleRatings? = null) {
    val metrics = Ls.metrics
    val colors = Ls.colors
    val type = Ls.type
    val s = Strings.current
    val french = s.code != "en"
    val t = detail.summary
    val series = t.type == MediaType.Series
    val credits = buildList {
        if (detail.directors.isNotEmpty()) add((if (series) s.created else s.directing) to detail.directors.joinToString(", "))
        if (detail.cast.isNotEmpty()) add(tx("Avec", "With") to detail.cast.take(6).joinToString(", ") { it.name })
    }
    val rows = buildList {
        s.status(detail.status)?.let { add(tx("Statut", "Status") to it) }
        detail.releaseDate?.let { add((if (series) tx("Première diffusion", "First aired") else tx("Sortie", "Release")) to DetailModel.shortDate(it, french)) }
        if (detail.genres.isNotEmpty()) add(s.genres to detail.genres.joinToString(", "))
        detail.runtimeMin?.takeIf { it > 0 }?.let { add(s.duration to EndTime.formatMinutes(it, french)) }
        if (series) detail.seasons.count { it.number > 0 }.takeIf { it > 0 }?.let { add(s.season to s.seasonCount(it)) }
    }
    val sub = type.rowTitle.copy(fontSize = 18.sp)
    val left = @Composable { m: Modifier ->
        Column(m, verticalArrangement = Arrangement.spacedBy(12.dp)) {
            LsText(s.synopsis, style = sub)
            detail.tagline?.takeIf { it.isNotBlank() }?.let { LsText(it, style = type.body15.copy(fontStyle = androidx.compose.ui.text.font.FontStyle.Italic), color = colors.soft) }
            LsText(t.overview?.takeIf { it.isNotBlank() } ?: tx("Pas de synopsis disponible.", "No synopsis available."), style = type.body15.copy(fontSize = 17.sp, lineHeight = 1.7.em, fontWeight = FontWeight.Normal), color = colors.muted)
            if (credits.isNotEmpty()) {
                Column(Modifier.padding(top = 6.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    for ((k, v) in credits) {
                        Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                            LsText(k, Modifier.width(104.dp).padding(top = 2.dp), style = type.eyebrow.copy(fontSize = 13.sp, letterSpacing = 0.04.em), color = colors.dim, uppercase = true)
                            LsText(v, style = type.body15.copy(lineHeight = 1.5.em), color = colors.soft)
                        }
                    }
                }
            }
        }
    }
    val right = @Composable { m: Modifier ->
        Column(m, verticalArrangement = Arrangement.spacedBy(24.dp)) {
            if (rows.isNotEmpty()) {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    LsText(tx("Détails", "Details"), style = sub)
                    Column(verticalArrangement = Arrangement.spacedBy(20.dp)) {
                        for (pair in rows.chunked(if (metrics.isMobile) 1 else 2)) {
                            Row(horizontalArrangement = Arrangement.spacedBy(36.dp)) {
                                for ((k, v) in pair) {
                                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                        LsText(k, style = type.eyebrow.copy(fontSize = 12.sp), color = colors.dim, uppercase = true, maxLines = 1)
                                        LsText(v, style = type.body15.copy(lineHeight = 1.45.em), color = colors.soft)
                                    }
                                }
                                if (pair.size == 1 && !metrics.isMobile) Spacer(Modifier.weight(1f))
                            }
                        }
                    }
                }
            }
            InfosNotesBlock(ratings, sub, french)
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        SectionTitle(tx("Infos", "Info"))
        if (metrics.layout == LsLayout.Wide) {
            Row(Modifier.padding(horizontal = metrics.gutter), horizontalArrangement = Arrangement.spacedBy(72.dp)) {
                left(Modifier.weight(1.1f))
                right(Modifier.weight(1f))
            }
        } else {
            Column(Modifier.padding(horizontal = metrics.gutter), verticalArrangement = Arrangement.spacedBy(24.dp)) {
                left(Modifier.fillMaxWidth())
                right(Modifier.fillMaxWidth())
            }
        }
    }
}

@Composable
private fun InfosNotesBlock(ratings: TitleRatings?, sub: androidx.compose.ui.text.TextStyle, french: Boolean) {
    if (ratings == null || ratingChips(ratings, french).isEmpty()) return
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        LsText(DetailStrings.ratings, style = sub)
        RatingsRow(ratings)
    }
}

private sealed interface SourcesLoad {
    data object Loading : SourcesLoad
    data class Done(val list: List<StreamSource>) : SourcesLoad
}

/** Liste des sources (choisir avant de lancer) : la meilleure en tête, marquée « Recommandée ». */
@Composable
internal fun SourcesDialog(request: PlayRequest?, onDismiss: () -> Unit, onPick: (PlayRequest, List<StreamSource>, String) -> Unit) {
    val graph = LocalAppGraph.current
    var shown by remember { mutableStateOf<PlayRequest?>(null) }
    if (request != null) shown = request
    val req = shown
    val load by produceState<SourcesLoad>(SourcesLoad.Loading, req) {
        value = SourcesLoad.Loading
        if (req != null) value = SourcesLoad.Done(runCatching { graph.sources.streams(req) }.getOrElse { emptyList() })
    }
    val s = Strings.current
    val title = if (req?.season != null && req.episode != null) "${s.sources} · S${req.season} " + tx("É", "E") + req.episode else s.sources
    LsDialog(visible = request != null, onDismiss = onDismiss, title = title, maxWidth = 640.dp) {
        when (val l = load) {
            SourcesLoad.Loading -> LsText(s.searchingSources, style = Ls.type.body15, color = Ls.colors.muted)
            is SourcesLoad.Done -> {
                if (l.list.isEmpty()) {
                    LsText(s.noSourceForTitle, style = Ls.type.body15, color = Ls.colors.muted)
                } else {
                    val ranked = remember(l.list) { SourceChoice.rank(l.list) }
                    Column(Modifier.heightIn(max = 460.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        ranked.forEachIndexed { i, src ->
                            SourceRow(src, selected = false, recommended = i == 0, onClick = { req?.let { onPick(it, ranked, src.id) } })
                        }
                    }
                }
            }
        }
    }
}
