package app.laststream.ui.screens.settings

import androidx.compose.runtime.Composable
import app.laststream.ui.screens.detail.tx

/**
 * Réglages › Lecture (settingsPanels.ts `playbackPanel`) : séries (intro, récapitulatif, épisode suivant, rappel tard le
 * soir), lancement, qualité ; repliés : bande-annonce, aperçus en fond, épisodes filler, spoilers, résolution, débit,
 * mémoire tampon.
 */
@Composable
internal fun PlaybackPage(ctx: SettingsContext) {
    val prefs = ctx.prefs
    val o = prefs.options
    SettingsCard(tx("Séries", "Shows")) {
        SwitchRow(tx("Passer l’intro", "Skip intro"), tx("Saute le générique d’ouverture quand il est repéré.", "Skips the opening credits when detected."), o.skipIntro, first = true)
        SwitchRow(tx("Passer le récapitulatif", "Skip recap"), tx("Saute le « précédemment » quand il est repéré.", "Skips the “previously on” when detected."), o.skipRecap)
        SettingRow(tx("Enchaîner l’épisode suivant", "Play the next episode"), tx("Lance l’épisode suivant à la fin du générique.", "Starts the next episode after the end credits.")) {
            SettingSwitch(prefs.autoNext, tx("Enchaîner l’épisode suivant", "Play the next episode")) { prefs.updateAutoNext(it) }
        }
        SwitchRow(
            tx("Rappel tard le soir", "Late-night reminder"),
            tx("Tard le soir, l’épisode suivant ne se lance pas tout seul : la carte dit à quelle heure il finirait et te demande si tu continues.", "Late at night, the next episode doesn’t start by itself: the card says when it would end and asks if you want to go on."),
            o.lateNight,
        )
    }
    SettingsCard(tx("Lancement", "Starting")) {
        val start = prefs.playMode == AppPreferences.PlayMode.Start
        SettingRow(
            tx("Quand j’appuie sur Lire", "When I press Play"),
            if (start) tx("Avec la meilleure source, sans passer par la liste.", "With the best source, without the list.") else tx("La liste des sources s’ouvre d’abord.", "The list of sources opens first."),
            first = true,
        ) {
            SettingSegmented(listOf(AppPreferences.PlayMode.Start to tx("Démarrer", "Start"), AppPreferences.PlayMode.Choose to tx("Choisir la source", "Choose the source")), prefs.playMode) { prefs.updatePlayMode(it) }
        }
    }
    SettingsCard(tx("Qualité sur cet appareil", "Quality on this device")) {
        SettingRow(tx("Qualité", "Quality"), qualityLine(o.maxResolution.value), first = true) {
            SettingSegmented(
                listOf("eco" to tx("Économie", "Saver"), "balanced" to tx("Équilibrée", "Balanced"), "best" to tx("Meilleure", "Best")),
                PrefsMapping.qualityOf(o.maxResolution.value),
            ) { PrefsMapping.capOf(it)?.let(o.maxResolution::set) }
        }
    }
    MoreSettings { PlaybackMore(ctx) }
}

