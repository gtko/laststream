package app.laststream.core.data

import app.laststream.core.FakeServer
import app.laststream.core.Reply
import app.laststream.core.model.AppUpdate
import app.laststream.core.model.AppUpdateState
import app.laststream.core.testGraph
import io.ktor.http.HttpMethod
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs

internal class FakeUpdateHost(override val installed: String = "2026122250", private val sha: String = GOOD) : UpdateHost {
    override val channel = "android"
    val calls = mutableListOf<String>()
    var content = ""
    override fun begin() { content = ""; calls += "begin" }
    override fun append(bytes: ByteArray, count: Int) { content += bytes.decodeToString(0, count) }
    override fun sha256() = sha
    override fun discard() { calls += "discard" }
    override fun launch() { calls += "launch" }

    companion object {
        val GOOD = "a1".repeat(32)
    }
}

/** Mise à jour intégrée : flux des releases, téléchargement vérifié, installeur ouvert. */
class RealAppUpdatesTest {
    private val server = FakeServer()
    private val feedPath = "/gtko/laststream/releases/latest/download/native-latest.json"
    private val apkPath = "/gtko/laststream/releases/download/v1.2.0/natif.apk"

    private fun feed(build: String, size: Int = 7) = server.json(
        HttpMethod.Get, feedPath,
        """{"version":"1.2.0","android":{"build":"$build","url":"https://github.com$apkPath","sha256":"${FakeUpdateHost.GOOD}","size":$size}}""",
    )

    private fun updates(host: UpdateHost) = RealAppUpdates(testGraph(server).api, host)

    @Test
    fun versionPlusRecenteTelechargeeVerifieeEtInstallee() = runTest {
        feed("2026122350")
        server.on(HttpMethod.Get, apkPath) { Reply(200, "contenu") }
        val host = FakeUpdateHost()
        val updates = updates(host)
        updates.check()
        assertEquals("1.2.0", assertIs<AppUpdateState.Available>(updates.state.value).update.name)
        updates.install()
        assertIs<AppUpdateState.Installing>(updates.state.value)
        assertEquals("contenu", host.content)
        assertEquals(listOf("begin", "launch"), host.calls)
    }

    @Test
    fun memeVersionOuPannePasDeProposition() = runTest {
        val updates = updates(FakeUpdateHost())
        updates.check()
        assertEquals(AppUpdateState.None, updates.state.value)
        feed("2026122250")
        updates.check()
        assertEquals(AppUpdateState.None, updates.state.value)
        feed("2026122251")
        updates.check()
        server.json(HttpMethod.Get, feedPath, "{}", status = 500)
        updates.check()
        assertIs<AppUpdateState.Available>(updates.state.value, "une panne ne retire pas la proposition")
        server.json(HttpMethod.Get, feedPath, """{"version":"1.3.0","windows":{}}""")
        updates.check()
        assertEquals(AppUpdateState.None, updates.state.value)
    }

    @Test
    fun fichierDouteuxJamaisOuvertPuisNouvelEssai() = runTest {
        feed("2026122350")
        val host = FakeUpdateHost(sha = "0".repeat(64))
        val updates = updates(host)
        updates.check()
        updates.install()
        assertIs<AppUpdateState.Failed>(updates.state.value, "fichier absent (404)")
        server.on(HttpMethod.Get, apkPath) { Reply(200, "contenu") }
        updates.install()
        assertIs<AppUpdateState.Failed>(updates.state.value, "empreinte fausse")
        server.on(HttpMethod.Get, apkPath) { Reply(200, "bien plus long qu'annoncé") }
        updates.install()
        assertIs<AppUpdateState.Failed>(updates.state.value, "taille fausse")
        assertEquals(false, "launch" in host.calls)
    }

    @Test
    fun leFluxPubliquementAnnonceEstCeluiDuDepot() {
        assertEquals(true, AppUpdate.RELEASES.startsWith("https://github.com/gtko/laststream/") && RealAppUpdates.FEED.startsWith("https://github.com/gtko/laststream/"))
    }
}
