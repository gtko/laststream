package app.laststream.ui.screens.settings

import app.laststream.core.demo.DemoGraph
import app.laststream.core.i18n.Strings
import app.laststream.core.model.Account
import app.laststream.core.model.AvatarCatalog
import app.laststream.core.model.AvatarChoice
import app.laststream.core.model.AvatarCollection
import app.laststream.core.model.GenreRule
import app.laststream.core.model.LangPrefs
import app.laststream.core.model.Profile
import app.laststream.core.model.ProfileDraft
import app.laststream.core.model.ProfilePrefs
import app.laststream.core.model.SyncService
import app.laststream.core.model.SyncState
import app.laststream.core.settings.InMemorySettings
import app.laststream.ui.design.LsPalettes
import app.laststream.ui.screens.auth.canAddProfile
import app.laststream.ui.screens.auth.normalizeInviteCode
import app.laststream.ui.screens.auth.signupInputError
import androidx.compose.ui.text.input.KeyboardType
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Logique des Réglages : formulaire de profil, correspondances avec le compte, réglages synchronisés, inscription. */
class SettingsLogicTest {
    @BeforeTest fun fr() { Strings.current = Strings.forLanguage("fr") }

    private val kid = Profile("k", "Léo", kid = true, kidMaxAge = 10)
    private val main = Profile("m", "Alex", color = "#ff5a36", isMain = true, avatar = "col:a:b", hasPin = true)

    // ---------- formulaire de profil ----------

    @Test fun formulaireDepuisUnProfil() {
        val f = ProfileForm.of(kid)
        assertEquals("Léo", f.name)
        assertEquals(PROFILE_COLORS.first(), f.color)
        assertTrue(f.kid)
        assertEquals(10, f.kidMaxAge)
        assertEquals(12, ProfileForm.of(null).kidMaxAge)
        assertEquals("col:a:b", ProfileForm.of(main).avatar)
    }

    @Test fun erreursDeSaisieDuProfil() {
        val ok = ProfileForm("Alex", "#ff5a36", null, false, 12)
        assertNull(profileFormError(ok, needsParental = false))
        assertNotNull(profileFormError(ok.copy(name = "  "), false))
        assertNotNull(profileFormError(ok.copy(name = "x".repeat(25)), false))
        assertNotNull(profileFormError(ok.copy(pin = "12a4"), false))
        assertNull(profileFormError(ok.copy(pin = "1234"), false))
        assertNotNull(profileFormError(ok, needsParental = true))
        assertNull(profileFormError(ok.copy(parentalPin = "0000"), true))
    }

    @Test fun creationEnvoieTout() {
        val d = profileDraftOf(null, ProfileForm(" Zoé ", "#19c3a6", "col:x:y", true, 16, pin = ""), owner = true)
        assertEquals(ProfileDraft(name = "Zoé", color = "#19c3a6", avatar = "col:x:y", kid = true, kidMaxAge = 16), d)
        val adult = profileDraftOf(null, ProfileForm("Max", "#19c3a6", null, false, 16, pin = "1234"), owner = true)
        assertNull(adult.kidMaxAge)
        assertEquals("1234", adult.pin)
    }

    @Test fun modificationEnvoieSeulementCeQuiChange() {
        assertTrue(profileDraftOf(main, ProfileForm.of(main).copy(color = "#FF5A36"), owner = true).isEmpty())
        val d = profileDraftOf(main, ProfileForm.of(main).copy(name = "Alexis", avatar = null, clearPin = true), owner = true)
        assertEquals("Alexis", d.name)
        assertTrue(d.clearAvatar)
        assertTrue(d.clearPin)
        // Un profil non principal ne renomme pas et ne change pas « enfant ».
        val self = profileDraftOf(kid, ProfileForm.of(kid).copy(name = "Autre", kid = false, color = "#7b5bf5"), owner = false)
        assertNull(self.name)
        assertNull(self.kid)
        assertEquals("#7b5bf5", self.color)
        val age = profileDraftOf(kid, ProfileForm.of(kid).copy(kidMaxAge = 16), owner = true)
        assertEquals(16, age.kidMaxAge)
    }

    @Test fun droitsDeLEditeur() {
        assertFalse(canEditKid(main, owner = true))
        assertTrue(canEditKid(kid, owner = true))
        assertFalse(canEditKid(kid, owner = false))
        assertTrue(needsParentalPin(null, true, main.copy(hasPin = false), kid = true))
        assertFalse(needsParentalPin(null, true, main, kid = true))
        assertFalse(needsParentalPin(kid, true, null, kid = true))
        val p = previewOf(null, "", "#000000", null)
        assertEquals("?", p.name)
        assertEquals("#000000", p.color)
    }

