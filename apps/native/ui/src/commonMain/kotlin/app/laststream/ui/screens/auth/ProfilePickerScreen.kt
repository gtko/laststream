package app.laststream.ui.screens.auth

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.laststream.core.api.ApiException
import app.laststream.core.model.Account
import app.laststream.core.model.Profile
import app.laststream.core.repo.AuthRepository
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsDialog
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsRings
import app.laststream.ui.design.LsText
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring
import app.laststream.ui.screens.settings.ProfileEditor
import app.laststream.ui.shell.ShellText
import app.laststream.ui.shell.tryFocus
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Couleur d'avatar d'un profil (`#RRGGBB`), sarcelle du web par défaut. */
fun profileColor(p: Profile?): Color {
    val hex = p?.color?.removePrefix("#")
    val v = hex?.takeIf { it.length == 6 }?.toLongOrNull(16) ?: return Color(0xFF2F6F73)
    return Color(0xFF000000 or v)
}

/**
 * « Qui regarde ? » (auth-ui.ts `pickerHTML`) : logo, titre, tuiles des profils (avatar 112 dp arrondi 22, nom, « Enfant »,
 * cadenas si PIN), « Se déconnecter ». Un profil protégé ouvre le clavier PIN.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ProfilePickerScreen(account: Account, auth: AuthRepository) {
    val t = ShellText.current
    val colors = LocalLsColors.current
    val scope = rememberCoroutineScope()
    var pinFor by remember { mutableStateOf<Profile?>(null) }
    var adding by remember { mutableStateOf(false) }
    var note by remember { mutableStateOf<String?>(null) }
    val first = remember { FocusRequester() }
    LaunchedEffect(Unit) { repeat(10) { if (first.tryFocus()) return@LaunchedEffect; delay(32) } }

    val pick: (Profile) -> Unit = { p ->
        if (p.hasPin) pinFor = p
        else scope.launch {
            val r = auth.openProfile(p.id)
            val e = r.exceptionOrNull()
            if ((e as? ApiException)?.code == ApiException.PIN_REQUIRED) pinFor = p else if (e != null) note = errorText(e)
        }
    }
    AuthBackdrop(glow = false) {
        Column(Modifier.widthIn(max = 880.dp).fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(18.dp)) {
            AuthBrand()
            LsText(t.s.whoIsWatching, style = LocalLsType.current.dialogTitle.copy(fontSize = 34.sp), color = colors.text)
            val mobile = LocalLsMetrics.current.isMobile
            FlowRow(
                Modifier.padding(vertical = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(if (mobile) 18.dp else 32.dp, Alignment.CenterHorizontally),
                verticalArrangement = Arrangement.spacedBy(if (mobile) 22.dp else 28.dp),
            ) {
                account.profiles.forEachIndexed { i, p ->
                    ProfileTile(p, if (i == 0) Modifier.focusRequester(first) else Modifier) { pick(p) }
                }
                if (canAddProfile(account)) AddProfileTile(if (account.profiles.isEmpty()) Modifier.focusRequester(first) else Modifier) { adding = true }
            }
            note?.let { LsText(it, style = LocalLsType.current.body15, color = colors.dangerText) }
            Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                LsButton(t.s.signOut, { scope.launch { auth.signOut() } }, kind = LsButtonKind.Ghost)
            }
        }
    }
    pinFor?.let { p -> PinPad(p, auth, onDone = { pinFor = null }) }
    if (adding) {
        Box(Modifier.fillMaxSize().background(colors.bg)) {
            ProfileEditor(null, owner = true, main = account.profiles.firstOrNull { it.isMain }, onClose = { adding = false })
        }
    }
}

/**
 * « Ajouter un profil » depuis « Qui regarde ? » (`.pf-add`) : compte sans profil (juste après l'inscription), ou
 * profil principal sans code parental, dans la limite de 5 profils ; jamais pour une session verrouillée.
 */
internal fun canAddProfile(account: Account): Boolean {
    if (account.locked || account.profiles.size >= 5) return false
    val main = account.profiles.firstOrNull { it.isMain }
    return account.profiles.isEmpty() || (main != null && !main.hasPin)
}