@Composable
private fun PlaybackMore(ctx: SettingsContext) {
    val o = ctx.prefs.options
    SettingsCard(tx("Lancement", "Starting")) {
        val trailer = o.trailerAutoplay.value.ifEmpty { if (ctx.kid) "0" else "1" } == "1"
        SettingRow(tx("Lancer automatiquement après la bande-annonce", "Play automatically after the trailer"), tx("Sur la fiche d’un titre, la bande-annonce se lance puis enchaîne sur la lecture.", "On a title page, the trailer plays and then the title starts."), first = true) {
            SettingSwitch(trailer, tx("Lancer automatiquement après la bande-annonce", "Play automatically after the trailer")) { o.trailerAutoplay.setOn(it) }
        }
        SwitchRow(
            tx("Bandes-annonces en fond", "Background trailers"),
            tx("Aperçus vidéo muets au survol d’une affiche, sur l’accueil et derrière la fiche. Coupés d’office en mode économie et en économie de données.", "Muted video previews when hovering a poster, on the home page and behind the title page. Always off in saver mode."),
            o.ambient,
        )
    }
    SettingsCard(tx("Séries et épisodes", "Shows and episodes")) {
        SwitchRow(tx("Passer les épisodes filler (anime)", "Skip filler episodes (anime)"), tx("L’enchaînement et « prochain non vu » sautent les épisodes filler et récap repérés. Ils restent lançables à la main.", "Autoplay and “next unwatched” skip detected filler and recap episodes. You can still play them yourself."), o.skipFiller, first = true)
        SwitchRow(tx("Masquer les spoilers", "Hide spoilers"), tx("Floute le résumé et l’image des épisodes que tu n’as pas encore vus. « Révéler » les affiche.", "Blurs the summary and image of episodes you haven’t seen yet. “Reveal” shows them."), o.hideSpoilers)
    }
    SettingsCard(tx("Résolution", "Resolution")) {
        SettingRow(tx("Résolution maximale", "Maximum resolution"), tx("La source choisie d’office ne dépasse pas ce plafond tant qu’une source plus légère existe (moins de données). Tu peux toujours choisir une autre source à la main.", "The source picked for you stays under this cap while a lighter one exists (less data). You can always pick another source yourself."), first = true) {
            SettingSelect(tx("Résolution maximale", "Maximum resolution"), CAPS, o.maxResolution.value) { o.maxResolution.set(it) }
        }
        SettingHint(qualityLine(o.maxResolution.value))
    }
    SettingsCard(tx("Connexion", "Connection")) {
        SettingRow(tx("Débit de ma connexion", "My connection speed"), tx("Sert à choisir une source que ta connexion peut lire.", "Used to pick a source your connection can play."), first = true) {
            SettingSelect(tx("Débit de ma connexion", "My connection speed"), listOf("auto" to tx("Automatique (mesure)", "Automatic (measured)")) + BANDWIDTHS.map { "$it" to "$it Mb/s" }, o.bandwidth.value) { o.bandwidth.set(it) }
        }
    }
    SettingsCard(tx("Mémoire tampon", "Buffer")) {
        SettingRow(tx("Taille de la mémoire tampon", "Buffer size"), tx("Sur cet appareil. Un tampon plus grand évite les saccades sur une source lente, mais utilise plus de mémoire. Appliqué à la prochaine lecture.", "On this device. A larger buffer avoids stutters on a slow source but uses more memory. Applied at the next playback."), first = true) {
            SettingSelect(tx("Taille de la mémoire tampon", "Buffer size"), listOf("standard" to tx("Standard", "Standard"), "large" to tx("Grand", "Large"), "max" to tx("Maximum", "Maximum")), o.bufferLevel.value) { o.bufferLevel.set(it) }
        }
    }
}

/** Ligne avec interrupteur liée à un réglage. */
@Composable
internal fun SwitchRow(label: String, description: String?, pref: Pref, first: Boolean = false, enabled: Boolean = true) {
    SettingRow(label, description, first = first) {
        SettingSwitch(pref.on, label) { if (enabled) pref.setOn(it) }
    }
}

private val BANDWIDTHS = listOf(2, 5, 10, 20, 50, 100)

private val CAPS: List<Pair<String, String>> get() = listOf(
    "auto" to tx("Automatique (selon l’écran)", "Automatic (based on the screen)"), "720p" to "720p",
    "1080p" to tx("1080p · Full HD", "1080p · Full HD"), "1440p" to "1440p · 2K", "2160p" to "2160p · 4K",
)

/** « Jusqu'en 1080p » : le plafond en vigueur, en clair (settingsPreview.ts `qualityLine`). */
internal fun qualityLine(cap: String): String = when (cap) {
    "auto" -> tx("Jusqu’à la définition de ton écran", "Up to your screen’s resolution")
    "720p" -> tx("Jusqu’en 720p", "Up to 720p")
    "1080p" -> tx("Jusqu’en 1080p", "Up to 1080p")
    "1440p" -> tx("Jusqu’en 1440p", "Up to 1440p")
    else -> tx("Meilleure qualité disponible", "Best quality available")
}
