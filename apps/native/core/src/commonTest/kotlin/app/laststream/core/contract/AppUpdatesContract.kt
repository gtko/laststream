package app.laststream.core.contract

import app.laststream.core.FakeServer
import app.laststream.core.data.FakeUpdateHost
import app.laststream.core.data.RealAppUpdates
import app.laststream.core.model.AppUpdateState
import app.laststream.core.repo.AppUpdates
import app.laststream.core.repo.NoAppUpdates
import app.laststream.core.testGraph
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals

/** Contrat de [AppUpdates] : rien de proposé tant qu'aucune version plus récente n'a été trouvée, et jamais d'exception. */
abstract class AppUpdatesContract {
    /** Mises à jour sans version publiée. */
    abstract fun upToDate(): AppUpdates

    @Test
    fun rienDeProposeNiInstalle() = runTest {
        val updates = upToDate()
        assertEquals(AppUpdateState.None, updates.state.value)
        updates.check()
        updates.install()
        assertEquals(AppUpdateState.None, updates.state.value)
    }
}

class NoAppUpdatesContractTest : AppUpdatesContract() {
    override fun upToDate(): AppUpdates = NoAppUpdates
}

class RealAppUpdatesContractTest : AppUpdatesContract() {
    override fun upToDate(): AppUpdates = RealAppUpdates(testGraph(FakeServer()).api, FakeUpdateHost())
}