/** Tuile « + » (`.pf.pf-add`) : même gabarit qu'une tuile de profil, fond `--surface2`. */
@Composable
private fun AddProfileTile(modifier: Modifier, onClick: () -> Unit) {
    val colors = LocalLsColors.current
    val mobile = LocalLsMetrics.current.isMobile
    val i = rememberLsInteraction()
    val scale by animateFloatAsState(if (i.state.active) 1.06f else 1f, label = "pfAddScale")
    val border by animateColorAsState(if (i.state.active) colors.text else Color.Transparent, label = "pfAddBorder")
    val ring = animateFloatAsState(if (i.state.ringVisible) 1f else 0f, label = "pfAddRing")
    val av: Dp = if (mobile) 92.dp else 112.dp
    val shape = RoundedCornerShape(av * 22f / 112f)
    val label = ShellText.current.s.addProfile
    Column(
        modifier.width(if (mobile) 104.dp else 132.dp).lsClickable(i, onClick, label = label),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Box(
            Modifier.size(av).graphicsLayer { scaleX = scale; scaleY = scale }
                .ring(LsRings.control(), av * 22f / 112f) { ring.value }
                .clip(shape).background(colors.surface2).border(3.dp, border, shape),
            contentAlignment = Alignment.Center,
        ) { LsIcon(LsIcons.Plus, tint = colors.text, size = if (mobile) 36.dp else 44.dp) }
        LsText(label, style = LocalLsType.current.pill.copy(fontSize = 16.sp), color = if (i.state.active || i.state.focused) colors.text else colors.muted, maxLines = 1)
    }
}

/** Tuile d'un profil (`.pf`) : agrandie ×1,06 avec bord `--text` au focus ou au survol, anneau au clavier. */
@Composable
private fun ProfileTile(p: Profile, modifier: Modifier, onClick: () -> Unit) {
    val t = ShellText.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val mobile = LocalLsMetrics.current.isMobile
    val i = rememberLsInteraction()
    val active = i.state.active
    val scale by animateFloatAsState(if (active) 1.06f else 1f, label = "pfScale")
    val border by animateColorAsState(if (active) colors.text else Color.Transparent, label = "pfBorder")
    val ring = animateFloatAsState(if (i.state.ringVisible) 1f else 0f, label = "pfRing")
    val av: Dp = if (mobile) 92.dp else 112.dp
    val shape = RoundedCornerShape(av * 22f / 112f)
    Column(
        modifier.width(if (mobile) 104.dp else 132.dp).lsClickable(i, onClick, label = p.name + (if (p.kid) ", " + t.kidTag else "") + (if (p.hasPin) ", " + t.locked else "")),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Box(
            Modifier.size(av)
                .graphicsLayer { scaleX = scale; scaleY = scale }
                .ring(LsRings.control(), av * 22f / 112f) { ring.value }
                .clip(shape)
                .background(profileColor(p))
                .border(3.dp, border, shape),
            contentAlignment = Alignment.Center,
        ) {
            if (p.avatarUrl != null) LsImage(p.avatarUrl, null, Modifier.size(av))
            else LsText(
                p.name.trim().take(1).uppercase().ifEmpty { "?" },
                style = type.heroTitle.copy(fontSize = if (mobile) 38.sp else 46.sp, letterSpacing = 0.em, lineHeight = 1.em),
                color = colors.textHi,
                maxLines = 1,
            )
            if (p.hasPin) {
                Box(
                    Modifier.align(Alignment.BottomEnd).padding(6.dp).size(28.dp).clip(CircleShape).background(colors.shade.copy(alpha = 0.55f)),
                    contentAlignment = Alignment.Center,
                ) { LsIcon(LsIcons.Lock, tint = colors.textHi, size = 16.dp) }
            }
        }
        LsText(p.name, style = type.pill.copy(fontSize = 16.sp), color = if (i.state.active || i.state.focused) colors.text else colors.muted, maxLines = 1)
        if (p.kid) {
            Box(Modifier.padding(top = 0.dp).clip(RoundedCornerShape(50)).background(colors.accent).padding(horizontal = 9.dp, vertical = 2.dp)) {
                LsText(t.kidTag, style = type.chip.copy(fontSize = 11.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 0.04.em), color = colors.onAccent, uppercase = true)
            }
        }
    }
}

