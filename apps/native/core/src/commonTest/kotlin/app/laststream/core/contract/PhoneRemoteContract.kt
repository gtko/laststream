package app.laststream.core.contract

import app.laststream.core.FakeConnector
import app.laststream.core.data.PhoneBrowse
import app.laststream.core.data.RealPhoneRemote
import app.laststream.core.data.ScreenPair
import app.laststream.core.demo.DemoGraph
import app.laststream.core.model.PhoneRemoteStatus
import app.laststream.core.model.RemotePage
import app.laststream.core.model.RemoteScreenState
import app.laststream.core.repo.NoPhoneRemote
import app.laststream.core.repo.PhoneRemote
import app.laststream.core.settings.InMemorySettings
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Contrat de [PhoneRemote] : sans téléphone ni code demandé, rien n'est affiché et aucun appel ne casse. */
abstract class PhoneRemoteContract {
    abstract fun TestScope.remote(): PhoneRemote

    @Test
    fun sansAppairageRienNEstAffiche() = runTest {
        val r = remote()
        r.resume()
        r.publish(RemoteScreenState(RemotePage.Home))
        r.revoke("inconnu")
        r.revoke(null)
        r.showCode(false)
        r.forget()
        runCurrent()
        val s = r.state.value
        assertTrue(s.phones.isEmpty())
        assertNull(s.qrUrl)
        assertEquals(false, s.anyOnline)
        assertTrue(s.status == PhoneRemoteStatus.Idle || s.status == PhoneRemoteStatus.Unavailable)
    }
}

class NoPhoneRemoteContractTest : PhoneRemoteContract() {
    override fun TestScope.remote(): PhoneRemote = NoPhoneRemote
}

class RealPhoneRemoteContractTest : PhoneRemoteContract() {
    override fun TestScope.remote(): PhoneRemote = RealPhoneRemote(
        "https://app.test", InMemorySettings(), FakeConnector(), CoroutineScope(Job() + StandardTestDispatcher(testScheduler)), { 0L },
        PhoneBrowse(DemoGraph(simulate = false).catalog),
    ) { ScreenPair("id", "jeton") }
}