    @Test fun ajoutDepuisQuiRegarde() {
        assertTrue(canAddProfile(Account("a", "alex", emptyList())))
        assertTrue(canAddProfile(Account("a", "alex", listOf(main.copy(hasPin = false)))))
        assertFalse(canAddProfile(Account("a", "alex", listOf(main))))
        assertFalse(canAddProfile(Account("a", "alex", List(5) { Profile("p$it", "P", isMain = it == 0) })))
        assertFalse(canAddProfile(Account("a", "alex", emptyList(), locked = true)))
    }

    // ---------- inscription ----------

    @Test fun codeDInvitation() {
        assertEquals("LS-AB12-CD34-EF56", normalizeInviteCode(" ls-ab12-cd34-ef56 "))
        assertEquals("abcd_1234", normalizeInviteCode("abcd_1234"))
        assertEquals("tok3n", normalizeInviteCode("https://app.laststream.app/?invite=tok3n"))
        assertEquals("joinme", normalizeInviteCode("https://app.laststream.app/#/join/joinme"))
        assertEquals("", normalizeInviteCode("??"))
    }

    @Test fun saisieDInscription() {
        assertNull(signupInputError("Camille", "motdepasse"))
        assertNotNull(signupInputError("ca", "motdepasse"))
        assertNotNull(signupInputError("camille", "court"))
    }

    // ---------- services reliés, apparence, avatars, champs ----------

    @Test fun lignesDeSynchro() {
        assertEquals("Trakt", serviceName(SyncService.Trakt))
        assertEquals("Simkl", serviceName(SyncService.Simkl))
        assertEquals("Non relié", syncLine(SyncState(SyncService.Trakt, true)))
        assertTrue(syncLine(SyncState(SyncService.Trakt, true, true, "alex", lastError = "x")).contains("échec"))
        assertTrue(syncLine(SyncState(SyncService.Trakt, true, true, "alex", lastSyncAt = "2026-12-01T10:00:00Z")).contains("2026-12-01"))
        assertEquals("Relié à alex", syncLine(SyncState(SyncService.Simkl, true, true, "alex")))
    }

    @Test fun etiquettesDesAmbiances() {
        assertEquals("MIT", paletteTag(credited = true, light = false))
        assertEquals("Clair", paletteTag(false, true))
        assertEquals("Maison", paletteTag(false, false))
    }

    @Test fun avatarsPourEnfant() {
        val cat = AvatarCatalog(
            collections = listOf(AvatarCollection("a", "A", kid = true), AvatarCollection("b", "B")),
            featured = listOf(AvatarChoice("col:a:x", "X", "u"), AvatarChoice("col:b:y", "Y", "v")),
        )
        assertEquals(listOf("a"), avatarCollections(cat, kid = true).map { it.id })
        assertEquals(listOf("col:a:x"), featuredFor(cat, kid = true).map { it.value })
        assertEquals(2, featuredFor(cat, kid = false).size)
    }

    @Test fun genresDeChamps() {
        assertEquals(4, maxLengthOf(FieldKind.Pin))
        assertEquals(7, maxLengthOf(FieldKind.Hex))
        assertEquals(256, maxLengthOf(FieldKind.Text))
        assertEquals(KeyboardType.NumberPassword, keyboardOf(FieldKind.Pin))
        assertEquals(KeyboardType.Password, keyboardOf(FieldKind.Password))
        assertEquals(KeyboardType.Ascii, keyboardOf(FieldKind.Hex))
    }

    // ---------- correspondances ----------

    @Test fun reglesDeLangue() {
        val r = GenreRule(true, "vo", "main", false)
        assertEquals(r, PrefsMapping.decodeRule(PrefsMapping.encodeRule(r)))
        assertEquals(GenreRule(), PrefsMapping.decodeRule("bad"))
        assertEquals("fr", PrefsMapping.mineOf("vo"))
        assertEquals("same", PrefsMapping.presetOf(GenreRule(), "fr"))
        assertEquals("dub", PrefsMapping.presetOf(PrefsMapping.ruleOf("dub", GenreRule()), "fr"))
        assertEquals("vost", PrefsMapping.presetOf(PrefsMapping.ruleOf("vost", GenreRule()), "fr"))
        assertEquals("vo", PrefsMapping.presetOf(PrefsMapping.ruleOf("vo", GenreRule()), "fr"))
        assertEquals("custom", PrefsMapping.presetOf(GenreRule(true, "de", "it", true), "fr"))
        assertEquals(r, PrefsMapping.ruleOf("custom", r))
        assertFalse(PrefsMapping.ruleOf("same", r).on)
    }