/**
 * Clavier PIN (auth-ui.ts `pinPad`) : titre, 4 points, message, touches 1-9, Annuler, 0, effacer. Le code part dès le
 * 4ᵉ chiffre ; les chiffres du clavier physique (télécommande, ordinateur) marchent aussi.
 */
@Composable
fun PinPad(profile: Profile, auth: AuthRepository, onDone: () -> Unit) {
    val t = ShellText.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val scope = rememberCoroutineScope()
    var digits by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var msg by remember { mutableStateOf("") }
    val press: (Char) -> Unit = press@{ d ->
        if (busy || digits.length >= 4) return@press
        digits += d
        msg = ""
        if (digits.length == 4) {
            busy = true
            val code = digits
            scope.launch {
                val r = auth.openProfile(profile.id, code)
                busy = false
                if (r.isSuccess) onDone() else {
                    digits = ""
                    msg = errorText(r.exceptionOrNull())
                }
            }
        }
    }
    val erase = { if (!busy) digits = digits.dropLast(1) }
    LsDialog(
        visible = true,
        onDismiss = onDone,
        title = t.pinOf(profile.name),
        maxWidth = 360.dp,
        showClose = false,
        modifier = Modifier.onPreviewKeyEvent { e ->
            if (e.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
            val d = digitOf(e.key)
            when {
                d != null -> { press(d); true }
                e.key == Key.Backspace || e.key == Key.Delete -> { erase(); true }
                else -> false
            }
        },
    ) {
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                repeat(4) { k ->
                    val on = k < digits.length
                    Box(Modifier.size(14.dp).clip(CircleShape).background(if (on) colors.text else Color.Transparent).border(2.dp, if (on) colors.text else colors.muted, CircleShape))
                }
            }
            LsText(msg, Modifier.height(20.dp), style = type.body15.copy(fontSize = 14.sp), color = Color(0xFFFF8A73))
            val keys = listOf("1", "2", "3", "4", "5", "6", "7", "8", "9", "cancel", "0", "back")
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                keys.chunked(3).forEach { line ->
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        line.forEach { k ->
                            when (k) {
                                "cancel" -> PinKey(t.s.cancel, small = true, onClick = onDone)
                                "back" -> PinKey(null, label = t.erase, onClick = erase)
                                else -> PinKey(k, onClick = { press(k[0]) })
                            }
                        }
                    }
                }
            }
        }
    }
}

private fun digitOf(k: Key): Char? = when (k) {
    Key.Zero, Key.NumPad0 -> '0'
    Key.One, Key.NumPad1 -> '1'
    Key.Two, Key.NumPad2 -> '2'
    Key.Three, Key.NumPad3 -> '3'
    Key.Four, Key.NumPad4 -> '4'
    Key.Five, Key.NumPad5 -> '5'
    Key.Six, Key.NumPad6 -> '6'
    Key.Seven, Key.NumPad7 -> '7'
    Key.Eight, Key.NumPad8 -> '8'
    Key.Nine, Key.NumPad9 -> '9'
    else -> null
}

/** Touche du clavier PIN (`.pin-keys button`) : 76×58, fond `--bg`, bord accent au focus ou au survol. */
@Composable
private fun PinKey(text: String?, small: Boolean = false, label: String? = null, onClick: () -> Unit) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val i = rememberLsInteraction()
    val border by animateColorAsState(if (i.state.active) colors.accent else colors.line2, label = "pinBorder")
    val shape = RoundedCornerShape(14.dp)
    Box(
        Modifier.width(76.dp).height(58.dp).clip(shape).background(colors.bg).border(if (i.state.ringVisible) 2.dp else 1.dp, border, shape)
            .lsClickable(i, onClick, label = label ?: text),
        contentAlignment = Alignment.Center,
    ) {
        if (text == null) LsIcon(LsIcons.Back, tint = colors.text, size = 22.dp, contentDescription = label)
        else LsText(
            text,
            style = if (small) type.body15.copy(fontSize = 13.sp) else type.key.copy(fontSize = 22.sp),
            color = if (small) colors.muted else colors.text,
            maxLines = 1,
        )
    }
}
