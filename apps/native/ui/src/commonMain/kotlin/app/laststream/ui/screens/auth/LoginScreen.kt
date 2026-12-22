package app.laststream.ui.screens.auth

import app.laststream.ui.design.navLeaf
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicSecureTextField
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.KeyboardActionHandler
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.TextObfuscationMode
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.laststream.core.api.ApiException
import app.laststream.core.model.DeviceLogin
import app.laststream.core.repo.AccountRepository
import app.laststream.core.repo.AuthRepository
import app.laststream.ui.design.LocalInputMode
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsScreen
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsText
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring
import app.laststream.ui.design.RingStyle
import app.laststream.ui.shell.ShellText
import app.laststream.ui.shell.tryFocus
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Délai avant un nouvel essai après une coupure (qrLogin.ts `RETRY_MS`). */
private const val QR_RETRY_MS = 5000L

/** Message lisible d'un échec de l'API (auth-ui.ts `errorText`). */
internal fun errorText(e: Throwable?): String {
    val s = ShellText.current.s
    val code = (e as? ApiException)?.code ?: return s.somethingWentWrong
    return s.errorMessage(code)
}

/**
 * Écran de connexion (auth-ui.ts) : carte « Connexion » avec nom d'utilisateur, mot de passe (œil pour l'afficher),
 * message d'erreur, « Se connecter » ; « Se connecter avec mon téléphone » ouvre la connexion par QR code. Sur TV, le QR
 * code s'affiche d'abord (taper un mot de passe à la télécommande est pénible), comme le web. [onDemo] : mode démo.
 */
@Composable
fun LoginScreen(auth: AuthRepository, onDemo: (() -> Unit)?, accounts: AccountRepository? = null) {
    val tv = LocalLsMetrics.current.isTv
    var qr by rememberSaveable { mutableStateOf(tv) }
    var signup by rememberSaveable { mutableStateOf(false) }
    AuthBackdrop {
        when {
            signup && accounts != null -> SignupPanel(accounts, onBack = { signup = false })
            qr -> QrLoginPanel(auth, onBack = { qr = false })
            else -> CredentialsPanel(auth, onQr = { qr = true }, onDemo = onDemo, onSignup = accounts?.let { { signup = true } })
        }
    }
}

@Composable
private fun CredentialsPanel(auth: AuthRepository, onQr: () -> Unit, onDemo: (() -> Unit)?, onSignup: (() -> Unit)? = null) {
    val t = ShellText.current
    val scope = rememberCoroutineScope()
    val user = rememberTextFieldState()
    val pass = rememberTextFieldState()
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var invalid by remember { mutableStateOf(false) }
    val userFocus = remember { FocusRequester() }
    val passFocus = remember { FocusRequester() }
    val submit: () -> Unit = submit@{
        if (busy) return@submit
        val u = user.text.toString().trim()
        val p = pass.text.toString()
        if (u.isEmpty() || p.isEmpty()) {
            error = t.fillBoth
            invalid = true
            (if (u.isEmpty()) userFocus else passFocus).tryFocus()
            return@submit
        }
        busy = true
        error = null
        invalid = false
        scope.launch {
            val r = auth.signIn(u, p)
            busy = false
            r.exceptionOrNull()?.let { e ->
                error = errorText(e)
                // Erreur de saisie (identifiants refusés) : champs fautifs, focus sur le premier. Réseau, limite : non.
                val code = (e as? ApiException)?.code
                invalid = code != null && code !in setOf(ApiException.NETWORK, "rate_limited", "pin_locked") && (e as ApiException).status in 400..499 && e.status != 429
                if (invalid) userFocus.tryFocus()
            }
        }
    }
    val input = LocalInputMode.current
    LaunchedEffect(Unit) {
        // Au toucher, pas de focus d'office : le clavier virtuel couvrirait la carte.
        if (!input.isTouch) repeat(10) { if (userFocus.tryFocus()) return@LaunchedEffect; delay(32) }
    }
    AuthPanel {
        AuthBrand()
        AuthHead(t.signInTitle, t.signInLead)
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            AuthField(t.s.username, user, userFocus, invalid, busy, placeholder = t.usernameHint, ime = ImeAction.Next) { passFocus.tryFocus() }
            AuthField(t.s.password, pass, passFocus, invalid, busy, secret = true, ime = ImeAction.Done) { submit() }
            error?.let { AuthMessage(it) }
            AuthButton(if (busy) t.signingIn else t.s.signIn, submit, enabled = !busy)
        }
        AuthButton(t.withPhone, onQr, primary = false, enabled = !busy)
        if (onDemo != null) {
            AuthSeparator(t.or)
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                AuthNote(t.demoNote)
                AuthButton(t.tryDemo, onDemo, primary = false, enabled = !busy)
            }
        }
        InviteNote(onSignup)
    }
}

