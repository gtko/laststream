package app.laststream.core.contract

import app.laststream.core.FakeConnector
import app.laststream.core.FakeServer
import app.laststream.core.FakeSocket
import app.laststream.core.Fixtures
import app.laststream.core.SocialFixtures
import app.laststream.core.demo.DEMO_ROOM_ID
import app.laststream.core.demo.DemoGraph
import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.PartySession
import app.laststream.core.testGraph

// Implémentations soumises aux contrats de SocialContracts.kt : démo (DemoGraph) et réelle (API sur faux serveur).

/** Graphe réel connecté au profil p1, avec les routes sociales et une fausse WebSocket qui envoie le `welcome`. */
internal suspend fun realSocialGraph(connector: FakeConnector = FakeConnector()) = testGraph(
    FakeServer().also { s ->
        Fixtures.account(s)
        SocialFixtures.install(s)
    },
    sockets = connector,
).also {
    it.auth.signIn("alice", "secret")
    it.auth.selectProfile("p1")
}

private suspend fun demoGraph() = DemoGraph().also {
    it.auth.signIn("demo", "demo")
    it.auth.selectProfile("p1")
}

private val matrix = TitleSummary("603", MediaType.Movie, "Matrix", posterUrl = "https://image.tmdb.org/t/p/w500/p.jpg")

class DemoSocialContractTest : SocialRepositoryContract() {
    override suspend fun ready() = demoGraph().social
    override val friendPid = "f1"
    override val requestPid = "r1"
}

class RealSocialContractTest : SocialRepositoryContract() {
    override suspend fun ready() = realSocialGraph().social
    override val friendPid = "f1"
    override val requestPid = "r1"
}

class DemoMessagesContractTest : MessagesRepositoryContract() {
    override suspend fun ready() = demoGraph().social.messages
    override val conv = "dm:f1"
}

class RealMessagesContractTest : MessagesRepositoryContract() {
    override suspend fun ready() = realSocialGraph().social.messages
    override val conv = "dm:f1"
}

class DemoTimelineNotesContractTest : TimelineNotesRepositoryContract() {
    override suspend fun ready() = demoGraph().social.notes
}

class RealTimelineNotesContractTest : TimelineNotesRepositoryContract() {
    override suspend fun ready() = realSocialGraph().social.notes
}

class DemoEveningsContractTest : EveningsRepositoryContract() {
    override suspend fun ready() = demoGraph().social.evenings
    override val eveningId = "e1"
}

class RealEveningsContractTest : EveningsRepositoryContract() {
    override suspend fun ready() = realSocialGraph().social.evenings
    override val eveningId = "e1"
}

class DemoPartyContractTest : PartyRepositoryContract() {
    override suspend fun ready() = demoGraph().party
    override val roomId = DEMO_ROOM_ID
    override val title = matrix
}

class RealPartyContractTest : PartyRepositoryContract() {
    override suspend fun ready() = realSocialGraph().party
    override val roomId = SocialFixtures.ROOM_ID
    override val title = matrix
}

class DemoPartySessionContractTest : PartySessionContract() {
    override suspend fun ready(): PartySession = demoGraph().party.openSession(DEMO_ROOM_ID).getOrThrow()
}

class RealPartySessionContractTest : PartySessionContract() {
    override suspend fun ready(): PartySession {
        val socket = FakeSocket().apply { push(SocialFixtures.WELCOME) }
        return realSocialGraph(FakeConnector(mutableListOf(socket))).party.openSession(SocialFixtures.ROOM_ID).getOrThrow()
    }
}
