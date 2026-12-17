package app.laststream.ui.screens.auth

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.SourcesText
import app.laststream.core.repo.Settings
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsPalette
import app.laststream.ui.design.LsPalettes
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.settings.AppPreferences

private fun onbText(en: Boolean, fr: String, enText: String): String = if (en) enText else fr

/**
 * Parcours d'onboarding premier lancement en 4 étapes (réf. apps/web/src/ui/onboarding.ts, onboardingSteps.ts) :
 * 1) Bienvenue & thème ; 2) Langues préférées ; 3) Connexion d'une source / débrideur ; 4) Prêt à regarder.
 * Skippable à chaque étape et mémorisé via [Settings].
 */
@Composable
fun OnboardingFlow(
    settings: Settings = LocalAppGraph.current.settings,
    prefs: AppPreferences? = null,
    onOpenSources: () -> Unit = {},
    onFinished: (OnboardingState) -> Unit,
) {
    val en = SourcesText.current.en
    var state by remember(settings) { mutableStateOf(OnboardingModel.load(settings)) }

    fun update(next: OnboardingState) {
        state = next
        OnboardingModel.save(settings, next)
        if (next.isFinished) onFinished(next)
    }

    AuthBackdrop {
        AuthBrand()
        AuthPanel(width = 580.dp) {
            OnboardingProgressHeader(en, state) { update(OnboardingModel.goTo(state, it)) }
            OnboardingStepBody(en, state, prefs, onOpenSources, ::update)
            OnboardingFooterActions(
                en = en,
                step = state.step,
                onBack = { update(OnboardingModel.previous(state)) },
                onSkipStep = { update(OnboardingModel.skipStep(state)) },
                onSkipAll = { update(OnboardingModel.skipAll(state)) },
                onNext = {
                    val next = if (state.step == OnboardingStep.Ready) OnboardingModel.complete(state) else OnboardingModel.next(state)
                    update(next)
                },
            )
        }
    }
}

@Composable
private fun OnboardingStepBody(
    en: Boolean,
    state: OnboardingState,
    prefs: AppPreferences?,
    onOpenSources: () -> Unit,
    update: (OnboardingState) -> Unit,
) {
    when (state.step) {
        OnboardingStep.WelcomeTheme -> WelcomeThemeStep(en, state) { paletteId ->
            prefs?.updatePalette(paletteId)
            update(state.copy(paletteId = paletteId))
        }
        OnboardingStep.Languages -> LanguagesStep(
            en = en,
            state = state,
            onAudio = { lang -> prefs?.updateAudioLang(lang); update(state.copy(audioLang = lang)) },
            onSubs = { on -> prefs?.updateSubtitlesOn(on); update(state.copy(subtitlesOn = on)) },
        )
        OnboardingStep.Source -> SourceStep(en, state, { update(state.copy(sourceChoice = it)) }, onOpenSources)
        OnboardingStep.Ready -> ReadyStep(en, state)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun OnboardingProgressHeader(en: Boolean, state: OnboardingState, onSelect: (OnboardingStep) -> Unit) {
    val colors = Ls.colors
    val stepNum = state.step.index + 1
    val total = OnboardingStep.entries.size
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
            LsText(onbText(en, "Premiers pas · Étape $stepNum/$total", "Getting started · Step $stepNum/$total"), style = Ls.type.eyebrow, color = colors.accent)
            LsText("${state.progressPercent} %", style = Ls.type.meta.copy(fontSize = 12.sp), color = colors.dim)
        }
        Box(Modifier.fillMaxWidth().height(4.dp).clip(RoundedCornerShape(4.dp)).background(colors.surface2)) {
            Box(Modifier.fillMaxWidth(state.progressPercent / 100f).height(4.dp).background(colors.accent))
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            for (s in OnboardingStep.entries) {
                StepChip(en, s, s == state.step, s in state.skippedSteps) { onSelect(s) }
            }
        }
    }
}

@Composable
private fun StepChip(en: Boolean, step: OnboardingStep, active: Boolean, skipped: Boolean, onClick: () -> Unit) {
    val prefix = if (skipped) "– " else "${step.index + 1}. "
    val kind = if (active) LsButtonKind.Primary else LsButtonKind.Ghost
    LsButton(prefix + onbText(en, step.labelFr, step.labelEn), onClick, kind = kind, size = LsButtonSize.Small)
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun WelcomeThemeStep(en: Boolean, state: OnboardingState, onPickPalette: (String) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        AuthHead(
            title = onbText(en, "Bienvenue sur Laststream !", "Welcome to Laststream!"),
            lead = onbText(en, "Quatre étapes rapides et tu lances ton premier film. Choisis d’abord ton ambiance.", "Four quick steps and you’re ready to watch. Start by choosing your favorite ambiance."),
        )
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for (palette in LsPalettes.all.take(5)) {
                PaletteChoiceChip(palette, palette.id == state.paletteId) { onPickPalette(palette.id) }
            }
        }
    }
}

