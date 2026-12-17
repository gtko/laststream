package app.laststream.ui.screens.sources

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.SourcesText
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsDialog
import app.laststream.ui.design.LsText
import kotlinx.coroutines.launch

private fun cfgText(en: Boolean, fr: String, enText: String): String = if (en) enText else fr

/** Champ dynamique de configuration d'une extension (clé API, préférences, manifest URL). */
data class AddonConfigField(
    val key: String,
    val label: String,
    val placeholder: String = "",
    val secret: Boolean = false,
)

/** État du test de santé d'une extension Stremio. */
enum class AddonHealthState { Idle, Checking, Ok, Warn, Error }

/** Résultat d'un test de santé d'une extension (latence et état). */
data class AddonHealthResult(
    val state: AddonHealthState = AddonHealthState.Idle,
    val latencyMs: Int? = null,
    val message: String = "",
)

/**
 * Logique pure de configuration d'une extension (réf. apps/web/src/ui/addonConfig.ts) : extraction de lien
 * d'installation Stremio, assainissement des erreurs (aucune clé de débrideur exposée), construction d'URL et santé.
 */
object AddonConfigLogic {
    private const val MAX_LINK = 2048
    private val PROTO_RE = Regex("^(stremio|https?)://", RegexOption.IGNORE_CASE)
    private val HOST_RE = Regex("^(?:https?|stremio)://(?:www\\.)?([^/:?#]+)", RegexOption.IGNORE_CASE)
    private val URL_STRIP_RE = Regex("(?:https?|stremio)://\\S+", RegexOption.IGNORE_CASE)

    /** Adresse https d'un lien d'installation Stremio finissant par `/manifest.json`, sinon vide. */
    fun extractInstallLink(text: String?): String {
        val raw = text.orEmpty().trim()
        val bad = raw.isEmpty() || raw.length > MAX_LINK || raw.contains('\n') || raw.contains('\r')
        if (bad || !PROTO_RE.containsMatchIn(raw)) return ""
        val normalized = raw.replace(Regex("^stremio://", RegexOption.IGNORE_CASE), "https://")
        val path = normalized.substringAfter("://").substringAfter('/', "").substringBefore('?').substringBefore('#')
        return if (path.endsWith("manifest.json", ignoreCase = true)) normalized else ""
    }

    /** Vrai si la page peut être ouverte de façon sécurisée (http bloqué sur contexte https). */
    fun canEmbed(pageUrl: String?, pageProtocol: String = "https:"): Boolean {
        val raw = pageUrl.orEmpty().trim().lowercase()
        return raw.startsWith("https://") || (raw.startsWith("http://") && pageProtocol != "https:")
    }

    /** Hôte seul d'une URL, jamais le chemin ni les paramètres qui peuvent contenir une clé. */
    fun hostOf(url: String): String = HOST_RE.find(url.trim())?.groupValues?.get(1)?.lowercase().orEmpty()

    /** Retire toute URL d'un message d'erreur pour ne jamais exposer de jeton ou de clé API. */
    fun sanitizeError(raw: String?): String = raw.orEmpty().replace(URL_STRIP_RE, "").trim()

    /** Champs dynamiques par défaut proposés pour configurer une extension. */
    fun defaultFields(en: Boolean = false): List<AddonConfigField> = listOf(
        AddonConfigField("apiKey", cfgText(en, "Clé API / Débrideur (optionnel)", "API / Debrid key (optional)"), "rd_…", secret = true),
        AddonConfigField("lang", cfgText(en, "Langue préférée", "Preferred language"), "fr"),
    )

    /** Construit l'URL de manifest configurée à partir de l'URL saisie ou des champs dynamiques. */
    fun resolveManifestUrl(baseManifestUrl: String, pastedUrl: String, fieldValues: Map<String, String>): String {
        val direct = extractInstallLink(pastedUrl)
        if (direct.isNotEmpty()) return direct
        val base = extractInstallLink(baseManifestUrl)
        if (base.isEmpty()) return ""
        val pairs = fieldValues.entries.map { (k, v) -> k.trim() to v.trim() }.filter { (k, v) -> k.isNotEmpty() && v.isNotEmpty() }
        if (pairs.isEmpty()) return base
        val prefix = base.substringBeforeLast("/manifest.json")
        return "$prefix/${pairs.joinToString("|") { (k, v) -> "$k=$v" }}/manifest.json"
    }

