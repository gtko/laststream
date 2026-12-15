package app.laststream.ui.screens.person

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalNavigator

/**
 * Fiche d'une personne (TMDB). Placeholder : son identifiant et un bouton Retour ; la fiche (filmographie, suivi)
 * viendra dans un lot ultérieur.
 */
@Composable
fun PersonScreen(id: Int) {
    val nav = LocalNavigator.current
    val type = LocalLsType.current
    val colors = LocalLsColors.current
    Column(
        Modifier.fillMaxSize().padding(48.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        LsText("Personne $id", style = type.body15, color = colors.muted)
        LsButton(Strings.current.back, { nav.back() }, kind = LsButtonKind.Ghost)
    }
}