@Composable
private fun PaletteChoiceChip(palette: LsPalette, selected: Boolean, onPick: () -> Unit) {
    val shape = RoundedCornerShape(10.dp)
    val bg = if (selected) Ls.colors.surface2 else Ls.colors.surface
    val border = if (selected) Ls.colors.accent else Ls.colors.line2
    val kind = if (selected) LsButtonKind.Primary else LsButtonKind.Ghost
    Row(
        Modifier.clip(shape).background(bg).border(1.dp, border, shape).padding(horizontal = 10.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(Modifier.size(14.dp).clip(CircleShape).background(Color(palette.accent)))
        LsButton(palette.name, onPick, kind = kind, size = LsButtonSize.Small)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun LanguagesStep(en: Boolean, state: OnboardingState, onAudio: (String) -> Unit, onSubs: (Boolean) -> Unit) {
    val langs = listOf("fr", "vo", "en")
    val subsLabel = if (state.subtitlesOn) onbText(en, "Activés", "Enabled") else onbText(en, "Désactivés", "Disabled")
    val subsKind = if (state.subtitlesOn) LsButtonKind.Primary else LsButtonKind.Outline
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        AuthHead(
            title = onbText(en, "Langues préférées", "Preferred languages"),
            lead = onbText(en, "Choisis ta langue audio par défaut et l’affichage des sous-titres.", "Choose your default audio language and subtitles preference."),
        )
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for (code in langs) {
                val kind = if (state.audioLang == code) LsButtonKind.Primary else LsButtonKind.Ghost
                LsButton(OnboardingModel.audioLangLabel(code, en), { onAudio(code) }, kind = kind, size = LsButtonSize.Small)
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            LsText(onbText(en, "Sous-titres automatiques :", "Automatic subtitles:"), style = Ls.type.bodySmall, color = Ls.colors.soft)
            LsButton(subsLabel, { onSubs(!state.subtitlesOn) }, kind = subsKind, size = LsButtonSize.Small)
        }
    }
}

@Composable
private fun SourceStep(en: Boolean, state: OnboardingState, onSelect: (OnboardingSourceChoice) -> Unit, onOpenSources: () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        AuthHead(
            title = onbText(en, "Connecte une source ou un débrideur", "Connect a source or debrid"),
            lead = onbText(en, "Indique à Laststream où se trouvent tes films, ou commence avec les classiques libres.", "Tell Laststream where your movies live — or watch free classics right away."),
        )
        for (choice in OnboardingSourceChoice.entries) {
            SourceChoiceRow(en, choice, choice == state.sourceChoice) { onSelect(choice) }
        }
        if (state.sourceChoice != OnboardingSourceChoice.FreeClassics) {
            LsButton(onbText(en, "Configurer mes sources", "Open Sources setup"), onOpenSources, kind = LsButtonKind.Outline, size = LsButtonSize.Small)
        }
    }
}

@Composable
private fun SourceChoiceRow(en: Boolean, choice: OnboardingSourceChoice, selected: Boolean, onSelect: () -> Unit) {
    val colors = Ls.colors
    val shape = RoundedCornerShape(10.dp)
    val bg = if (selected) colors.surface2 else colors.surface
    val border = if (selected) colors.accent else colors.line2
    val btnLabel = if (selected) onbText(en, "Choisi", "Selected") else onbText(en, "Choisir", "Choose")
    val btnKind = if (selected) LsButtonKind.Primary else LsButtonKind.Ghost
    Row(
        Modifier.fillMaxWidth().clip(shape).background(bg).border(1.dp, border, shape).padding(12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            LsText(onbText(en, choice.labelFr, choice.labelEn), style = Ls.type.body15.copy(fontWeight = FontWeight.Bold))
            LsText(onbText(en, choice.hintFr, choice.hintEn), style = Ls.type.meta.copy(fontSize = 12.sp), color = colors.muted)
        }
        LsButton(btnLabel, onSelect, kind = btnKind, size = LsButtonSize.Small)
    }
}

@Composable
private fun ReadyStep(en: Boolean, state: OnboardingState) {
    val paletteName = LsPalettes.byId(state.paletteId).name
    val audioName = OnboardingModel.audioLangLabel(state.audioLang, en)
    val sourceName = onbText(en, state.sourceChoice.labelFr, state.sourceChoice.labelEn)
    val subsValue = if (state.subtitlesOn) onbText(en, "Activés", "On") else onbText(en, "Désactivés", "Off")
    val shape = RoundedCornerShape(12.dp)
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        AuthHead(
            title = onbText(en, "Prêt à regarder !", "You’re ready to watch!"),
            lead = onbText(en, "Tes préférences sont enregistrées. Tu pourras les modifier à tout moment dans Réglages.", "Your preferences are saved. You can change them anytime in Settings."),
        )
        Column(
            Modifier.fillMaxWidth().clip(shape).background(Ls.colors.surface2).border(1.dp, Ls.colors.line2, shape).padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            LsText(onbText(en, "Thème : ", "Theme: ") + paletteName, style = Ls.type.bodySmall, color = Ls.colors.soft)
            LsText(onbText(en, "Audio : ", "Audio: ") + audioName, style = Ls.type.bodySmall, color = Ls.colors.soft)
            LsText(onbText(en, "Sous-titres : ", "Subtitles: ") + subsValue, style = Ls.type.bodySmall, color = Ls.colors.soft)
            LsText(onbText(en, "Source : ", "Source: ") + sourceName, style = Ls.type.bodySmall, color = Ls.colors.soft)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun OnboardingFooterActions(
    en: Boolean,
    step: OnboardingStep,
    onBack: () -> Unit,
    onSkipStep: () -> Unit,
    onSkipAll: () -> Unit,
    onNext: () -> Unit,
) {
    val nextLabel = if (step == OnboardingStep.Ready) onbText(en, "Commencer à regarder", "Start watching") else onbText(en, "Suivant", "Next")
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (step.index > 0) LsButton(onbText(en, "Précédent", "Back"), onBack, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
            if (step != OnboardingStep.Ready) LsButton(onbText(en, "Passer", "Skip step"), onSkipStep, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
            LsButton(onbText(en, "Ignorer le guide", "Skip guide"), onSkipAll, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        }
        LsButton(nextLabel, onNext, size = LsButtonSize.Small)
    }
}
