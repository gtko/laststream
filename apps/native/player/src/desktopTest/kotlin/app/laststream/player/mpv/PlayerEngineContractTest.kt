package app.laststream.player.mpv

import app.laststream.player.PlayerEngine
import app.laststream.player.PlayerEngineContract
import app.laststream.player.createPlayerEngine

/** Lecteur de remplacement quand libmpv manque. */
class UnavailablePlayerEngineContractTest : PlayerEngineContract() {
    override fun create(): PlayerEngine = UnavailablePlayerEngine("contrat")
}

/** Lecteur du bureau tel que l'app le crée : libmpv par JNA si présente (sinon le remplaçant). */
class DesktopPlayerEngineContractTest : PlayerEngineContract() {
    override fun create(): PlayerEngine = createPlayerEngine()
}
