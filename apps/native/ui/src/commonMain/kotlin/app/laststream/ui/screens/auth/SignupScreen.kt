package app.laststream.ui.screens.auth

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import app.laststream.core.api.ApiException
import app.laststream.core.model.InviteCheck
import app.laststream.core.model.SignupInfo
import app.laststream.core.repo.AccountRepository
import app.laststream.ui.screens.detail.tx
import app.laststream.ui.shell.ShellText
import app.laststream.ui.shell.tryFocus
import kotlinx.coroutines.launch

private val CODE = Regex("^[A-Za-z0-9_-]{4,64}$")
private val BETA_KEY = Regex("^ls(-[0-9a-z]{4}){3}$", RegexOption.IGNORE_CASE)
private val IN_LINK = listOf(Regex("[?&]invite=([A-Za-z0-9_-]{4,64})"), Regex("#/join/([A-Za-z0-9_-]{4,64})"))
private val USERNAME = Regex("^[a-z0-9_.-]{3,32}$")

/**
 * Code d'un lien d'invitation collé ou saisi (invite.ts `normalizeInviteCode`) : clé bêta `LS-XXXX-XXXX-XXXX` en
 * majuscules, code seul, ou adresse portant `?invite=` / `#/join/`. Vide si illisible.
 */
fun normalizeInviteCode(raw: String): String {
    val text = raw.trim()
    if (BETA_KEY.matches(text)) return text.uppercase()
    if (CODE.matches(text)) return text
    return IN_LINK.firstNotNullOfOrNull { it.find(text)?.groupValues?.get(1) }.orEmpty()
}

/** Erreur de saisie du formulaire d'inscription (avant l'appel), null si valable. */
fun signupInputError(username: String, password: String): String? = when {
    !USERNAME.matches(username.trim().lowercase()) -> tx("Nom : 3 à 32 caractères (a-z, 0-9, _ . -).", "Name: 3 to 32 characters (a-z, 0-9, _ . -).")
    password.length < 8 -> tx("Mot de passe : 8 caractères minimum.", "Password: at least 8 characters.")
    else -> null
}

/** Message d'un refus de l'inscription (auth-ui.ts `errorText`), repli sur les messages communs. */
internal fun signupErrorText(e: Throwable?): String = when ((e as? ApiException)?.code) {
    "username_taken" -> tx("Ce nom d’utilisateur est déjà pris.", "This username is already taken.")
    "signup_disabled" -> tx("Inscription sur invitation : demande un lien de parrainage à un ami déjà inscrit.", "Sign-up is by invitation: ask a friend who already has an account for a link.")
    "invite_invalid" -> inviteRefused(null)
    "invalid_body" -> tx("Nom : 3 à 32 caractères (a-z, 0-9, _ . -). Mot de passe : 8 caractères minimum.", "Name: 3 to 32 characters (a-z, 0-9, _ . -). Password: at least 8 characters.")
    else -> errorText(e)
}

private fun inviteRefused(reason: String?): String = when (reason) {
    "expired" -> tx("Ce lien d’invitation a expiré. Demande un nouveau lien à la personne qui t’invite.", "This invite link has expired. Ask the person inviting you for a new one.")
    "used" -> tx("Ce lien d’invitation a déjà servi. Demande un nouveau lien à la personne qui t’invite.", "This invite link was already used. Ask the person inviting you for a new one.")
    else -> tx("Ce lien d’invitation est invalide, déjà utilisé ou révoqué. Demande un nouveau lien à la personne qui t’invite.", "This invite link is invalid, used or revoked. Ask the person inviting you for a new one.")
}

/**
 * « Rejoindre Laststream » (auth-ui.ts) : 1. coller le lien ou le code d'invitation (clé bêta comprise), vérifié par le
 * serveur ; 2. choisir un nom d'utilisateur et un mot de passe. Premier compte d'un serveur vide ou inscription libre :
 * l'étape 1 est sautée. Une fois le compte créé, la session s'ouvre et « Qui regarde ? » propose de créer un profil.
 */
