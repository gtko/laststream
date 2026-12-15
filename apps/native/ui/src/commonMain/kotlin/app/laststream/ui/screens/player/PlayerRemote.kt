package app.laststream.ui.screens.player

import app.laststream.ui.design.Dpad

/**
 * Lecteur à la télécommande, port de apps/web/src/ui/playerRemote.ts (règle du propriétaire, « comme Netflix ») :
 * - commandes masquées : OK met en pause (ou relance) et affiche les commandes ; une flèche les affiche seulement ;
 * - commandes affichées : les flèches passent d'un bouton à l'autre et OK active le bouton ; ±10 s seulement sur la barre
 *   de progression (gauche / droite) ;
 * - Retour referme le panneau ouvert, puis masque les commandes, puis seulement quitte le lecteur.
 * Fonctions pures, testées.
 */
object PlayerRemote {
    /** Où est la sélection : nulle part (commandes masquées), sur la barre de progression, sur un bouton. */
    enum class Focus { None, Seek, Control }

    /** Touche utile au lecteur. */
    enum class Key { Ok, Up, Down, Left, Right }

    sealed interface Action {
        data class Seek(val by: Double) : Action
        data object Reveal : Action
        data object TogglePlay : Action
        data class Move(val dir: Dpad) : Action
    }

    enum class BackStep { Panel, Hide, Leave }

    const val STEP_SEC = 10.0

    /**
     * Action d'une touche sans panneau ouvert ; null : la touche suit le chemin habituel (OK sur un bouton sélectionné, que
     * le bouton reçoit lui-même). [pending] : une carte attend une réponse (erreur) sans sélection.
     */
    fun key(key: Key, uiShown: Boolean, focus: Focus, pending: Boolean = false, step: Double = STEP_SEC): Action? {
        if (pending && focus == Focus.None) return Action.Reveal
        val free = !uiShown || focus != Focus.Control
        if (key == Key.Ok) return if (free) Action.TogglePlay else null
        val dir = when (key) {
            Key.Up -> Dpad.Up
            Key.Down -> Dpad.Down
            Key.Left -> Dpad.Left
            else -> Dpad.Right
        }
        if (!free) return Action.Move(dir)
        // Sans bouton sélectionné, une flèche affiche seulement les commandes (on n'avance ni ne recule par erreur).
        if (focus != Focus.Seek || !uiShown) return Action.Reveal
        return when (dir) {
            Dpad.Left -> Action.Seek(-step)
            Dpad.Right -> Action.Seek(step)
            else -> Action.Move(dir)
        }
    }

    /** Étape du bouton Retour : panneau ouvert → le fermer ; commandes affichées → les masquer ; sinon quitter. */
    fun back(panelOpen: Boolean, uiShown: Boolean): BackStep = when {
        panelOpen -> BackStep.Panel
        uiShown -> BackStep.Hide
        else -> BackStep.Leave
    }

    /** Délai d'inactivité avant masquage des commandes (UI_IDLE_MS du web). */
    const val IDLE_MS = 10_000L

    /** Délai avant d'afficher l'indicateur de chargement pendant la lecture (petits sauts sans clignotement). */
    const val BUFFERING_DELAY_MS = 600L

    /** Intervalle d'enregistrement de la progression pendant la lecture. */
    const val SAVE_EVERY_MS = 10_000L
}