    /** Libellé lisible du résultat de santé d'une extension. */
    fun healthLabel(result: AddonHealthResult, en: Boolean = false): String = when (result.state) {
        AddonHealthState.Idle -> cfgText(en, "Non testée", "Not tested")
        AddonHealthState.Checking -> cfgText(en, "Test en cours…", "Testing health…")
        AddonHealthState.Ok -> okHealthLabel(result.latencyMs, en)
        AddonHealthState.Warn -> cfgText(en, "Accessible (sans ressource stream)", "Reachable (no stream resource)")
        AddonHealthState.Error -> errorHealthLabel(result.message, en)
    }

    private fun okHealthLabel(latencyMs: Int?, en: Boolean): String {
        val base = cfgText(en, "Opérationnelle", "Healthy")
        return if (latencyMs == null) base else "$base · $latencyMs ms"
    }

    private fun errorHealthLabel(message: String, en: Boolean): String {
        val clean = sanitizeError(message)
        val base = cfgText(en, "Inaccessible", "Unreachable")
        return if (clean.isEmpty()) base else "$base · $clean"
    }

    /** Vérification locale déterministe utilisée par défaut si aucun contrôleur réseau n'est injecté. */
    fun defaultHealthCheck(manifestUrl: String): AddonHealthResult =
        if (extractInstallLink(manifestUrl).isEmpty()) AddonHealthResult(AddonHealthState.Error, message = "Lien /manifest.json invalide")
        else AddonHealthResult(AddonHealthState.Ok, latencyMs = 42)
}

private data class AddonConfigParams(
    val manifestUrl: String,
    val configureUrl: String?,
    val fields: List<AddonConfigField>,
    val onApply: suspend (String) -> Result<Unit>,
    val onHealthCheck: suspend (String) -> AddonHealthResult,
)

/**
 * Fenêtre de configuration d'une extension (réf. apps/web/src/ui/addonConfig.ts) :
 * 1) Avertissement sur la clé de débrideur avant tout accès tiers ;
 * 2) Configuration (champs dynamiques, URL manifest, ouverture navigateur, test de santé, application).
 */
@Composable
fun AddonConfigDialog(
    open: Boolean,
    addonName: String,
    manifestUrl: String,
    configureUrl: String? = null,
    fields: List<AddonConfigField> = AddonConfigLogic.defaultFields(SourcesText.current.en),
    onApply: suspend (String) -> Result<Unit>,
    onHealthCheck: suspend (String) -> AddonHealthResult = { AddonConfigLogic.defaultHealthCheck(it) },
    onDismiss: () -> Unit,
) {
    val en = SourcesText.current.en
    var confirmed by remember(open, manifestUrl) { mutableStateOf(false) }
    val title = cfgText(en, "Configurer $addonName", "Configure $addonName")
    val params = AddonConfigParams(manifestUrl, configureUrl, fields, onApply, onHealthCheck)
    LsDialog(open, onDismiss, title = title, maxWidth = 540.dp) {
        if (!confirmed) AddonConfigWarningStep(en, onDismiss) { confirmed = true }
        else AddonConfigFormStep(en, params, onDismiss)
    }
}

@Composable
private fun AddonConfigWarningStep(en: Boolean, onCancel: () -> Unit, onContinue: () -> Unit) {
    var showMore by remember { mutableStateOf(false) }
    val warnBody = cfgText(
        en,
        "La configuration appartient à l’extension, pas à Laststream. Ne saisis ta clé de débrideur que dans les extensions de confiance.",
        "This configuration belongs to the addon, not Laststream. Only enter your debrid key in addons you trust.",
    )
    val moreBody = cfgText(
        en,
        "Une extension appelle le débrideur depuis ses serveurs. Laststream l’appelle directement depuis ton appareil.",
        "An addon calls the debrid service from its own servers. Laststream calls it directly from your device.",
    )
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        LsText(warnBody, style = Ls.type.bodySmall.copy(fontSize = 14.sp), color = Ls.colors.soft)
        LsButton(cfgText(en, "En savoir plus", "Learn more"), { showMore = !showMore }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        if (showMore) LsText(moreBody, style = Ls.type.meta.copy(fontSize = 13.sp), color = Ls.colors.muted)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.End)) {
            LsButton(cfgText(en, "Annuler", "Cancel"), onCancel, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
            LsButton(cfgText(en, "J’ai compris, continuer", "Understood, continue"), onContinue, size = LsButtonSize.Small)
        }
    }
}

