package app.laststream.ui.screens.settings

import androidx.compose.foundation.text.input.TextFieldState
import app.laststream.core.demo.DemoGraph
import app.laststream.core.i18n.Strings
import app.laststream.core.model.ProfilePrefs
import app.laststream.ui.design.LsPalettes
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Recherche des Réglages, ambiances personnelles (« Mes ambiances ») et données de l'appareil : logique pure. */
class SettingsExtrasLogicTest {
    @BeforeTest fun fr() { Strings.current = Strings.forLanguage("fr") }

    private val entries = listOf(
        SettingEntry(SettingsSection.Playback, "Passer l’intro", "générique d’ouverture"),
        SettingEntry(SettingsSection.Playback, "Enchaîner l’épisode suivant", "générique de fin"),
        SettingEntry(SettingsSection.Family, "Code parental", "PIN enfant"),
    )

    @Test fun replieAccentsEtMajuscules() {
        assertEquals("generique d'ouverture", foldText("Générique d’ouverture"))
        assertEquals("ca", foldText("ÇA"))
    }

    @Test fun libelleAvantDescription() {
        val hits = searchSettings("generique", entries + SettingEntry(SettingsSection.Device, "Générique", ""))
        assertEquals("Générique", hits.first().label)
        assertEquals(3, hits.size)
    }

    @Test fun tousLesMotsSontExiges() {
        assertEquals(listOf("Passer l’intro"), searchSettings("intro passer", entries).map { it.label })
        assertTrue(searchSettings("intro parental", entries).isEmpty())
        assertTrue(searchSettings("   ", entries).isEmpty())
        assertEquals(listOf("Code parental"), searchSettings("pin", entries).map { it.label })
    }

    @Test fun huitResultatsAuPlus() {
        val many = (1..20).map { SettingEntry(SettingsSection.Playback, "Réglage $it") }
        assertEquals(MAX_SETTING_HITS, searchSettings("reglage", many).size)
    }

    @Test fun indexLimiteAuxRubriquesDuProfil() {
        val kid = settingsIndex(SettingsSection.entries.filter { it != SettingsSection.Home })
        assertFalse(kid.any { it.section == SettingsSection.Home })
        assertTrue(settingsIndex(SettingsSection.entries).any { it.section == SettingsSection.Home })
        assertTrue(kid.any { it.more && it.section == SettingsSection.Playback })
    }

    @Test fun miseEnEvidenceEffaceeParSaCible() {
        val hl = SettingsHighlight()
        hl.show(SettingEntry(SettingsSection.Playback, "Masquer les spoilers", more = true))
        assertEquals("Masquer les spoilers", hl.label)
        assertTrue(hl.expandMore)
        hl.clear("Autre")
        assertNotNull(hl.label)
        hl.clear("Masquer les spoilers")
        assertNull(hl.label)
        assertFalse(hl.expandMore)
    }

    @Test fun ambianceValidee() {
        val p = assertNotNull(CustomPalettes.sanitize("  Mer <b>  ", "#001122", "#112233", "#EEEEEE", "#33ccff", "Fraunces"))
        assertEquals("Mer b", p.name)
        assertEquals("perso-mer-b", p.id)
        assertEquals(0xFF001122, p.bg)
        assertEquals("Fraunces", p.fontTitle)
        assertFalse(p.light)
        assertNull(CustomPalettes.sanitize("x", "#00112", "#112233", "#eeeeee", "#33ccff"))
        assertNull(CustomPalettes.sanitize("x", null, "#112233", "#eeeeee", "#33ccff"))
        val light = assertNotNull(CustomPalettes.sanitize("", "#ffffff", "#f0f0f0", "#111111", "#ff0000", "Inconnue"))
        assertEquals("Mon ambiance", light.name)
        assertTrue(light.light)
        assertNull(light.fontTitle)
        assertEquals("perso-ambiance", CustomPalettes.idOf("!!!"))
        assertEquals("perso-ete-a-l-ecran", CustomPalettes.idOf("Été à l’écran"))
    }

    @Test fun codeDePartageAllerRetour() {
        val p = CustomPalettes.sanitize("Mer", "#001122", "#112233", "#eeeeee", "#33ccff", "Outfit")!!
        val code = CustomPalettes.encode(p)
        assertTrue(code.startsWith("lstheme1."))
        assertEquals(p, CustomPalettes.decode(code))
        assertEquals(p, CustomPalettes.decode("https://laststream.app/?theme=$code"))
        assertEquals(p, CustomPalettes.decode(CustomPalettes.toJson(p).toString()))
        assertNull(CustomPalettes.decode("""{"format":"autre","name":"x"}"""))
        assertNull(CustomPalettes.decode("n'importe quoi"))
        assertNull(CustomPalettes.decode("lstheme1.!!!!!!!!!!"))
    }