@Composable
fun SignupPanel(accounts: AccountRepository, onBack: () -> Unit) {
    var info by remember { mutableStateOf<SignupInfo?>(null) }
    var invite by remember { mutableStateOf<InviteCheck?>(null) }
    var code by remember { mutableStateOf("") }
    LaunchedEffect(Unit) { info = accounts.signupInfo() }
    val needsInvite = info?.let { it.inviteOnly && !it.serverEmpty } ?: true
    if (needsInvite && invite?.valid != true) {
        InviteStep(accounts, onBack) { c, check -> code = c; invite = check }
    } else {
        CredentialsStep(accounts, invite?.inviter, code.takeIf { needsInvite }, onBack)
    }
}

@Composable
private fun InviteStep(accounts: AccountRepository, onBack: () -> Unit, onValid: (String, InviteCheck) -> Unit) {
    val field = rememberTextFieldState()
    val focus = remember { FocusRequester() }
    val scope = rememberCoroutineScope()
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val submit: () -> Unit = submit@{
        val c = normalizeInviteCode(field.text.toString())
        if (c.isEmpty()) { error = inviteRefused(null); focus.tryFocus(); return@submit }
        busy = true
        scope.launch {
            val check = accounts.checkInvite(c)
            busy = false
            // Serveur injoignable : le dépôt répond « valable », le code sera vérifié à l'inscription (comme le web).
            if (check.valid) onValid(c, check) else error = inviteRefused(check.reason)
        }
    }
    LaunchedEffect(Unit) { focus.tryFocus() }
    AuthPanel {
        AuthBrand()
        AuthHead(tx("Rejoindre Laststream", "Join Laststream"), tx("Les comptes se créent sur invitation. Colle le lien reçu, ou ta clé bêta.", "Accounts are created by invitation. Paste the link you received, or your beta key."))
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            AuthField(tx("Colle ton lien ou code d’invitation", "Paste your invite link or code"), field, focus, error != null, busy, placeholder = tx("Lien ou code d’invitation", "Invite link or code"), ime = ImeAction.Done) { submit() }
            error?.let { AuthMessage(it) }
            AuthButton(if (busy) tx("Vérification…", "Checking…") else ShellText.current.s.next, submit, enabled = !busy)
        }
        AuthLink(tx("J’ai déjà un compte", "I already have an account"), onBack, back = true)
    }
}

@Composable
private fun CredentialsStep(accounts: AccountRepository, inviter: String?, invite: String?, onBack: () -> Unit) {
    val t = ShellText.current
    val user = rememberTextFieldState()
    val pass = rememberTextFieldState()
    val userFocus = remember { FocusRequester() }
    val passFocus = remember { FocusRequester() }
    val scope = rememberCoroutineScope()
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val submit: () -> Unit = submit@{
        if (busy) return@submit
        signupInputError(user.text.toString(), pass.text.toString())?.let { error = it; userFocus.tryFocus(); return@submit }
        busy = true
        scope.launch {
            val r = accounts.signUp(user.text.toString(), pass.text.toString(), invite)
            busy = false
            error = r.exceptionOrNull()?.let(::signupErrorText)
        }
    }
    LaunchedEffect(Unit) { userFocus.tryFocus() }
    AuthPanel {
        AuthBrand()
        val lead = inviter?.let { tx("Invité par $it. Choisis ton nom d’utilisateur et ton mot de passe.", "Invited by $it. Choose your username and password.") }
            ?: tx("Choisis ton nom d’utilisateur et ton mot de passe.", "Choose your username and password.")
        AuthHead(tx("Créer ton compte", "Create your account"), lead)
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            AuthField(t.s.username, user, userFocus, error != null, busy, placeholder = t.usernameHint, ime = ImeAction.Next) { passFocus.tryFocus() }
            AuthField(t.s.password, pass, passFocus, error != null, busy, secret = true, ime = ImeAction.Done) { submit() }
            error?.let { AuthMessage(it) }
            AuthButton(if (busy) tx("Création du compte…", "Creating the account…") else tx("Créer mon compte", "Create my account"), submit, enabled = !busy)
        }
        AuthLink(tx("J’ai déjà un compte", "I already have an account"), onBack, back = true)
    }
}
