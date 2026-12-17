package app.laststream.ui.screens.social

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.ForumStrings
import app.laststream.core.i18n.SocialStrings
import app.laststream.core.i18n.fill
import app.laststream.core.model.FORUM_REACTIONS
import app.laststream.core.model.ForumCategory
import app.laststream.core.model.ForumHome
import app.laststream.core.model.ForumPost
import app.laststream.core.model.ForumTopic
import app.laststream.core.model.ForumTopicDetail
import app.laststream.ui.design.FocusableCard
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.browse.PageTitle
import app.laststream.ui.shell.LocalCatalogCache
import app.laststream.ui.shell.LocalPageInsets
import kotlinx.coroutines.launch

/**
 * Forum communautaire (réf. `apps/web/src/ui/forum.ts`, `data/forumApi.ts`) : accueil par catégories et discussions
 * récentes, recherche, liste des fils par catégorie, détail d'un fil avec réponses, création de sujet / réponse,
 * réactions emoji et rendu Markdown simple (gras, liens, citations, spoilers masqués cliquables).
 */
@Composable
fun ForumScreen(initialTopicId: String? = null) {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val metrics = LocalLsMetrics.current
    val insets = LocalPageInsets.current
    val scope = rememberCoroutineScope()
    var view by remember(initialTopicId) { mutableStateOf<ForumView>(if (initialTopicId != null) ForumView.Topic(initialTopicId) else ForumView.Home) }
    var home by remember { mutableStateOf<ForumHome?>(null) }
    var catTopics by remember { mutableStateOf<List<ForumTopic>>(emptyList()) }
    var detail by remember { mutableStateOf<ForumTopicDetail?>(null) }
    var failed by remember { mutableStateOf(false) }

    suspend fun reloadHome() {
        val r = runCatching { graph.forum.home() }
        failed = r.isFailure
        home = r.getOrNull()
    }
    LaunchedEffect(Unit) { reloadHome() }
    LaunchedEffect(view) {
        when (val v = view) {
            is ForumView.Category -> catTopics = runCatching { graph.forum.topics(v.category.id) }.getOrDefault(emptyList())
            is ForumView.Topic -> detail = runCatching { graph.forum.topic(v.topicId) }.getOrNull()
            else -> Unit
        }
    }
    val goBack: () -> Boolean = { if (view is ForumView.Home) nav.back() else { view = ForumView.Home; true } }
    val ctx = ForumBodyState(
        view = view,
        home = home,
        catTopics = catTopics,
        detail = detail,
        onNavigate = { view = it },
        onReact = { postId, emoji, on ->
            val tid = detail?.topic?.id ?: return@ForumBodyState
            scope.launch { graph.forum.react(postId, emoji, on).onSuccess { detail = runCatching { graph.forum.topic(tid) }.getOrNull() } }
        },
        onReply = { body ->
            val tid = detail?.topic?.id ?: return@ForumBodyState
            scope.launch {
                graph.forum.reply(tid, body).onSuccess {
                    detail = runCatching { graph.forum.topic(tid) }.getOrNull()
                    reloadHome()
                }
            }
        },
        onCreated = { created -> scope.launch { reloadHome() }; view = ForumView.Topic(created.id) },
    )
    LazyColumn(
        Modifier.fillMaxSize().onSocialBack(goBack),
        state = rememberLazyListState(),
        contentPadding = PaddingValues(start = metrics.gutter, end = metrics.gutter, top = insets.top + metrics.topbarHeight + 20.dp, bottom = insets.bottom + 96.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        item(key = "head") { ForumTopHeader(view, home, onBack = { goBack() }, onNew = { view = ForumView.NewTopic(it) }) }
        if (failed && home == null) item(key = "err") { SocialNote(ForumStrings.current.forumUnavailable) }
        else forumBody(ctx)
    }
}

private data class ForumBodyState(
    val view: ForumView,
    val home: ForumHome?,
    val catTopics: List<ForumTopic>,
    val detail: ForumTopicDetail?,
    val onNavigate: (ForumView) -> Unit,
    val onReact: (String, String, Boolean) -> Unit,
    val onReply: (String) -> Unit,
    val onCreated: (ForumTopic) -> Unit,
)

private fun androidx.compose.foundation.lazy.LazyListScope.forumBody(ctx: ForumBodyState) {
    when (val v = ctx.view) {
        ForumView.Home -> ctx.home?.let { h ->
            item(key = "search") { ForumSearchBox(onOpenTopic = { ctx.onNavigate(ForumView.Topic(it.id)) }) }
            item(key = "cats-h") { SectionHead(ForumStrings.current.categories) }
            items(h.categories, key = { "cat:${it.id}" }) { cat -> CategoryRow(cat) { ctx.onNavigate(ForumView.Category(cat)) } }
            item(key = "rec-h") { SectionHead(ForumStrings.current.recentTopics) }
            items(h.recent, key = { "rec:${it.id}" }) { topic -> TopicRowCard(topic) { ctx.onNavigate(ForumView.Topic(topic.id)) } }
        }
        is ForumView.Category -> {
            if (ctx.catTopics.isEmpty()) item(key = "c-empty") { SocialNote(ForumStrings.current.noTopics) }
            items(ctx.catTopics, key = { "ct:${it.id}" }) { topic -> TopicRowCard(topic) { ctx.onNavigate(ForumView.Topic(topic.id)) } }
        }
        is ForumView.Topic -> ctx.detail?.let { d ->
            item(key = "t-title") { TopicDetailHeader(d.topic) }
            items(d.posts, key = { "post:${it.id}" }) { post -> ForumPostCard(post) { emoji, on -> ctx.onReact(post.id, emoji, on) } }
            if (!d.topic.locked && ctx.home?.canWrite != false) {
                item(key = "reply") { ForumReplyComposer(ctx.onReply) }
            }
        }
        is ForumView.NewTopic -> item(key = "new-form") {
            NewTopicComposer(ctx.home?.categories.orEmpty(), v.categoryId, onCancel = { ctx.onNavigate(ForumView.Home) }, onCreated = ctx.onCreated)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ForumTopHeader(view: ForumView, home: ForumHome?, onBack: () -> Unit, onNew: (String) -> Unit) {
    val fs = ForumStrings.current
    val cache = LocalCatalogCache.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val title = when (view) {
        ForumView.Home -> fs.community
        is ForumView.Category -> "${view.category.icon} ${view.category.name}"
        is ForumView.Topic -> fs.forum
        is ForumView.NewTopic -> fs.newTopic
    }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
            SocialBackButton(onBack)
            PageTitle(title, cache.appeared, gutter = false)
        }
        if (view is ForumView.Home) {
            LsText(fs.forumSub, style = type.body15, color = colors.soft)
            home?.let { h ->
                val stats = listOf(
                    fill(fs.topicsCount, "n" to h.stats.topics),
                    fill(fs.postsCount, "n" to h.stats.posts),
                    fill(fs.membersCount, "n" to h.stats.members),
                ).joinToString(" · ")
                LsText(stats, style = type.cardMeta, color = colors.dim)
                if (h.canWrite) {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        LsButton(fs.newTopic, { onNew(h.categories.firstOrNull()?.id ?: "cinema") }, icon = LsIcons.Plus)
                    }
                }
            }
        } else if (view is ForumView.Category && home?.canWrite == true) {
            LsButton(fs.newTopic, { onNew(view.category.id) }, icon = LsIcons.Plus, size = LsButtonSize.Small)
        }
    }
}

@Composable
private fun ForumSearchBox(onOpenTopic: (ForumTopic) -> Unit) {
    val fs = ForumStrings.current
    val graph = LocalAppGraph.current
    val scope = rememberCoroutineScope()
    val query = rememberTextFieldState()
    var results by remember { mutableStateOf<List<ForumTopic>?>(null) }
    val runSearch = {
        val q = query.text.toString().trim()
        if (q.length < 2) results = null
        else scope.launch { results = runCatching { graph.forum.search(q) }.getOrDefault(emptyList()) }
    }
    Column(Modifier.widthIn(max = 760.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            SocialField(query, fs.searchForum, Modifier.weight(1f), onSubmit = { runSearch() })
            LsButton(fs.searchResults, { runSearch() }, kind = LsButtonKind.Ghost)
        }
        results?.let { list ->
            if (list.isEmpty()) SocialNote(SocialStrings.current.noResult)
            else list.forEach { TopicRowCard(it) { onOpenTopic(it) } }
        }
    }
}

@Composable
private fun CategoryRow(cat: ForumCategory, onClick: () -> Unit) {
    val fs = ForumStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val shape = RoundedCornerShape(14.dp)
    FocusableCard(onClick, Modifier.fillMaxWidth().widthIn(max = 820.dp), contentDescription = cat.name) {
        Row(
            Modifier.fillMaxWidth().clip(shape).background(if (active) colors.surface2 else colors.surface)
                .border(1.dp, colors.line, shape).padding(14.dp),
            horizontalArrangement = Arrangement.spacedBy(14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            LsText(cat.icon, style = type.rowTitle.copy(fontSize = 24.sp))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                LsText(cat.name, style = type.cardTitle.copy(fontSize = 16.sp), maxLines = 1)
                LsText(cat.description, style = type.bodySmall, color = colors.dim, maxLines = 2)
            }
            LsText(fill(fs.topicsCount, "n" to cat.topicCount), style = type.chip, color = colors.soft)
        }
    }
}

@Composable
private fun TopicRowCard(topic: ForumTopic, onClick: () -> Unit) {
    val fs = ForumStrings.current
    val s = SocialStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val shape = RoundedCornerShape(14.dp)
    val prefix = buildString {
        if (topic.pinned) append("📌 ")
        if (topic.locked) append("🔒 ")
    }
    FocusableCard(onClick, Modifier.fillMaxWidth().widthIn(max = 820.dp), contentDescription = topic.title) {
        Row(
            Modifier.fillMaxWidth().clip(shape).background(if (active) colors.surface2 else colors.surface)
                .border(1.dp, colors.line, shape).padding(14.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            FriendAvatar(topic.author.name, topic.author.avatarColor, 38.dp, avatar = topic.author.avatar)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                LsText(prefix + topic.title, style = type.cardTitle.copy(fontSize = 15.sp), maxLines = 2)
                val meta = "${topic.author.name} · ${repliesLabel(topic.replyCount, fs)} · ${agoLabel(topic.lastPostAt, nowMs(), s)}"
                LsText(meta, style = type.cardMeta, color = colors.dim, maxLines = 1)
            }
        }
    }
}

@Composable
private fun TopicDetailHeader(topic: ForumTopic) {
    val fs = ForumStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    Column(Modifier.widthIn(max = 820.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        LsText(topic.title, style = type.sectionTitle)
        val flags = listOfNotNull(
            topic.author.fullHandle,
            repliesLabel(topic.replyCount, fs),
            if (topic.pinned) fs.pinned else null,
            if (topic.locked) fs.locked else null,
        ).joinToString(" · ")
        LsText(flags, style = type.cardMeta, color = colors.dim)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ForumPostCard(post: ForumPost, onReact: (String, Boolean) -> Unit) {
    val fs = ForumStrings.current
    val s = SocialStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val shape = RoundedCornerShape(14.dp)
    Column(
        Modifier.fillMaxWidth().widthIn(max = 820.dp).clip(shape).background(colors.surface)
            .border(1.dp, colors.line, shape).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            FriendAvatar(post.author.name, post.author.avatarColor, 34.dp, avatar = post.author.avatar)
            Column(Modifier.weight(1f)) {
                val badge = roleBadgeLabel(post.author.role, fs)
                LsText(if (badge != null) "${post.author.name} · $badge" else post.author.name, style = type.cardTitle, maxLines = 1)
                LsText(agoLabel(post.createdAt, nowMs(), s), style = type.cardMeta, color = colors.dim, maxLines = 1)
            }
        }
        ForumMarkdownView(post.body)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            post.reactions.forEach { r ->
                LsChip("${r.emoji} ${r.count}", r.mine, { onReact(r.emoji, !r.mine) })
            }
            FORUM_REACTIONS.take(4).filter { e -> post.reactions.none { it.emoji == e } }.forEach { emoji ->
                LsChip(emoji, false, { onReact(emoji, true) })
            }
        }
    }
}