    @Test fun scenesSensiblesGenresQualiteCouleurs() {
        assertEquals(setOf("blood") to "hide", PrefsMapping.sensitiveOf(PrefsMapping.sensitiveJson(setOf("blood", "x"), "hide")))
        assertEquals(emptySet<String>() to "blur", PrefsMapping.sensitiveOf("{oops"))
        assertEquals("16,anime", PrefsMapping.toggleGenres("16", listOf("anime"), banned = true))
        assertEquals("16", PrefsMapping.toggleGenres("16,anime", listOf("anime"), banned = false))
        assertEquals(listOf("1", "2"), PrefsMapping.genresOf(" 1, 2,,1"))
        assertEquals("eco", PrefsMapping.qualityOf("720p"))
        assertEquals("", PrefsMapping.qualityOf("1080p"))
        assertEquals("2160p", PrefsMapping.capOf("best"))
        assertNull(PrefsMapping.capOf("x"))
        assertEquals("#FF5A36", PrefsMapping.hexOf(0xFFFF5A36))
        assertEquals(0xFFFF5A36, PrefsMapping.argbOf("#ff5a36"))
        assertNull(PrefsMapping.argbOf("#fff"))
    }

    @Test fun instantaneEtApplicationAllerRetour() {
        val a = AppPreferences(InMemorySettings()).apply { load("p1") }
        a.options.skipIntro.setOn(true)
        a.options.region.set("BE")
        a.options.homeGenres.set("16,27")
        a.options.trailerAutoplay.setOn(false)
        a.updateAutoNext(false)
        a.updatePlayMode(AppPreferences.PlayMode.Choose)
        a.options.themeId.set("teal")
        val snap = PrefsMapping.snapshot(a)
        assertEquals(true, snap.skipIntro)
        assertEquals("BE", snap.region)
        assertEquals(listOf("16", "27"), snap.homeGenres)
        assertEquals(false, snap.trailerAutoplay)
        assertEquals(false, snap.autoplay)
        assertEquals("#19C3A6", snap.accent)
        assertNull(snap.langDubOnly)

        val b = AppPreferences(InMemorySettings()).apply { load("p2") }
        PrefsMapping.apply(snap.copy(langPrefs = LangPrefs(audio = "en", learn = true), langDubOnly = true, palette = null), b)
        assertTrue(b.options.skipIntro.on)
        assertEquals("BE", b.options.region.value)
        assertEquals("16,27", b.options.homeGenres.value)
        assertEquals("en", b.audioLang)
        assertTrue(b.options.learn.on)
        assertEquals("1", b.options.dubOnly.value)
        assertEquals(AppPreferences.PlayMode.Choose, b.playMode)
        assertEquals(LsPalettes.DEFAULT_ID, b.paletteId)
        assertEquals(0xFF19C3A6, b.accent)
        PrefsMapping.apply(ProfilePrefs(themeId = "laststream"), b)
        assertNull(b.accent)
        assertEquals("", b.options.sensitive.value)
    }

    @Test fun modeEconomie() {
        val a = AppPreferences(InMemorySettings())
        assertTrue(a.lite(tv = true))
        assertFalse(a.lite(tv = false))
        a.options.perfMode.set("lite")
        assertTrue(a.lite(false))
        a.options.perfMode.set("full")
        assertFalse(a.lite(true))
    }

    @Test fun reglageParProfilEtAppareil() {
        val s = InMemorySettings()
        var changes = 0
        val o = ProfileOptions(s) { changes++ }
        o.load("p1")
        o.skipIntro.setOn(true)
        o.perfMode.set("lite")
        assertEquals("1", s.get("laststream.skipIntro.p1"))
        assertEquals("lite", s.get("laststream.perf"))
        assertEquals(1, changes)
        o.skipIntro.receive(null)
        assertEquals("0", o.skipIntro.value)
        assertNull(s.get("laststream.skipIntro.p1"))
        assertEquals(4, o.rules.size)
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    @Test fun synchroAvecLeCompte() = runTest {
        val g = DemoGraph()
        g.auth.signIn("", "")
        val a = AppPreferences(InMemorySettings())
        a.load("p1")
        a.bind(g.accounts, this)
        a.options.skipRecap.setOn(true)
        a.options.lateNight.setOn(false)
        advanceTimeBy(AppPreferences.PUSH_DELAY_MS + 1)
        runCurrent()
        val saved = g.accounts.prefsOf("p1")
        assertEquals(true, saved?.skipRecap)
        assertEquals(false, saved?.lateNight)
        // Un autre appareil relit les réglages du compte.
        val other = AppPreferences(InMemorySettings())
        other.load("p1")
        other.bind(g.accounts, this)
        other.pull()
        assertTrue(other.options.skipRecap.on)
        assertFalse(other.options.lateNight.on)
        advanceTimeBy(AppPreferences.PUSH_DELAY_MS + 1)
        runCurrent()
    }

    @Test fun codeParental() = runTest {
        val g = DemoGraph()
        g.auth.signIn("", "")
        assertTrue(saveParentalPin(g.accounts, "p1", "12").second)
        val ok = saveParentalPin(g.accounts, "p1", "1234")
        assertFalse(ok.second)
        assertTrue(g.auth.state.value.let { (it as app.laststream.core.repo.AuthState.SignedIn).account.profiles.first { p -> p.id == "p1" }.hasPin })
    }
}
