package app.laststream.ui.shell

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import app.laststream.ui.design.LocalInputMode
import kotlinx.coroutines.delay

/**
 * Mémoire du focus d'une page (rowFocus.ts du web) : chaque élément qui peut prendre le focus est marqué par une clé
 * stable ([focusKey]) ; la dernière clé focalisée est sauvegardée avec l'état de la page. En revenant sur la page (Retour
 * depuis une fiche), [RestoreFocus] rend le focus à cet élément, sinon à l'élément initial de la page.
 *
 * Aucune lecture d'état Compose au focus : changer de carte ne recompose rien.
 */
@Stable
class FocusMemory internal constructor(saved: String?) {
    var last: String? = saved
        private set
    private val requesters = HashMap<String, FocusRequester>()

    fun requester(key: String): FocusRequester = requesters.getOrPut(key) { FocusRequester() }

    internal fun knownRequester(key: String): FocusRequester? = requesters[key]


    /** Oublie le dernier élément (la page a changé de contenu : filtre, nouvelle recherche). */
    fun reset() {
        last = null
    }

    /** Note l'élément focalisé (groupe d'éléments qui reviennent tous au même, comme les boutons de la une). */
    fun note(key: String) {
        last = key
    }

    companion object {
        val Saver: Saver<FocusMemory, String> = Saver(save = { it.last ?: "" }, restore = { FocusMemory(it.ifEmpty { null }) })
    }
}

/** Marque un élément de la page : il recevra le focus au retour s'il était le dernier choisi. */
fun Modifier.focusKey(memory: FocusMemory, key: String): Modifier = this
    .focusRequester(memory.requester(key))
    .onFocusChanged { if (it.isFocused) memory.note(key) }

@Composable
fun rememberFocusMemory(): FocusMemory = rememberSaveable(saver = FocusMemory.Saver) { FocusMemory(null) }

/** Essaie de donner le focus (élément peut-être pas encore composé : faux sans lever d'erreur). */
fun FocusRequester.tryFocus(): Boolean = runCatching { requestFocus(FocusDirection.Enter) }.getOrDefault(false)

/**
 * Focus de la page à l'arrivée : l'élément mémorisé, sinon [initial]. Seulement à la télécommande, au clavier et à la
 * souris : au toucher, rien n'est focalisé (le clavier virtuel ne doit pas s'ouvrir). Relancé quand [ready] devient vrai
 * (contenu chargé). Quelques essais : les rangées paresseuses composent leurs cartes au passage suivant.
 */
@Composable
fun RestoreFocus(memory: FocusMemory, ready: Boolean = true, initial: () -> FocusRequester?) {
    val input = LocalInputMode.current
    LaunchedEffect(ready) {
        if (!ready || input.isTouch) return@LaunchedEffect
        repeat(40) { attempt ->
            val key = memory.last
            val remembered = key?.let { memory.knownRequester(it) }
            if (remembered != null && remembered.tryFocus()) return@LaunchedEffect
            // Après quelques essais, l'élément mémorisé n'existe plus (titre retiré) : l'élément initial.
            if (key == null || attempt > 6) {
                if (initial()?.tryFocus() == true) return@LaunchedEffect
            }
            delay(32)
        }
    }
}
