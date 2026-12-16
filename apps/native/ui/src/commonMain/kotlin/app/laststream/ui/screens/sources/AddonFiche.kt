package app.laststream.ui.screens.sources

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.SourcesText
import app.laststream.core.i18n.Strings
import app.laststream.core.model.AddonRef
import app.laststream.core.model.AddonRefs
import app.laststream.core.model.AddonTitle
import app.laststream.core.model.AddonVideo
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.SourceEntry
import app.laststream.core.model.StreamSource
import app.laststream.core.repo.SourceListRepository
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsRoundButton
import app.laststream.ui.design.LsText
import app.laststream.ui.design.LsToastHost
import app.laststream.ui.design.LsToastState
import app.laststream.ui.design.rememberToastState
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.player.SourceHandoff
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** Chargement de la fiche d'extension : en cours, prête, ou introuvable (ni route `meta` ni aperçu). */
private sealed interface FicheLoad {
    data object Loading : FicheLoad
    data object Missing : FicheLoad
    data class Ready(val title: AddonTitle) : FicheLoad
}

/** Ce que fait « Lecture » d'une vidéo : flux trouvés (lecteur natif) ou message « aucune source ». */
internal object AddonFichePlay {
    /** Demande de lecture à confier au lecteur avec [streams], null s'il n'y a rien à lire. */
    fun handoff(title: AddonTitle, video: AddonVideo, streams: List<StreamSource>): PlayRequest? =
        if (streams.isEmpty()) null else AddonRefs.request(title, video)
}

/** Textes de la fiche d'extension. Fonctions pures. */
internal object AddonFicheText {
    private val HOST = Regex("^(?:https?|stremio)://(?:www\\.)?([^/:?#]+)", RegexOption.IGNORE_CASE)

    private fun hostOf(url: String): String = HOST.find(url.trim())?.groupValues?.get(1)?.lowercase().orEmpty()

    /**
     * Nom affiché de l'extension : celui de la liste des sources (même hôte), sinon l'hôte de son adresse seulement —
     * jamais l'adresse entière, qui peut contenir un jeton.
     */
    fun addonName(base: String, entries: List<SourceEntry>): String {
        val host = hostOf(base)
        return entries.filterIsInstance<SourceEntry.Addon>().firstOrNull { host.isNotEmpty() && hostOf(it.addon.url) == host }?.name?.ifBlank { null } ?: host
    }

    /** Ligne de méta (`.f-meta`) : année · type · durée · genres (trois au plus). */
    fun metaLine(title: AddonTitle, t: SourcesText): String =
        listOfNotNull(title.year?.toString(), t.typeLabel(title.mediaType == MediaType.Series), title.runtime)
            .plus(title.genres.take(3)).joinToString(" · ")
}

/**
 * Fiche d'un titre d'extension (ui/addonFiche.ts) : fond, titre, année, genres, synopsis, épisodes par saison et lecture.
 * Tout vient de l'extension, lu depuis l'appareil ; les flux sont confiés au lecteur natif, jamais relayés par le serveur.
 */
@Composable
fun AddonFicheScreen(ref: AddonRef) {
    val repo = LocalAppGraph.current.sourceList
    val load by produceState<FicheLoad>(FicheLoad.Loading, ref) {
        value = runCatching { repo.addonTitle(ref) }.getOrNull()?.let { FicheLoad.Ready(it) } ?: FicheLoad.Missing
    }
    when (val l = load) {
        FicheLoad.Loading -> FicheNotice(SourcesText.current.ficheLoading, home = false)
        FicheLoad.Missing -> FicheNotice(SourcesText.current.ficheMissing, home = true)
        is FicheLoad.Ready -> FicheContent(l.title)
    }
}

@Composable
private fun FicheNotice(text: String, home: Boolean) {
    val nav = LocalNavigator.current
    Box(Modifier.fillMaxSize().background(Ls.colors.bg), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(18.dp)) {
            LsText(text, style = Ls.type.meta, color = Ls.colors.muted)
            if (home) {
                val focus = remember { FocusRequester() }
                LsButton(SourcesText.current.backHome, { nav.replace(Route.Home) }, kind = LsButtonKind.Ghost, focusRequester = focus)
                LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
            }
        }
    }
}

/** Lecture d'une vidéo de la fiche : flux de l'extension cherchés depuis l'appareil, puis confiés au lecteur natif. */
private class FichePlayer(
    private val title: AddonTitle,
    private val repo: SourceListRepository,
    private val scope: CoroutineScope,
    private val toast: LsToastState,
    private val open: (PlayRequest, List<StreamSource>) -> Unit,
) {
    /** Vidéo dont on cherche les flux (une seule à la fois). */
    var busy by mutableStateOf<String?>(null)
        private set

    fun play(video: AddonVideo) {
        if (busy != null) return
        busy = video.id
        scope.launch {
            val streams = runCatching { repo.addonStreams(title.ref, video.id) }.getOrDefault(emptyList())
            busy = null
            val req = AddonFichePlay.handoff(title, video, streams)
            if (req == null) toast.show(SourcesText.current.noAddonSource) else open(req, streams)
        }
    }
}

