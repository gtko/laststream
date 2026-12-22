package app.laststream.ui.screens.auth

import app.laststream.core.repo.Settings
import app.laststream.ui.design.LsPalettes

/** Les 4 étapes du parcours d'onboarding premier lancement (réf. onboarding.ts, onboardingSteps.ts). */
enum class OnboardingStep(val index: Int, val labelFr: String, val labelEn: String) {
    WelcomeTheme(0, "Bienvenue & thème", "Welcome & theme"),
    Languages(1, "Langues préférées", "Preferred languages"),
    Source(2, "Source ou débrideur", "Source or debrid"),
    Ready(3, "Prêt à regarder", "Ready to watch"),
}

/** Choix rapide d'origine des films lors de l'étape 3 de l'onboarding. */
enum class OnboardingSourceChoice(val labelFr: String, val labelEn: String, val hintFr: String, val hintEn: String) {
    StremioAddon(
        "Extension Stremio",
        "Stremio addon",
        "Installe Torrentio, Comet ou un lien /manifest.json",
        "Install Torrentio, Comet or a /manifest.json link",
    ),
    Debrid(
        "Débrideur",
        "Debrid service",
        "Real-Debrid, AllDebrid, TorBox ou Premiumize",
        "Real-Debrid, AllDebrid, TorBox or Premiumize",
    ),
    LocalServer(
        "Serveur local",
        "Local media server",
        "Plex, Jellyfin ou Emby, sur ton réseau ou à distance",
        "Plex, Jellyfin or Emby, on your network or remotely",
    ),
    FreeClassics(
        "Classiques libres",
        "Free classics",
        "Regarder tout de suite sans rien configurer",
        "Start watching right away with no setup",
    ),
}

/** État persistant du parcours premier lancement, mémorisé dans [Settings]. */
data class OnboardingState(
    val step: OnboardingStep = OnboardingStep.WelcomeTheme,
    val completed: Boolean = false,
    val dismissed: Boolean = false,
    val skippedSteps: Set<OnboardingStep> = emptySet(),
    val paletteId: String = LsPalettes.DEFAULT_ID,
    val audioLang: String = "fr",
    val subtitlesOn: Boolean = true,
    val sourceChoice: OnboardingSourceChoice = OnboardingSourceChoice.FreeClassics,
) {
    val isFinished: Boolean get() = completed || dismissed

    /** Avancement en pourcentage (25 %, 50 %, 75 %, 100 %). */
    val progressPercent: Int get() = ((step.index + 1) * 100) / OnboardingStep.entries.size
}

/**
 * Logique pure et persistance du parcours d'onboarding premier lancement (4 étapes skippables, mémorisées via [Settings]).
 */
object OnboardingModel {
    const val STORAGE_KEY = "laststream.onboarding.v1"

    fun load(settings: Settings): OnboardingState {
        val raw = settings.get(STORAGE_KEY) ?: return OnboardingState()
        val parts = raw.split('|')
        if (parts.size < 8) return OnboardingState()
        return OnboardingState(
            step = OnboardingStep.entries.firstOrNull { it.name == parts[0] } ?: OnboardingStep.WelcomeTheme,
            completed = parts[1] == "1",
            dismissed = parts[2] == "1",
            skippedSteps = parts[3].split(',').mapNotNull { n -> OnboardingStep.entries.firstOrNull { it.name == n } }.toSet(),
            paletteId = parts[4].ifBlank { LsPalettes.DEFAULT_ID },
            audioLang = parts[5].ifBlank { "fr" },
            subtitlesOn = parts[6] != "0",
            sourceChoice = OnboardingSourceChoice.entries.firstOrNull { it.name == parts[7] } ?: OnboardingSourceChoice.FreeClassics,
        )
    }

    fun save(settings: Settings, state: OnboardingState) {
        val encoded = listOf(
            state.step.name,
            if (state.completed) "1" else "0",
            if (state.dismissed) "1" else "0",
            state.skippedSteps.joinToString(",") { it.name },
            state.paletteId,
            state.audioLang,
            if (state.subtitlesOn) "1" else "0",
            state.sourceChoice.name,
        ).joinToString("|")
        settings.set(STORAGE_KEY, encoded)
    }

    /** Vrai si le parcours premier lancement doit s'afficher (ni terminé ni ignoré). */
    fun shouldShow(settings: Settings): Boolean = !load(settings).isFinished

    fun next(state: OnboardingState): OnboardingState {
        val all = OnboardingStep.entries
        val nextIndex = state.step.index + 1
        return if (nextIndex >= all.size) state.copy(completed = true) else state.copy(step = all[nextIndex])
    }

    fun previous(state: OnboardingState): OnboardingState {
        val prevIndex = (state.step.index - 1).coerceAtLeast(0)
        return state.copy(step = OnboardingStep.entries[prevIndex])
    }

    fun skipStep(state: OnboardingState): OnboardingState = next(state.copy(skippedSteps = state.skippedSteps + state.step))

    fun skipAll(state: OnboardingState): OnboardingState = state.copy(dismissed = true)

    fun complete(state: OnboardingState): OnboardingState = state.copy(completed = true, step = OnboardingStep.Ready)

    fun goTo(state: OnboardingState, step: OnboardingStep): OnboardingState = state.copy(step = step)

    fun reset(settings: Settings) {
        settings.set(STORAGE_KEY, null)
    }

    /** Libellé lisible d'un code langue audio. */
    fun audioLangLabel(code: String, en: Boolean = false): String = when (code) {
        "fr" -> if (en) "French (VF)" else "Français (VF)"
        "en" -> if (en) "English" else "Anglais"
        "vo" -> if (en) "Original audio (VOST)" else "Version originale (VOST)"
        else -> code.uppercase()
    }
}