    @Test fun listeEnregistreeRevalidee() {
        val a = CustomPalettes.sanitize("A", "#000000", "#111111", "#ffffff", "#ff0000")!!
        val b = CustomPalettes.sanitize("B", "#000000", "#111111", "#ffffff", "#00ff00")!!
        val list = CustomPalettes.upsert(CustomPalettes.upsert(emptyList(), a), b)
        assertEquals(listOf(b, a), list)
        assertEquals(list, CustomPalettes.read(CustomPalettes.write(list)))
        assertEquals(listOf(a.copy(accent = 0xFF0000FF), b), CustomPalettes.upsert(list, a.copy(accent = 0xFF0000FF)))
        assertTrue(CustomPalettes.read("pas du json").isEmpty())
        assertTrue(CustomPalettes.read(null).isEmpty())
        assertEquals(1, CustomPalettes.read("""[{"name":"A","colors":{"bg":"#000000","surface":"#111111","text":"#ffffff","accent":"#ff0000"}},{"name":"bad"}]""").size)
        val nine = (1..9).fold(emptyList<app.laststream.ui.design.LsPalette>()) { l, i -> CustomPalettes.upsert(l, a.copy(id = "perso-$i")) }
        assertEquals(CustomPalettes.MAX, nine.size)
        assertEquals(a, CustomPalettes.find(a.id, list))
        assertEquals(LsPalettes.byId("nord"), CustomPalettes.find("nord", list))
        assertEquals(LsPalettes.byId(null), CustomPalettes.find("perso-inconnue", list))
    }

    @Test fun preferencesGardentEtRetirentLesAmbiances() {
        val g = DemoGraph()
        val prefs = AppPreferences(g.settings)
        val p = CustomPalettes.sanitize("Mer", "#001122", "#112233", "#eeeeee", "#33ccff")!!
        prefs.saveCustomPalette(p)
        assertEquals(p.id, prefs.paletteId)
        assertEquals(p, prefs.palette)
        assertEquals(listOf(p), AppPreferences(g.settings).customPalettes)
        val snap = PrefsMapping.snapshot(prefs)
        assertEquals(listOf(p), CustomPalettes.read(snap.customPalettes))
        prefs.removeCustomPalette(p.id)
        assertEquals(LsPalettes.DEFAULT_ID, prefs.paletteId)
        assertTrue(prefs.customPalettes.isEmpty())
        PrefsMapping.apply(ProfilePrefs(palette = p.id, customPalettes = snap.customPalettes), prefs)
        assertEquals(p, prefs.palette)
    }

    @Test fun brouillonEtContraste() {
        val fields = listOf("#000000", "#111111", "#ffffff", "#ff5a36").map { TextFieldState(it) }
        val d = assertNotNull(draftOf(TextFieldState("Nuit"), fields, "Sora"))
        assertNull(d.fontTitle)
        assertTrue(contrastLine(CustomPalettes.textContrast(d)).startsWith("Texte bien lisible, contraste 21"))
        assertTrue(contrastLine(1.5).startsWith("Texte peu contrasté (1,5 sur 1)"))
        assertNull(draftOf(TextFieldState("Nuit"), fields.take(3) + TextFieldState("rouge"), "Sora"))
    }

    @Test fun collectionsFiltrees() {
        val cols = listOf(
            app.laststream.core.model.AvatarCollection("pk", "Pokémon", family = "Jeux"),
            app.laststream.core.model.AvatarCollection("mv", "Marvel", family = "Films"),
        )
        assertEquals(listOf("pk"), filterCollections(cols, "poke").map { it.id })
        assertEquals(listOf("mv"), filterCollections(cols, "films marv").map { it.id })
        assertEquals(2, filterCollections(cols, " ").size)
        assertTrue(filterCollections(cols, "disney").isEmpty())
    }

    @Test fun etatDesBillets() {
        val t = app.laststream.core.model.ReferralTicket("t", 1000, "free", "u")
        assertEquals("Disponible", ticketLine(t))
        assertEquals("Envoyé", ticketLine(t.copy(state = "sent")))
        assertEquals("Envoyé · valable jusqu’au 2026-12-29", ticketLine(t.copy(state = "sent", expiresAt = "2026-12-29T10:00:00Z")))
        assertEquals("Utilisé par Zoé", ticketLine(t.copy(state = "used", invitee = "Zoé")))
        assertEquals("Utilisé par —", ticketLine(t.copy(state = "used")))
        assertTrue(ticketLine(t.copy(state = "revoked")).startsWith("Révoqué"))
    }

    @Test fun interfaceTvSurOrdinateur() {
        val g = DemoGraph()
        val prefs = AppPreferences(g.settings)
        assertEquals(app.laststream.ui.design.LsDevice.Desktop, prefs.deviceFor(app.laststream.ui.design.LsDevice.Desktop))
        prefs.updateTvUi(true)
        assertEquals(app.laststream.ui.design.LsDevice.Tv, prefs.deviceFor(app.laststream.ui.design.LsDevice.Desktop))
        assertEquals(app.laststream.ui.design.LsDevice.Phone, prefs.deviceFor(app.laststream.ui.design.LsDevice.Phone))
        assertTrue(AppPreferences(g.settings).tvUi)
        prefs.updateTvUi(false)
        assertNull(g.settings.get(AppPreferences.TV_UI))
    }

    @Test fun nombreDeTitres() {
        assertEquals("3 titre(s)", libraryCount(3))
        Strings.current = Strings.forLanguage("en")
        assertEquals("3 title(s)", libraryCount(3))
    }
}
