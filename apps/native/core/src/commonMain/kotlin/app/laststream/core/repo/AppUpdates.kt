package app.laststream.core.repo

import app.laststream.core.model.AppUpdateState
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** Mise à jour de l'app installée hors d'un magasin. */
interface AppUpdates {
    val state: StateFlow<AppUpdateState>

    /** Cherche une version plus récente ; sans réseau, l'état ne change pas. */
    suspend fun check()

    /** Télécharge la version proposée, vérifie son empreinte et ouvre l'installeur du système. Sans proposition : sans effet. */
    suspend fun install()
}

/** Aucune mise à jour intégrée (démo, version d'un magasin). */
object NoAppUpdates : AppUpdates {
    override val state: StateFlow<AppUpdateState> = MutableStateFlow<AppUpdateState>(AppUpdateState.None).asStateFlow()
    override suspend fun check() = Unit
    override suspend fun install() = Unit
}
