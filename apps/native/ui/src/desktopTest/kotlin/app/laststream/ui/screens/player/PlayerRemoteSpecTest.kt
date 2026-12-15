package app.laststream.ui.screens.player

import app.laststream.ui.screens.player.PlayerRemote.Action
import app.laststream.ui.screens.player.PlayerRemote.BackStep
import app.laststream.ui.screens.player.PlayerRemote.Focus
import app.laststream.ui.screens.player.PlayerRemote.Key
import app.laststream.ui.design.Dpad
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * @spec PlayerRemote
 * Conformité du code à apps/native/spec/player-remote/PlayerRemote.tla (vérifié par TLC en CI) : on explore tous les
 * états atteignables en appliquant les VRAIES fonctions [PlayerRemote.key] et [PlayerRemote.back], avec les mêmes effets
 * que PlayerScreen (afficher, masquer, focus, panneau), et on exige :
 * - les mêmes ensembles (Focus, Keys, BackSteps) que la spec ;
 * - le même nombre d'états atteignables que TLC (`\* Reachable: N` de la spec, contrôlé par formal-check.mjs) ;
 * - les mêmes invariants (noms de PlayerRemote.cfg), vrais dans chaque état.
 */
class PlayerRemoteSpecTest {
    private val spec = File(System.getProperty("laststream.spec.dir") ?: "../spec", "player-remote")
    private val tla = File(spec, "PlayerRemote.tla").readText()
    private val cfg = File(spec, "PlayerRemote.cfg").readText()

    /** Variables de la spec, mêmes noms. */
    data class S(
        val shown: Boolean = true,
        val focus: Focus = Focus.None,
        val panel: Boolean = false,
        val paused: Boolean = true,
        val ready: Boolean = false,
        val left: Boolean = false,
        val effect: String = "Start",
        val prevShown: Boolean = true,
        val prevFocus: Focus = Focus.None,
    )

    private fun S.remember(effect: String) = copy(effect = effect, prevShown = shown, prevFocus = focus)

    private fun dpadOf(k: Key) = when (k) {
        Key.Up -> Dpad.Up
        Key.Down -> Dpad.Down
        Key.Left -> Dpad.Left
        Key.Right -> Dpad.Right
        Key.Ok -> null
    }

    /** Effet d'une touche, panneau fermé : action de PlayerRemote.key appliquée comme dans PlayerScreen.onKey. */
    private fun press(s: S, k: Key): List<S> {
        val n = s.remember("")
        return when (val a = PlayerRemote.key(k, s.shown, s.focus, pending = !s.ready)) {
            null -> listOf(n.copy(effect = "Button"))
            Action.Reveal -> listOf(n.copy(effect = "Reveal", shown = true, focus = Focus.Control))
            Action.TogglePlay -> listOf(
                n.copy(
                    effect = "TogglePlay",
                    shown = true,
                    focus = if (s.focus == Focus.None) Focus.Control else s.focus,
                    paused = if (s.ready) !s.paused else s.paused,
                ),
            )
            is Action.Seek -> {
                assertEquals(if (dpadOf(k) == Dpad.Left) -PlayerRemote.STEP_SEC else PlayerRemote.STEP_SEC, a.by)
                listOf(n.copy(effect = "Seek"))
            }
            is Action.Move -> {
                assertEquals(dpadOf(k), a.dir)
                // Le système de focus de Compose choisit le voisin : barre de progression ou bouton, sauf Bas depuis la barre.
                val targets = if (s.focus == Focus.Seek && a.dir == Dpad.Down) listOf(Focus.Control) else listOf(Focus.Seek, Focus.Control)
                targets.map { n.copy(effect = "Move", focus = it) }
            }
        }
    }

    private fun next(s: S): List<S> = buildList {
        if (s.left) return@buildList
        if (!s.panel) Key.entries.forEach { addAll(press(s, it)) }
        if (s.panel) add(s.remember("PanelKey"))
        if (!s.panel && s.shown && s.ready && s.focus == Focus.Control) add(s.remember("OpenPanel").copy(panel = true))
        val step = PlayerRemote.back(s.panel, s.shown && s.ready)
        val b = s.remember(step.name)
        add(
            when (step) {
                BackStep.Panel -> b.copy(panel = false, focus = Focus.Control)
                BackStep.Hide -> b.copy(shown = false, focus = Focus.None)
                BackStep.Leave -> b.copy(left = true)
            },
        )
        if (s.shown && !s.panel && s.ready) add(s.remember("Idle").copy(shown = false, focus = Focus.None))
        if (!s.ready) add(s.remember("Ready").copy(ready = true, paused = false))
    }

    /** Invariants de PlayerRemote.cfg, transcrits. */
    private val invariants: Map<String, (S) -> Boolean> = mapOf(
        "TypeOK" to { _ -> true }, // garanti par les types Kotlin
        "PanelImpliesShown" to { s -> !s.panel || s.shown },
        "HiddenWithoutFocus" to { s -> s.shown || s.focus == Focus.None },
        "PanelHoldsFocus" to { s -> !s.panel || s.focus == Focus.Control },
        "SeekOnlyOnVisibleBar" to { s -> s.effect != "Seek" || (s.prevShown && s.prevFocus == Focus.Seek) },
        "HiddenArrowOnlyReveals" to { s -> s.effect !in setOf("Seek", "Move", "Button") || s.prevShown },
        "OkOnButtonGoesToButton" to { s -> s.effect != "Button" || s.prevFocus == Focus.Control },
        "LeaveOnlyWhenNothingToClose" to { s -> s.effect != "Leave" || (!s.panel && (!s.prevShown || !s.ready)) },
        "PauseOnlyWhilePlaying" to { s -> s.ready || s.paused },
    )

    private fun reachable(): Set<S> {
        val seen = linkedSetOf(S())
        val queue = ArrayDeque(seen)
        while (queue.isNotEmpty()) for (n in next(queue.removeFirst())) if (seen.add(n)) queue.addLast(n)
        return seen
    }

    private fun tlaSet(name: String): Set<String> =
        Regex("""(?m)^$name\s*==\s*\{([^}]*)\}""").find(tla)!!.groupValues[1].split(',').map { it.trim().trim('"') }.toSet()

    @Test
    fun memesEnsemblesQueLaSpec() {
        assertEquals(tlaSet("Focus"), Focus.entries.map { it.name }.toSet())
        assertEquals(tlaSet("Keys"), Key.entries.map { it.name }.toSet())
        assertEquals(tlaSet("BackSteps"), BackStep.entries.map { it.name }.toSet())
    }

    @Test
    fun memesInvariantsQueLaConfigTlc() {
        val names = Regex("""INVARIANTS?\s+([\s\S]*?)(?:\n[A-Z_]+\b|$)""").find(cfg)!!.groupValues[1].split(Regex("""\s+""")).filter { it.isNotBlank() }
        assertEquals(names.toSet(), invariants.keys)
    }

    @Test
    fun memesEtatsAtteignablesQueTlcEtInvariantsVrais() {
        val states = reachable()
        val declared = Regex("""\\\*\s*Reachable:\s*(\d+)""").find(tla)!!.groupValues[1].toInt()
        assertEquals(declared, states.size, "états atteignables du code Kotlin ≠ « Reachable » de la spec (TLC)")
        for (s in states) for ((name, holds) in invariants) assertTrue(holds(s), "$name violé dans $s")
        val effects = tlaSet("Effects") + BackStep.entries.map { it.name }
        assertTrue(states.all { it.effect in effects }, "effet inconnu de la spec")
    }
}