/** Note « comptes sur invitation » et, si l'inscription est branchée, le lien vers « Rejoindre Laststream ». */
@Composable
private fun InviteNote(onSignup: (() -> Unit)?) {
    val t = ShellText.current
    AuthNote(t.inviteNote)
    if (onSignup != null) AuthLink(t.haveInvite, onSignup)
}

/**
 * Champ du formulaire (`.auth-field`) : libellé au-dessus, saisie de 48 dp sur `--bg`, bord accent et halo au focus, bord
 * `--danger` si fautif ; [secret] : mot de passe masqué avec l'œil pour l'afficher.
 */
@Composable
internal fun AuthField(
    label: String,
    state: TextFieldState,
    focus: FocusRequester,
    invalid: Boolean,
    readOnly: Boolean,
    placeholder: String? = null,
    secret: Boolean = false,
    ime: ImeAction,
    onAction: () -> Unit,
) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val t = ShellText.current
    var focused by remember { mutableStateOf(false) }
    var shown by remember { mutableStateOf(false) }
    val border by animateColorAsState(if (invalid) colors.danger else if (focused) colors.accent else colors.inputBorder, label = "fieldBorder")
    val halo by animateFloatAsState(if (focused) 1f else 0f, label = "fieldHalo")
    val shape = RoundedCornerShape(12.dp)
    val textStyle = type.body15.copy(fontSize = 16.sp, color = colors.text)
    val action = KeyboardActionHandler { onAction() }
    Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
        LsText(label, style = type.chip.copy(fontSize = 13.sp), color = colors.soft)
        Row(
            Modifier
                .fillMaxWidth()
                .height(48.dp)
                .ring(RingStyle((if (invalid) colors.danger else colors.accent).copy(alpha = 0.35f), 3.dp, 1.5.dp), 12.dp) { halo }
                .clip(shape)
                .background(colors.bg)
                .border(1.dp, border, shape)
                .padding(start = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
                if (placeholder != null && state.text.isEmpty()) LsText(placeholder, style = textStyle, color = colors.dim.copy(alpha = 0.8f), maxLines = 1)
                val m = Modifier.navLeaf().fillMaxWidth().focusRequester(focus).onFocusChanged { focused = it.isFocused }
                if (secret) {
                    BasicSecureTextField(
                        state = state,
                        modifier = m,
                        readOnly = readOnly,
                        textStyle = textStyle,
                        cursorBrush = SolidColor(colors.accent),
                        textObfuscationMode = if (shown) TextObfuscationMode.Visible else TextObfuscationMode.RevealLastTyped,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ime),
                        onKeyboardAction = action,
                    )
                } else {
                    BasicTextField(
                        state = state,
                        modifier = Modifier.navLeaf().then(m),
                        readOnly = readOnly,
                        textStyle = textStyle,
                        cursorBrush = SolidColor(colors.accent),
                        lineLimits = TextFieldLineLimits.SingleLine,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Ascii, imeAction = ime, autoCorrectEnabled = false),
                        onKeyboardAction = action,
                    )
                }
            }
            if (secret) {
                val i = rememberLsInteraction()
                val ring = animateFloatAsState(if (i.state.ringVisible) 1f else 0f, label = "eyeRing")
                Box(
                    Modifier.size(44.dp)
                        .ring(RingStyle(colors.accent, 2.dp, (-2).dp), 10.dp) { ring.value }
                        .clip(RoundedCornerShape(10.dp))
                        .lsClickable(i, { shown = !shown }, label = if (shown) t.hidePassword else t.showPassword),
                    contentAlignment = Alignment.Center,
                ) {
                    LsIcon(if (shown) LsIcons.EyeOff else LsIcons.Eye, tint = if (i.state.hoverVisible) colors.text else colors.dim, size = 20.dp)
                }
            }
        }
    }
}