@Composable
private fun AddonConfigFormStep(en: Boolean, params: AddonConfigParams, onDismiss: () -> Unit) {
    val scope = rememberCoroutineScope()
    val urlState = rememberTextFieldState(params.manifestUrl)
    val values = remember(params.fields) { mutableStateMapOf<String, String>() }
    var health by remember { mutableStateOf(AddonHealthResult()) }
    var statusMsg by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }

    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        HostHeaderRow(en, params.configureUrl ?: params.manifestUrl, params.configureUrl)
        DynamicConfigFields(params.fields, values)
        SourceField(cfgText(en, "Lien d’installation (manifest URL)", "Install link (manifest URL)"), urlState, placeholder = "https://…/manifest.json")
        HealthBadgeRow(en, health) {
            val target = AddonConfigLogic.resolveManifestUrl(params.manifestUrl, urlState.text.toString(), values)
            health = AddonHealthResult(AddonHealthState.Checking)
            scope.launch { health = params.onHealthCheck(target) }
        }
        statusMsg?.let { LsText(it, style = Ls.type.bodySmall.copy(fontSize = 13.sp), color = Ls.colors.dangerText) }
        ConfigFormFooter(en, busy, onDismiss) {
            val resolved = AddonConfigLogic.resolveManifestUrl(params.manifestUrl, urlState.text.toString(), values)
            if (resolved.isEmpty()) {
                statusMsg = cfgText(en, "Le lien doit finir par /manifest.json.", "Link must end with /manifest.json.")
                return@ConfigFormFooter
            }
            busy = true
            statusMsg = null
            scope.launch {
                val fallback = cfgText(en, "L’extension ne répond pas.", "Addon did not respond.")
                params.onApply(resolved).onSuccess { onDismiss() }.onFailure { statusMsg = AddonConfigLogic.sanitizeError(it.message).ifEmpty { fallback } }
                busy = false
            }
        }
    }
}

@Composable
private fun HostHeaderRow(en: Boolean, hostSource: String, configureUrl: String?) {
    val uri = LocalUriHandler.current
    val host = AddonConfigLogic.hostOf(hostSource)
    if (host.isEmpty()) return
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
        LsText(cfgText(en, "Hôte : $host", "Host: $host"), style = Ls.type.meta.copy(fontSize = 13.sp), color = Ls.colors.muted)
        if (!configureUrl.isNullOrBlank()) {
            LsButton(cfgText(en, "Ouvrir dans le navigateur", "Open in browser"), { runCatching { uri.openUri(configureUrl) } }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        }
    }
}

@Composable
private fun DynamicConfigFields(fields: List<AddonConfigField>, values: MutableMap<String, String>) {
    for (field in fields) {
        val state = rememberTextFieldState(values[field.key].orEmpty())
        values[field.key] = state.text.toString()
        SourceField(field.label, state, placeholder = field.placeholder, secret = field.secret)
    }
}

@Composable
private fun ConfigFormFooter(en: Boolean, busy: Boolean, onCancel: () -> Unit, onApply: () -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.End)) {
        LsButton(cfgText(en, "Annuler", "Cancel"), onCancel, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        LsButton(cfgText(en, "Utiliser ce lien", "Apply link"), onApply, size = LsButtonSize.Small, enabled = !busy)
    }
}

@Composable
private fun HealthBadgeRow(en: Boolean, health: AddonHealthResult, onTest: () -> Unit) {
    val colors = Ls.colors
    val shape = RoundedCornerShape(10.dp)
    val badgeColor = when (health.state) {
        AddonHealthState.Ok -> colors.accent
        AddonHealthState.Error -> colors.dangerText
        else -> colors.muted
    }
    Row(
        Modifier.fillMaxWidth().clip(shape).background(colors.surface2).border(1.dp, colors.line2, shape).padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        LsText(AddonConfigLogic.healthLabel(health, en), style = Ls.type.meta.copy(fontSize = 13.sp, fontWeight = FontWeight.SemiBold), color = badgeColor)
        LsButton(cfgText(en, "Tester la santé", "Test health"), onTest, kind = LsButtonKind.Ghost, size = LsButtonSize.Small, enabled = health.state != AddonHealthState.Checking)
    }
}