@Composable
private fun FicheContent(title: AddonTitle) {
    val repo = LocalAppGraph.current.sourceList
    val nav = LocalNavigator.current
    val metrics = Ls.metrics
    val toast = rememberToastState()
    val scope = rememberCoroutineScope()
    val player = remember(title) {
        FichePlayer(title, repo, scope, toast) { req, streams -> SourceHandoff.put(req, streams, null); nav.go(Route.Player(req)) }
    }
    Box(Modifier.fillMaxSize().background(Ls.colors.bg)) {
        FicheBackdrop(title.background)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState())
                .padding(start = metrics.gutter, end = metrics.gutter, top = if (metrics.isMobile) 72.dp else 160.dp, bottom = 120.dp),
        ) {
            Column(Modifier.widthIn(max = 760.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                FicheHeader(title)
                FichePlay(title, player.busy, player::play)
                if (title.videos.isNotEmpty()) FicheEpisodes(title, player.busy, player::play)
            }
        }
        if (!metrics.isTv) {
            LsRoundButton(LsIcons.Back, { nav.back() }, Strings.current.back, Modifier.padding(start = metrics.gutter, top = if (metrics.isMobile) 12.dp else 22.dp))
        }
        LsToastHost(toast, Modifier.align(Alignment.BottomCenter))
    }
}

/** Fond (`.f-bg` + `.f-scrim`) : image de l'extension estompée vers la gauche et le bas. */
@Composable
private fun FicheBackdrop(url: String?) {
    val bg = Ls.colors.bg
    Box(Modifier.fillMaxSize()) {
        LsImage(url, null, Modifier.matchParentSize())
        Box(Modifier.matchParentSize().background(Brush.horizontalGradient(0f to bg, 0.28f to bg.copy(alpha = 0.78f), 0.62f to bg.copy(alpha = 0f))))
        Box(Modifier.matchParentSize().background(Brush.verticalGradient(0.48f to bg.copy(alpha = 0f), 0.72f to bg.copy(alpha = 0.35f), 1f to bg.copy(alpha = 0.92f))))
    }
}

@Composable
private fun FicheHeader(title: AddonTitle) {
    val t = SourcesText.current
    val metrics = Ls.metrics
    val entries by LocalAppGraph.current.sourceList.entries.collectAsState()
    val addon = AddonFicheText.addonName(title.ref.base, entries)
    LsText("${t.addonLabel} $addon", style = Ls.type.eyebrow, color = Ls.colors.accent)
    LsText(title.name, style = Ls.type.heroTitle.copy(fontSize = if (metrics.isMobile) 40.sp else 64.sp, lineHeight = 0.98.em), color = Ls.colors.text)
    val meta = AddonFicheText.metaLine(title, t)
    if (meta.isNotEmpty()) LsText(meta, style = Ls.type.meta, color = Ls.colors.soft)
    LsText(title.description ?: t.noSynopsis, style = Ls.type.heroDesc, color = Ls.colors.soft, maxLines = 6)
}

@Composable
private fun FichePlay(title: AddonTitle, busy: String?, play: (AddonVideo) -> Unit) {
    val t = SourcesText.current
    val target = AddonRefs.playTarget(title) ?: return
    val focus = remember { FocusRequester() }
    val label = if (busy == target.id) t.searchingSources else t.playLabel
    LsButton(label, { play(target) }, icon = LsIcons.Play, size = LsButtonSize.Pill, focusRequester = focus, enabled = busy == null)
    val tv = Ls.metrics.isTv
    LaunchedEffect(title.ref) { if (tv) runCatching { focus.requestFocus() } }
}

@Composable
private fun ColumnScope.FicheEpisodes(title: AddonTitle, busy: String?, play: (AddonVideo) -> Unit) {
    val t = SourcesText.current
    LsText(t.episodes, Modifier.padding(top = 12.dp), style = Ls.type.sectionTitle, color = Ls.colors.text)
    for ((season, videos) in AddonRefs.seasons(title.videos)) {
        if (title.mediaType == MediaType.Series) LsText(t.season(season), style = Ls.type.rowTitle.copy(fontSize = 17.sp), color = Ls.colors.soft)
        for (v in videos) {
            val label = if (busy == v.id) t.searchingSources else t.episode(v.episode, v.title)
            LsButton(label, { play(v) }, Modifier.fillMaxWidth(), kind = LsButtonKind.Ghost, icon = LsIcons.Play, enabled = busy == null)
        }
    }
}
