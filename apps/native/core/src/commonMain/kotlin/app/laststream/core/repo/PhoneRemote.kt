package app.laststream.core.repo

import app.laststream.core.model.PhoneCommand
import app.laststream.core.model.PhoneRemoteState
import app.laststream.core.model.PhoneRemoteStatus
import app.laststream.core.model.RemoteScreenState
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.emptyFlow

/** Télécommande par téléphone, côté écran : appairage par QR code, commandes reçues, état renvoyé. */
interface PhoneRemote {
    val state: StateFlow<PhoneRemoteState>

    /** Commandes des téléphones, dans l'ordre. Une commande reçue sans écran pour la jouer est perdue. */
    val commands: Flow<PhoneCommand>

    /** Fenêtre du QR code ouverte (vrai) ou fermée : un code valable est tenu à jour tant qu'elle est ouverte. */
    fun showCode(visible: Boolean)

    /** Au démarrage : un écran déjà appairé retrouve ses téléphones sans rescanner. */
    fun resume()

    /** Écran et lecteur du moment ; envoyé aux téléphones connectés seulement s'il a changé. */
    fun publish(screen: RemoteScreenState)

    /** Déconnecte un téléphone, ou tous si [id] est null. */
    fun revoke(id: String?)

    /** Oublie l'appairage de cet écran : tous les téléphones sont déconnectés. */
    fun forget()
}

/** Aucune télécommande (démo, tests) : la fenêtre dit qu'elle est indisponible. */
object NoPhoneRemote : PhoneRemote {
    override val state: StateFlow<PhoneRemoteState> =
        MutableStateFlow(PhoneRemoteState(PhoneRemoteStatus.Unavailable)).asStateFlow()
    override val commands: Flow<PhoneCommand> = emptyFlow()
    override fun showCode(visible: Boolean) = Unit
    override fun resume() = Unit
    override fun publish(screen: RemoteScreenState) = Unit
    override fun revoke(id: String?) = Unit
    override fun forget() = Unit
}
