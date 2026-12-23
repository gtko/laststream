package app.laststream.core.data

import app.laststream.core.FakeServer
import app.laststream.core.Fixtures
import app.laststream.core.demo.DEMO_ROOM_ID
import app.laststream.core.demo.DemoForum
import app.laststream.core.demo.DemoGraph
import app.laststream.core.i18n.ForumStrings
import app.laststream.core.i18n.Strings
import app.laststream.core.model.ForumAuthor
import app.laststream.core.model.ForumRole
import app.laststream.core.model.MediaType
import app.laststream.core.model.PartyControl
import app.laststream.core.model.PartyEvent
import app.laststream.core.model.PartyMedia
import app.laststream.core.model.PartyPlayback
import app.laststream.core.model.PartyReactionMode
import app.laststream.core.model.PartyRoom
import app.laststream.core.model.PartySettings
import app.laststream.core.model.PartyState
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.reduceParty
import app.laststream.core.repo.EmptyForumRepository
import app.laststream.core.testGraph
import io.ktor.http.HttpMethod
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class ForumCoreTest {
    @Test
    fun demoForumFullLifecycle() = runTest {
        var now = 1_000_000_000L
        val forum = DemoForum { now }
        val home = forum.home()
        assertTrue(home.canWrite)
        assertTrue(home.categories.size >= 4)
        assertTrue(home.recent.isNotEmpty())
        assertTrue(home.stats.topics >= 4)

        val cinema = forum.topics("cinema")
        assertTrue(cinema.isNotEmpty())
        assertEquals(emptyList(), forum.search("a"))
        assertTrue(forum.search("spoiler").isNotEmpty())

        val detail = forum.topic("t1")
        assertEquals("t1", detail.topic.id)
        assertTrue(detail.posts.size >= 2)
        assertFailsWith<NoSuchElementException> { forum.topic("missing") }

        assertTrue(forum.createTopic("cinema", "ab", "corps").isFailure)
        assertTrue(forum.createTopic("cinema", "Titre valide", "   ").isFailure)
        assertTrue(forum.createTopic("inconnue", "Titre valide", "corps").isFailure)

        now += 60_000L
        val created = forum.createTopic("cinema", "Mon nouveau sujet", "Texte **gras** et ||spoiler||").getOrThrow()
        assertEquals("Mon nouveau sujet", created.title)
        assertEquals("Démo#D3M0", created.author.fullHandle)
        assertEquals("SansTag", ForumAuthor("x", "SansTag").fullHandle)

        assertTrue(forum.reply(created.id, "  ").isFailure)
        assertTrue(forum.reply("missing", "hello").isFailure)
        val post = forum.reply(created.id, "Super réponse !").getOrThrow()
        assertEquals("Super réponse !", post.body)
        assertEquals(1, forum.topic(created.id).topic.replyCount)

        assertTrue(forum.react(post.id, "invalid", true).isFailure)
        assertTrue(forum.react("missing", "👍", true).isFailure)
        val r1 = forum.react(post.id, "👍", true).getOrThrow()
        assertEquals(1, r1.single().count)
        assertTrue(r1.single().mine)
        val rSame = forum.react(post.id, "👍", true).getOrThrow()
        assertEquals(1, rSame.single().count)
        val rOff = forum.react(post.id, "👍", false).getOrThrow()
        assertTrue(rOff.isEmpty())
        val rNoop = forum.react(post.id, "❤️", false).getOrThrow()
        assertTrue(rNoop.isEmpty())
    }

    @Test
    fun emptyForumRepositoryDefaults() = runTest {
        assertFalse(EmptyForumRepository.home().canWrite)
        assertEquals(emptyList(), EmptyForumRepository.topics("cinema"))
        assertEquals(emptyList(), EmptyForumRepository.search("sf"))
        assertFailsWith<NoSuchElementException> { EmptyForumRepository.topic("t1") }
        assertTrue(EmptyForumRepository.createTopic("c", "title", "body").isFailure)
        assertTrue(EmptyForumRepository.reply("t1", "body").isFailure)
        assertTrue(EmptyForumRepository.react("p1", "👍", true).isFailure)
    }

    @Test
    fun realForumRepositoryHttpAdapter() = runTest {
        val server = FakeServer().also { Fixtures.account(it) }
        server.json(HttpMethod.Get, "/user/forum", """{"me":{"guest":false},"categories":[{"id":"cinema","name":"Cinéma","description":"Films","icon":"🎬","topicCount":1,"postCount":2}],"pulse":{"stats":{"topics":1,"posts":2,"members":3,"postsToday":1},"recent":[{"id":"t1","categoryId":"cinema","title":"Dune","author":{"pid":"f1","handle":{"name":"Camille","tag":"7KQ2"},"role":"owner"},"createdAt":10,"lastPostAt":20,"lastPoster":{"pid":"f2","handle":{"name":"Hugo","tag":"M4XP"},"role":"mod"},"replyCount":1,"pinned":true,"locked":false,"excerpt":"Top"}]}}""")
        server.json(HttpMethod.Get, "/user/forum/categories/cinema/topics", """{"topics":[{"id":"t1","categoryId":"cinema","title":"Dune","author":{"pid":"f1"},"createdAt":10,"lastPostAt":20,"lastPoster":{"pid":"f1"},"replyCount":1}]}""")
        server.json(HttpMethod.Get, "/user/forum/search", """{"topics":[{"id":"t1","categoryId":"cinema","title":"Dune","author":{"pid":"f1"},"createdAt":10,"lastPostAt":20,"lastPoster":{"pid":"f1"},"replyCount":1}]}""")
        server.json(HttpMethod.Get, "/user/forum/topics/t1", """{"topic":{"id":"t1","categoryId":"cinema","title":"Dune","author":{"pid":"f1","role":"member"},"createdAt":10,"lastPostAt":20,"lastPoster":{"pid":"f1"},"replyCount":1,"posts":[{"id":"p1","author":{"pid":"f1"},"body":"**Chef-d'oeuvre**","createdAt":10,"hidden":"","reactions":[{"emoji":"🔥","count":2,"mine":true}],"canEdit":true}]}}""")
        server.json(HttpMethod.Post, "/user/forum/topics", """{"topic":{"id":"t2","categoryId":"cinema","title":"Sintel","author":{"pid":"p1"},"createdAt":30,"lastPostAt":30,"lastPoster":{"pid":"p1"}}}""")
        server.json(HttpMethod.Post, "/user/forum/topics/t1/posts", """{"post":{"id":"p2","author":{"pid":"p1"},"body":"Oui !","createdAt":40}}""")
        server.json(HttpMethod.Put, "/user/forum/posts/p1/reactions", """{"reactions":[{"emoji":"🔥","count":3,"mine":true}]}""")

        val g = testGraph(server)
        // Visiteur sans profil
        val guestHome = g.forum.home()
        assertEquals(ForumRole.Owner, guestHome.recent.single().author.role)
        assertEquals(ForumRole.Mod, guestHome.recent.single().lastPoster.role)

        g.auth.signIn("alice", "secret")
        g.auth.selectProfile("p1")
        assertEquals(1, g.forum.topics("cinema").size)
        assertEquals(1, g.forum.search("Dune").size)
        val detail = g.forum.topic("t1")
        assertEquals("**Chef-d'oeuvre**", detail.posts.single().body)
        assertEquals("t2", g.forum.createTopic("cinema", "Sintel", "Super film").getOrThrow().id)
        assertEquals("p2", g.forum.reply("t1", "Oui !").getOrThrow().id)
        assertEquals(3, g.forum.react("p1", "🔥", true).getOrThrow().single().count)
    }

    @Test
    fun forumStringsFrAndEn() {
        listOf(ForumStrings.forCode("fr"), ForumStrings.forCode("en"), ForumStrings.forCode(null)).forEach { fs ->
            assertTrue(fs.forum.isNotEmpty())
            assertTrue(fs.community.isNotEmpty())
            assertTrue(fs.forumSub.isNotEmpty())
            assertTrue(fs.categories.isNotEmpty())
            assertTrue(fs.recentTopics.isNotEmpty())
            assertTrue(fs.newTopic.isNotEmpty())
            assertTrue(fs.searchForum.isNotEmpty())
            assertTrue(fs.searchResults.isNotEmpty())
            assertTrue(fs.noTopics.isNotEmpty())
            assertTrue(fs.topicTitlePlaceholder.isNotEmpty())
            assertTrue(fs.topicBodyPlaceholder.isNotEmpty())
            assertTrue(fs.replyPlaceholder.isNotEmpty())
            assertTrue(fs.publish.isNotEmpty())
            assertTrue(fs.reply.isNotEmpty())
            assertTrue(fs.preview.isNotEmpty())
            assertTrue(fs.write.isNotEmpty())
            assertTrue(fs.pinned.isNotEmpty())
            assertTrue(fs.locked.isNotEmpty())
            assertTrue(fs.repliesCount.isNotEmpty())
            assertTrue(fs.oneReply.isNotEmpty())
            assertTrue(fs.topicsCount.isNotEmpty())
            assertTrue(fs.postsCount.isNotEmpty())
            assertTrue(fs.membersCount.isNotEmpty())
            assertTrue(fs.spoilerHidden.isNotEmpty())
            assertTrue(fs.spoilerRevealed.isNotEmpty())
            assertTrue(fs.invalidTopic.isNotEmpty())
            assertTrue(fs.teamBadge.isNotEmpty())
            assertTrue(fs.modBadge.isNotEmpty())
            assertTrue(fs.categoryLabel.isNotEmpty())
            assertTrue(fs.forumUnavailable.isNotEmpty())
            assertTrue(fs.friendsWall.isNotEmpty())
            assertTrue(fs.liveFeed.isNotEmpty())
            assertTrue(fs.liveBadge.isNotEmpty())
            assertTrue(fs.viewDetail.isNotEmpty())
            assertTrue(fs.joinFriend.isNotEmpty())
            assertTrue(fs.onThisAccount.isNotEmpty())
            assertTrue(fs.onlineOfTotal.isNotEmpty())
            assertTrue(fs.noneOnline.isNotEmpty())
            assertTrue(fs.available.isNotEmpty())
            assertTrue(fs.tabActivity.isNotEmpty())
            assertTrue(fs.tabLibrary.isNotEmpty())
            assertTrue(fs.tabNotes.isNotEmpty())
            assertTrue(fs.tabCompatibility.isNotEmpty())
            assertTrue(fs.subMyList.isNotEmpty())
            assertTrue(fs.subWatched.isNotEmpty())
            assertTrue(fs.subFavorites.isNotEmpty())
            assertTrue(fs.filterAll.isNotEmpty())
            assertTrue(fs.filterMovies.isNotEmpty())
            assertTrue(fs.filterSeries.isNotEmpty())
            assertTrue(fs.modeCommon.isNotEmpty())
            assertTrue(fs.modeUnseen.isNotEmpty())
            assertTrue(fs.sortRecent.isNotEmpty())
            assertTrue(fs.sortAz.isNotEmpty())
            assertTrue(fs.sortZa.isNotEmpty())
            assertTrue(fs.searchLibrary.isNotEmpty())
            assertTrue(fs.addToMyList.isNotEmpty())
            assertTrue(fs.inMyList.isNotEmpty())
            assertTrue(fs.commonBadge.isNotEmpty())
            assertTrue(fs.alreadySeenBadge.isNotEmpty())
            assertTrue(fs.emptyLibrary.isNotEmpty())
            assertTrue(fs.spoilerNote.isNotEmpty())
            assertTrue(fs.tasteMatch.isNotEmpty())
            assertTrue(fs.tasteMatchScore.isNotEmpty())
            assertTrue(fs.titlesToDiscover.isNotEmpty())
            assertTrue(fs.openAtPos.isNotEmpty())
            assertTrue(fs.changeTitle.isNotEmpty())
            assertTrue(fs.quickInvite.isNotEmpty())
            assertTrue(fs.invited.isNotEmpty())
            assertTrue(fs.synced.isNotEmpty())
            assertTrue(fs.syncDrift.isNotEmpty())
            assertTrue(fs.syncBuffering.isNotEmpty())
            assertTrue(fs.inRoomCount.isNotEmpty())
            assertTrue(fs.latencyMs.isNotEmpty())
        }
        Strings.current = Strings.forLanguage("fr")
        assertEquals("Forum", ForumStrings.current.forum)
    }

    @Test
    fun demoSocialLibraryAndPartyChangeTitle() = runTest {
        val g = DemoGraph(simulate = false)
        assertTrue(g.social.friendLibrary("f1").size >= 4)
        val session = g.party.openSession(DEMO_ROOM_ID).getOrThrow()
        val nextTitle = TitleSummary("45745", MediaType.Movie, "Sintel", posterUrl = "https://img/sintel.jpg")
        session.changeTitle(nextTitle)
        assertEquals("Sintel", session.state.value.room?.title)
        assertEquals("45745", session.state.value.room?.media?.tmdbId)
        val settings = PartySettings(control = PartyControl.Host, reactions = PartyReactionMode.Discreet)
        session.updateSettings(settings)
        assertEquals(settings, session.state.value.settings)

        // reduceParty keeps existing title when null
        val room = PartyRoom("r1", "Orig", "Host", PartyMedia(MediaType.Movie, "1"))
        val reduced = reduceParty(PartyState("r1", room = room), PartyEvent.Media(PartyMedia(MediaType.Movie, "2"), PartyPlayback()))
        assertEquals("Orig", reduced.room?.title)
    }
}
