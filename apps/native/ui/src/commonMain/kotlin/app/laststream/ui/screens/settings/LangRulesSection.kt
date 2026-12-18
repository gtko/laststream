package app.laststream.ui.screens.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import app.laststream.core.model.ConditionalLangRule
import app.laststream.core.model.LangRuleAction
import app.laststream.core.model.LangRuleOrigin
import app.laststream.core.model.LangRuleTarget
import app.laststream.core.model.LangRulesEngine
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsText
import app.laststream.ui.screens.detail.tx

/**
 * Section complète « Règles de langue » (réf. `settings-langrules.ts`, `data/langRules.ts`) :
 * - « Toujours dans ma langue » (activé d'office sur un profil enfant)
 * - Règles rapides par genre (Animés, Dessins animés, Documentaires, Séries)
 * - Règles conditionnelles avancées par type & origine (ajout, suppression, activation, réordonnancement)
 */
@Composable
internal fun LangRulesSection(ctx: SettingsContext) {
    val prefs = ctx.prefs
    val o = prefs.options
    val dub = o.dubOnly.value.ifEmpty { if (ctx.kid) "1" else "0" } == "1"
    SettingsCard(
        tx("Règles de langue", "Language rules"),
        tx(
            "Du plus fort au plus faible : la langue retenue pour une série, puis les règles conditionnelles, puis les réglages ci-dessus.",
            "Strongest first: the language kept for a show, then conditional rules, then the settings above.",
        ),
    ) {
        SettingRow(
            tx("Toujours dans ma langue", "Always in my language"),
            tx(
                "Version doublée pour tous les titres, les règles ci-dessous sont ignorées. Activé d’office sur les profils enfants.",
                "Dubbed version for every title; the rules below are ignored. On by default for kids’ profiles.",
            ),
            first = true,
        ) {
            SettingSwitch(dub, tx("Toujours dans ma langue", "Always in my language")) { o.dubOnly.setOn(it) }
        }
        for ((kind, pref) in o.rules) {
            val base = PrefsMapping.decodeRule(pref.value)
            val current = PrefsMapping.presetOf(base, prefs.audioLang)
            val choices = langRulePresets() + if (current == "custom") listOf("custom" to tx("Personnalisé", "Custom")) else emptyList()
            SettingRow(genreRuleLabel(kind), genreRuleHint(kind)) {
                SettingSelect(genreRuleLabel(kind), choices, current) { if (!dub) pref.set(PrefsMapping.encodeRule(PrefsMapping.ruleOf(it, base))) }
            }
        }
    }
    ConditionalLangRulesCard(o.customLangRules, disabled = dub)
}

@Composable
private fun ConditionalLangRulesCard(pref: Pref, disabled: Boolean) {
    val rules = LangRulesEngine.decode(pref.value)
    var newTarget by remember { mutableStateOf(LangRuleTarget.Anime) }
    var newOrigin by remember { mutableStateOf(LangRuleOrigin.Japan) }
    var newAction by remember { mutableStateOf(LangRuleAction.Vostfr) }
    val save: (List<ConditionalLangRule>) -> Unit = { updated -> pref.set(LangRulesEngine.encode(updated)) }

    SettingsCard(
        tx("Règles conditionnelles avancées", "Advanced conditional rules"),
        tx(
            "Évaluées de haut en bas : la première règle active correspondant au titre s’applique (ex. Anime / Japon → VOSTFR).",
            "Evaluated top to bottom: the first active matching rule applies (e.g. Anime / Japan → VOSTFR).",
        ),
    ) {
        if (rules.isEmpty()) {
            SettingRow(
                tx("Aucune règle conditionnelle", "No conditional rules"),
                tx("Ajoute une règle ci-dessous ou charge les préréglages recommandés.", "Add a rule below or load recommended presets."),
                first = true,
            ) {
                SettingAction(tx("Charger les exemples", "Load presets"), { save(LangRulesEngine.defaultRules()) }, enabled = !disabled)
            }
        } else {
            rules.forEachIndexed { idx, rule ->
                ConditionalRuleRow(idx, rules.size, rule, disabled) { op ->
                    save(
                        when (op) {
                            is RuleRowOp.Toggle -> LangRulesEngine.toggleRule(rules, rule.id, op.on)
                            RuleRowOp.Up -> LangRulesEngine.moveUp(rules, rule.id)
                            RuleRowOp.Down -> LangRulesEngine.moveDown(rules, rule.id)
                            RuleRowOp.Delete -> LangRulesEngine.removeRule(rules, rule.id)
                        },
                    )
                }
            }
        }
        AddConditionalRuleBox(
            draft = ConditionalLangRule("", newTarget, newOrigin, newAction),
            disabled = disabled,
            onDraft = { d -> newTarget = d.target; newOrigin = d.origin; newAction = d.action },
            onAdd = { save(LangRulesEngine.addRule(rules, newTarget, newOrigin, newAction)) },
        )
    }
}

private sealed interface RuleRowOp {
    data class Toggle(val on: Boolean) : RuleRowOp
    data object Up : RuleRowOp
    data object Down : RuleRowOp
    data object Delete : RuleRowOp
}

