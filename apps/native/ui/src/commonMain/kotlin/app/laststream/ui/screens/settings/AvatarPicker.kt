package app.laststream.ui.screens.settings

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import app.laststream.core.model.AvatarCatalog
import app.laststream.core.model.AvatarChoice
import app.laststream.core.model.AvatarCollection
import app.laststream.core.repo.AccountRepository
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsRings
import app.laststream.ui.design.LsText
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.detail.tx
import kotlinx.coroutines.CancellationException

/**
 * Studio d'avatars (avatar-studio.ts, collections servies par lastAddon) : « Les plus choisis », puis une collection à la
 * fois (Pokémon, Disney, Marvel…). Un profil enfant ne voit que les collections permises aux enfants. [onPick] reçoit
 * l'avatar choisi, null pour l'initiale sur la couleur.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun AvatarPicker(
    kid: Boolean,
    current: String?,
    onOpenStudio: (() -> Unit)? = null,
    onPick: (AvatarChoice?) -> Unit,
) {
    val accounts = LocalAppGraph.current.accounts
    var catalog by remember { mutableStateOf<AvatarCatalog?>(null) }
    var failed by remember { mutableStateOf(false) }
    var collection by remember { mutableStateOf<String?>(null) }
    var avatars by remember { mutableStateOf<List<AvatarChoice>>(emptyList()) }
    val query = rememberTextFieldState()
    LaunchedEffect(Unit) {
        catalog = loadCatalog(accounts)
        failed = catalog == null
    }
    LaunchedEffect(collection) {
        avatars = collection?.let { id -> runCatching { accounts.avatarsOf(id) }.getOrDefault(emptyList()) }.orEmpty()
    }
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        onOpenStudio?.let { open ->
            SettingAction(tx("Studio d’avatar (Héros & DiceBear)", "Avatar studio (Heroes & DiceBear)"), open)
        }
        if (failed) SettingMessage(tx("Les avatars ne sont pas disponibles pour le moment.", "Avatars aren’t available right now."), error = true)
        val cat = catalog ?: return@Column
        val cols = avatarCollections(cat, kid)
        SettingAction(tx("Initiale sur la couleur", "Initial on the colour"), { onPick(null) })
        val featured = featuredFor(cat, kid)
        if (collection == null && featured.isNotEmpty()) {
            LsText(tx("Les plus choisis", "Most picked"), style = Ls.type.eyebrow, color = Ls.colors.dim, uppercase = true)
            AvatarGrid(featured, current, onPick)
        }
        LsText(tx("Collections", "Collections"), style = Ls.type.eyebrow, color = Ls.colors.dim, uppercase = true)
        SettingTextField(null, query, Modifier.widthIn(max = 360.dp), placeholder = tx("Chercher une collection", "Search a collection"))
        val shown = filterCollections(cols, query.text.toString())
        if (shown.isEmpty()) SettingHint(tx("Aucune collection ne correspond.", "No collection matches."))
        SettingChips(shown.map { it.id to it.name }, selected = { it == collection }) { collection = if (collection == it) null else it }
        if (collection != null) AvatarGrid(avatars, current, onPick)
    }
}

private suspend fun loadCatalog(accounts: AccountRepository): AvatarCatalog? = try {
    accounts.avatarCatalog()
} catch (e: CancellationException) {
    throw e
} catch (_: Exception) {
    null
}

/** Collections proposées : toutes, ou celles permises aux enfants. */
internal fun avatarCollections(cat: AvatarCatalog, kid: Boolean): List<AvatarCollection> = cat.collections.filter { !kid || it.kid }

/** Collections dont le nom ou la famille contient tous les mots de [query] (sans accents ni majuscules). */
internal fun filterCollections(cols: List<AvatarCollection>, query: String): List<AvatarCollection> {
    val words = foldText(query).split(' ').filter { it.isNotBlank() }
    return cols.filter { c -> foldText(c.name + " " + c.family).let { t -> words.all { it in t } } }
}

/** « Les plus choisis » limités aux collections proposées. */
internal fun featuredFor(cat: AvatarCatalog, kid: Boolean): List<AvatarChoice> {
    if (!kid) return cat.featured
    val ids = avatarCollections(cat, kid).map { "col:${it.id}:" }
    return cat.featured.filter { f -> ids.any { f.value.startsWith(it) } }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AvatarGrid(items: List<AvatarChoice>, current: String?, onPick: (AvatarChoice?) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        for (a in items) AvatarTile(a, a.value == current) { onPick(a) }
    }
}

/** Vignette (`.av-tile`) : 72 dp arrondie, bord accent si choisie, agrandie au focus. */
@Composable
private fun AvatarTile(a: AvatarChoice, selected: Boolean, onClick: () -> Unit) {
    val i = rememberLsInteraction()
    val scale by animateFloatAsState(if (i.state.active) 1.06f else 1f, label = "avTile")
    val shape = RoundedCornerShape(16.dp)
    Box(
        Modifier.size(72.dp)
            .graphicsLayer { scaleX = scale; scaleY = scale }
            .ring(LsRings.control(), 16.dp) { if (i.state.ringVisible) 1f else 0f }
            .clip(shape)
            .background(Ls.colors.surface2)
            .border(if (selected) 3.dp else 0.dp, if (selected) Ls.colors.accent else Color.Transparent, shape)
            .lsClickable(i, onClick, label = a.name),
    ) { LsImage(a.imageUrl, null, Modifier.size(72.dp)) }
}