/**
 * Connexion par QR code (qrLogin.ts) : QR à gauche sur fond blanc (`clamp(180px, 30vh, 260px)`), étapes, code court et
 * état à droite ; empilés sur téléphone. Le code est renouvelé quand il expire, nouvel essai après une coupure ; la
 * demande est abandonnée en quittant la vue.
 */
@Composable
private fun QrLoginPanel(auth: AuthRepository, onBack: () -> Unit) {
    val t = ShellText.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val metrics = LocalLsMetrics.current
    val vh = (LocalLsScreen.current?.height ?: 720.dp) / 100f
    var login by remember { mutableStateOf<DeviceLogin?>(null) }
    var status by remember { mutableStateOf("") }
    val backFocus = remember { FocusRequester() }
    LaunchedEffect(Unit) {
        while (true) {
            login = null
            val started = auth.startDeviceLogin()
            val dl = started.getOrNull()
            if (dl == null) {
                status = errorText(started.exceptionOrNull())
                delay(QR_RETRY_MS)
                continue
            }
            login = dl
            status = t.s.waitingForPhone
            val r = auth.awaitDeviceLogin(dl.code)
            if (r.getOrNull() == true) return@LaunchedEffect // connecté : la barrière d'authentification change d'écran
            r.exceptionOrNull()?.let {
                status = errorText(it)
                delay(QR_RETRY_MS)
            }
        }
    }
    DisposableEffect(Unit) {
        onDispose {
            val code = login?.code ?: return@onDispose
            CoroutineScope(SupervisorJob() + Dispatchers.Default).launch { runCatching { auth.cancelDeviceLogin(code) } }
        }
    }
    LaunchedEffect(Unit) { repeat(10) { if (backFocus.tryFocus()) return@LaunchedEffect; delay(32) } }

    AuthPanel(width = 760.dp) {
        AuthBrand()
        AuthHead(t.s.signInWithPhone, t.qrLead)
        val qrSize = (vh * 30f).coerceIn(180.dp, 260.dp)
        val qrBox: @Composable () -> Unit = {
            Box(
                Modifier.size(qrSize).clip(RoundedCornerShape(16.dp)).background(if (login != null) colors.textHi else colors.surface2).padding(12.dp),
            ) {
                login?.let { QrImage(it.qrUrl, t.s.signInQr, Modifier.fillMaxWidth().aspectRatio(1f)) }
            }
        }
        val how: @Composable () -> Unit = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                val step = type.body15.copy(lineHeight = 1.45.em)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { LsText("1.", style = step, color = colors.text); LsText(t.s.scanQr, style = step, color = colors.text) }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { LsText("2.", style = step, color = colors.text); LsText(t.qrStep2, style = step, color = colors.text) }
                AuthNote(t.qrAlt, Modifier.padding(top = 4.dp))
                LsText(
                    login?.code ?: "····-····",
                    style = type.body15.copy(fontSize = 32.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.12.em),
                    color = colors.textHi,
                    maxLines = 1,
                )
                LsText(status, style = type.body15.copy(fontSize = 14.sp), color = colors.dim)
            }
        }
        if (metrics.isMobile) {
            Column(verticalArrangement = Arrangement.spacedBy(28.dp)) { qrBox(); how() }
        } else {
            Row(horizontalArrangement = Arrangement.spacedBy(28.dp), verticalAlignment = Alignment.CenterVertically) {
                qrBox()
                Box(Modifier.weight(1f)) { how() }
            }
        }
        AuthLink(t.useCredentials, onBack, Modifier.focusRequester(backFocus), back = true)
    }
}

/** Écran de démarrage (session en cours de lecture) ou serveur injoignable avec « Réessayer ». */
@Composable
fun SplashScreen(failed: Boolean, onRetry: () -> Unit) {
    val t = ShellText.current
    val retry = remember { FocusRequester() }
    LaunchedEffect(failed) { if (failed) repeat(10) { if (retry.tryFocus()) return@LaunchedEffect; delay(32) } }
    AuthBackdrop(glow = failed) {
        AuthBrand()
        if (failed) {
            Gap(28.dp)
            Column(Modifier.width(440.dp), verticalArrangement = Arrangement.spacedBy(18.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                LsText(t.serverDown, style = LocalLsType.current.body15.copy(lineHeight = 22.sp), color = LocalLsColors.current.dim, align = androidx.compose.ui.text.style.TextAlign.Center)
                AuthButton(t.s.retry, onRetry, Modifier.width(220.dp).focusRequester(retry))
            }
        }
    }
}