@Composable
private fun ConditionalRuleRow(
    index: Int,
    total: Int,
    rule: ConditionalLangRule,
    disabled: Boolean,
    onOp: (RuleRowOp) -> Unit,
) {
    val summary = "#${index + 1} · ${langRuleTargetLabel(rule.target)} · ${langRuleOriginLabel(rule.origin)}"
    SettingRow(summary, langRuleActionLabel(rule.action), first = index == 0) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            SettingSwitch(rule.enabled && !disabled, summary) { if (!disabled) onOp(RuleRowOp.Toggle(it)) }
            SettingAction("↑", { onOp(RuleRowOp.Up) }, enabled = !disabled && index > 0)
            SettingAction("↓", { onOp(RuleRowOp.Down) }, enabled = !disabled && index < total - 1)
            SettingAction(tx("Supprimer", "Remove"), { onOp(RuleRowOp.Delete) }, enabled = !disabled)
        }
    }
}

@Composable
private fun AddConditionalRuleBox(
    draft: ConditionalLangRule,
    disabled: Boolean,
    onDraft: (ConditionalLangRule) -> Unit,
    onAdd: () -> Unit,
) {
    Column(
        Modifier.fillMaxWidth().padding(top = 12.dp).clip(RoundedCornerShape(12.dp)).background(Ls.colors.surface2).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        LsText(tx("Nouvelle règle", "New rule"), style = Ls.type.eyebrow, color = Ls.colors.dim, uppercase = true)
        SettingRow(tx("Type de titre", "Title type"), first = true) {
            SettingSelect(tx("Type de titre", "Title type"), LangRuleTarget.entries.map { it to langRuleTargetLabel(it) }, draft.target) { onDraft(draft.copy(target = it)) }
        }
        SettingRow(tx("Origine", "Origin")) {
            SettingSelect(tx("Origine", "Origin"), LangRuleOrigin.entries.map { it to langRuleOriginLabel(it) }, draft.origin) { onDraft(draft.copy(origin = it)) }
        }
        SettingRow(tx("Langue appliquée", "Applied language")) {
            SettingSelect(tx("Langue appliquée", "Applied language"), LangRuleAction.entries.map { it to langRuleActionLabel(it) }, draft.action) { onDraft(draft.copy(action = it)) }
        }
        SettingAction(tx("Ajouter la règle", "Add rule"), onAdd, kind = LsButtonKind.Primary, enabled = !disabled)
    }
}

internal fun langRuleTargetLabel(t: LangRuleTarget): String = when (t) {
    LangRuleTarget.Anime -> tx("Anime", "Anime")
    LangRuleTarget.Movie -> tx("Films", "Movies")
    LangRuleTarget.Series -> tx("Séries", "Series")
    LangRuleTarget.Cartoon -> tx("Dessins animés", "Cartoons")
    LangRuleTarget.Documentary -> tx("Documentaires", "Documentaries")
    LangRuleTarget.Any -> tx("Tous les titres", "All titles")
}

internal fun langRuleOriginLabel(o: LangRuleOrigin): String = when (o) {
    LangRuleOrigin.Any -> tx("Toutes origines", "Any origin")
    LangRuleOrigin.Japan -> tx("Japon (JP)", "Japan (JP)")
    LangRuleOrigin.Usa -> tx("États-Unis / UK", "USA / UK")
    LangRuleOrigin.France -> tx("France (FR)", "France (FR)")
    LangRuleOrigin.Korea -> tx("Corée (KR)", "Korea (KR)")
    LangRuleOrigin.Europe -> tx("Europe", "Europe")
}

internal fun langRuleActionLabel(a: LangRuleAction): String = when (a) {
    LangRuleAction.Dub -> tx("VF (Doublé)", "Dubbed")
    LangRuleAction.Vostfr -> tx("VOSTFR", "Subtitled (VOST)")
    LangRuleAction.Vo -> tx("VO sans sous-titres", "Original (no subs)")
    LangRuleAction.Same -> tx("Réglages par défaut", "Default settings")
}

private fun langRulePresets(): List<Pair<String, String>> = listOf(
    "same" to tx("Comme les autres titres", "Like other titles"),
    "dub" to tx("Doublé dans ma langue (VF)", "Dubbed in my language"),
    "vost" to tx("Version originale sous-titrée (VOSTFR)", "Original version with subtitles"),
    "vo" to tx("Version originale sans sous-titres", "Original version without subtitles"),
)

private fun genreRuleLabel(kind: String) = when (kind) {
    "anime" -> tx("Animés", "Anime")
    "cartoon" -> tx("Dessins animés", "Cartoons")
    "docs" -> tx("Documentaires", "Documentaries")
    else -> tx("Séries", "Series")
}

private fun genreRuleHint(kind: String): String? = when (kind) {
    "anime" -> tx("Titres d’animation japonais.", "Japanese animation.")
    "cartoon" -> tx("Animation et programmes jeunesse, hors animés.", "Animation and kids’ shows, except anime.")
    "series" -> tx("Toutes les autres séries.", "All other series.")
    else -> null
}
