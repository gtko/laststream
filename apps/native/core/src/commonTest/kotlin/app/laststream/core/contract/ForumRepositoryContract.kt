package app.laststream.core.contract

import app.laststream.core.FakeServer
import app.laststream.core.Fixtures
import app.laststream.core.demo.DemoForum
import app.laststream.core.model.FeedbackKind
import app.laststream.core.model.FeedbackReport
import app.laststream.core.repo.ForumRepository
import app.laststream.core.testGraph
import io.ktor.http.HttpMethod
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Concept 3 — Contrat du port [ForumRepository], vérifié sur la démo et l'adaptateur HTTP réel. */
abstract class ForumRepositoryContract {
    abstract suspend fun ready(): ForumRepository
    abstract val categoryId: String
    abstract val topicId: String
    abstract val postId: String

    @Test
    fun accueilExposeCategoriesEtDiscussions() = runTest {
        val home = ready().home()
        assertTrue(home.categories.any { it.id == categoryId })
        assertTrue(home.recent.any { it.id == topicId })
    }

    @Test
    fun sujetsDeCategorieEtDetail() = runTest {
        val repo = ready()
        assertTrue(repo.topics(categoryId).any { it.id == topicId })
        val detail = repo.topic(topicId)
        assertEquals(topicId, detail.topic.id)
        assertTrue(detail.posts.any { it.id == postId })
    }

    @Test
    fun creerRepondreEtReagir() = runTest {
        val repo = ready()
        assertTrue(repo.createTopic(categoryId, "Sujet contrat", "Corps du sujet").isSuccess)
        assertTrue(repo.reply(topicId, "Réponse contrat").isSuccess)
        assertTrue(repo.react(postId, "🔥", true).isSuccess)
    }

    @Test
    fun retourDeLAppOuvreUnSujet() = runTest {
        val report = FeedbackReport.of(FeedbackKind.Bug, "Lecture", "Rien sur https://hote/cle?token=1, écris à moi@exemple.fr", "2.0.1", "tv")
        assertEquals("Lecture. Rien sur [lien] écris à [e-mail]", report.message)
        assertTrue(ready().feedback(report).isSuccess)
    }
}

class DemoForumRepositoryContractTest : ForumRepositoryContract() {
    override val categoryId = "cinema"
    override val topicId = "t1"
    override val postId = "p1"
    override suspend fun ready(): ForumRepository = DemoForum { 1_000_000_000L }
}

class RealForumRepositoryContractTest : ForumRepositoryContract() {
    override val categoryId = "cinema"
    override val topicId = "t1"
    override val postId = "p1"

    override suspend fun ready(): ForumRepository {
        val server = FakeServer().also { Fixtures.account(it) }
        server.json(HttpMethod.Get, "/user/forum", """{"me":{"guest":false},"categories":[{"id":"cinema","name":"Cinéma","description":"Films","icon":"🎬","topicCount":1,"postCount":1}],"pulse":{"stats":{"topics":1,"posts":1,"members":1,"postsToday":1},"recent":[{"id":"t1","categoryId":"cinema","title":"Dune","author":{"pid":"f1"},"createdAt":1,"lastPostAt":2,"lastPoster":{"pid":"f1"}}]}}""")
        server.json(HttpMethod.Get, "/user/forum/categories/cinema/topics", """{"topics":[{"id":"t1","categoryId":"cinema","title":"Dune","author":{"pid":"f1"},"createdAt":1,"lastPostAt":2,"lastPoster":{"pid":"f1"}}]}""")
        server.json(HttpMethod.Get, "/user/forum/topics/t1", """{"topic":{"id":"t1","categoryId":"cinema","title":"Dune","author":{"pid":"f1"},"createdAt":1,"lastPostAt":2,"lastPoster":{"pid":"f1"},"posts":[{"id":"p1","author":{"pid":"f1"},"body":"Bonjour","createdAt":1}]}}""")
        server.json(HttpMethod.Post, "/user/forum/topics", """{"topic":{"id":"t2","categoryId":"cinema","title":"Sujet contrat","author":{"pid":"p1"},"createdAt":3,"lastPostAt":3,"lastPoster":{"pid":"p1"}}}""")
        server.json(HttpMethod.Post, "/user/forum/feedback", """{"topic":{"id":"t3","categoryId":"bugs","title":"Lecture","author":{"pid":"p1"},"createdAt":3,"lastPostAt":3,"lastPoster":{"pid":"p1"}},"grouped":false,"reporters":1}""")
        server.json(HttpMethod.Post, "/user/forum/topics/t1/posts", """{"post":{"id":"p2","author":{"pid":"p1"},"body":"Réponse contrat","createdAt":4}}""")
        server.json(HttpMethod.Put, "/user/forum/posts/p1/reactions", """{"reactions":[{"emoji":"🔥","count":1,"mine":true}]}""")
        return testGraph(server).also {
            it.auth.signIn("alice", "secret")
            it.auth.selectProfile("p1")
        }.forum
    }
}
