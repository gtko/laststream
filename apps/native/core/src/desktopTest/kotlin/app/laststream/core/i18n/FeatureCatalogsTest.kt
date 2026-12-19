package app.laststream.core.i18n

import java.lang.reflect.Modifier
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlin.test.fail

/**
 * Catalogues des lots (Social, Sources, TV, Soirée, Statistiques, Explorer) : chaque libellé existe en français et en
 * anglais, n'est jamais vide, et les deux langues ne se confondent pas (au moins 80 % de libellés différents).
 */
class FeatureCatalogsTest {

    /** Valeurs de tous les accesseurs publics sans paramètre qui rendent un texte, par nom. */
    private fun labels(catalog: Any): Map<String, String> =
        catalog.javaClass.methods
            .filter { it.parameterCount == 0 && it.returnType == String::class.java && !Modifier.isStatic(it.modifiers) }
            .filter { it.name.startsWith("get") && it.name != "getClass" }
            .associate { it.name to it.invoke(catalog) as String }

    /** Valeur d'exemple d'un paramètre de gabarit (texte, nombre, booléen), null si le type n'est pas simple. */
    private fun sample(type: Class<*>): Any? = when (type) {
        String::class.java -> "Drame"
        Int::class.javaPrimitiveType, Int::class.javaObjectType -> 2
        Long::class.javaPrimitiveType, Long::class.javaObjectType -> 3L
        Double::class.javaPrimitiveType, Double::class.javaObjectType -> 1.5
        Boolean::class.javaPrimitiveType, Boolean::class.javaObjectType -> true
        else -> null
    }

    /** Gabarits à paramètres simples (`fun near(from: String)`…) : rendus avec des valeurs d'exemple, jamais vides. */
    private fun templates(catalog: Any): Map<String, String> =
        catalog.javaClass.declaredMethods
            .filter { Modifier.isPublic(it.modifiers) && !Modifier.isStatic(it.modifiers) && it.parameterCount > 0 }
            .filter { it.returnType == String::class.java || it.returnType == Pair::class.java }
            .mapNotNull { m ->
                val args = m.parameterTypes.map { sample(it) ?: return@mapNotNull null }
                m.name to m.invoke(catalog, *args.toTypedArray()).toString()
            }.toMap()

    private fun check(name: String, fr: Any, en: Any) {
        listOf(fr, en).forEach { c -> templates(c).forEach { (k, v) -> if (v.isBlank()) fail("$name.$k() est vide") } }
        val f = labels(fr)
        val e = labels(en)
        assertTrue(f.size >= 5, "$name : catalogue trop court (${f.size})")
        assertEquals(f.keys, e.keys, "$name : mêmes clés dans les deux langues")
        (f + e.mapKeys { it.key + " (en)" }).forEach { (k, v) -> if (v.isBlank()) fail("$name.$k est vide") }
        val different = f.count { (k, v) -> e[k] != v }
        assertTrue(different * 5 >= f.size * 4, "$name : seulement $different/${f.size} libellés traduits")
    }

    @Test
    fun socialEnDeuxLangues() = check("SocialStrings", SocialStrings.forCode("fr"), SocialStrings.forCode("en-GB"))

    @Test
    fun sourcesEnDeuxLangues() = check("SourcesText", SourcesText.of("fr"), SourcesText.of("en"))

    @Test
    fun tvEnDeuxLangues() = check("TvStrings", TvStrings.fr, TvStrings.en)

    @Test
    fun soireeEnDeuxLangues() = check("DiscoveryText", DiscoveryText.of(Strings.fr), DiscoveryText.of(Strings.en))

    @Test
    fun statistiquesEnDeuxLangues() = check("InsightsText", InsightsText.of(Strings.fr), InsightsText.of(Strings.en))

    @Test
    fun explorerEnDeuxLangues() = check("ExploreText", ExploreText.of(Strings.fr), ExploreText.of(Strings.en))

    @Test
    fun visagesEnDeuxLangues() = check("WhoStrings", WhoStrings.forCode("fr"), WhoStrings.forCode("en"))

    @Test
    fun branchesDesGabarits() {
        val ids = listOf("Night", "Marathon", "Series", "Cinephile", "Nostalgic", "Explorer", "Weekend", "Loyal", "Autre")
        for (lang in listOf(Strings.fr, Strings.en)) {
            val insights = InsightsText.of(lang)
            val personas = ids.map { insights.persona(it, "Drame") }
            assertEquals(ids.size, personas.toSet().size, "un profil cinéphile distinct par identifiant")
            val explore = ExploreText.of(lang)
            val roles = listOf("Directing", "Writing", "Production", "Sound", "Camera", "Editing", null)
            assertEquals(roles.size, roles.map { explore.role(it, 0) }.toSet().size, "un métier par département")
            assertTrue(explore.born("1 janv. 1970", null, false).isNotBlank())
            assertTrue(explore.bornDied("1970", "2020", 50).contains("50"))
            assertEquals(3, listOf("top", "new", "best").map { explore.serviceRow(it) }.toSet().size)
        }
        assertEquals("Actrice", ExploreText.of(Strings.fr).role(null, 1))
        assertEquals("Director", ExploreText.of(Strings.en).role("Directing", 1))
        assertTrue(InsightsText.of(Strings.fr).persona("Loyal", "Horreur").first.contains("Horreur"))
    }

    /** Un libellé distinct et non vide par clé connue, plus le repli pour une clé inconnue. */
    private fun distinct(keys: List<String?>, render: (String?) -> String) {
        val values = keys.map(render)
        values.forEach { assertTrue(it.isNotBlank()) }
        assertEquals(keys.size, values.toSet().size, "libellés distincts : $values")
    }

    @Test
    fun libellesParCle() {
        for (lang in listOf(Strings.fr, Strings.en)) {
            val sources = SourcesText.of(lang.code)
            distinct(listOf("invalid_url", "duplicate", "missing_fields", "missing_key", "denied", "server_unreachable", "plex_unreachable", "main_profile_only", null)) { sources.error(it) }
            distinct(
                listOf("LinkExpired", "ResolveFailed", "Content", "Network", "RangeMismatch", "QuotaExceeded", "StoreFull", "StoreFailed", "Cancelled", null),
            ) { sources.downloadError(it) }
            val explore = ExploreText.of(lang)
            distinct(listOf("FR", "US", "GB", "DE", "ES", "IT", "JP", "KR", "CN", "IN", "SE", "MX", "BR")) { explore.countryLabel(it!!) }
            assertEquals("Canada", explore.countryLabel("CA"))
            distinct(
                listOf(
                    "action", "adventure", "animation", "comedy", "crime", "documentary", "drama", "family", "fantasy", "war",
                    "history", "horror", "music", "mystery", "romance", "scifi", "thriller", "western",
                ),
            ) { explore.genreLabel(it!!) }
            val discovery = DiscoveryText.of(lang)
            distinct(listOf("leger", "frissons", "pleurer", "famille", "adrenaline", "evasion", "enigme")) { discovery.moodLabel(it!!) }
            distinct(listOf("rire", "frissons", "epique", "emotion", "action")) { discovery.sceneMood(it!!) }
            val insights = InsightsText.of(lang)
            distinct(listOf("Cinema", "Streaming", "Physical", "Tv")) { insights.release(it!!) }
            assertEquals(7, insights.weekdaysShort.toSet().size)
        }
    }

    @Test
    fun catalogueDesSources() {
        for (en in listOf(false, true)) {
            listOf("files", "servers", "cloud", "addons", "tv").forEach { assertTrue(SourceCatalogText.category(it, en) != it) }
            listOf("folder", "share", "link", "stremio", "m3u", "plex", "torbox").forEach { assertTrue(SourceCatalogText.name(it, en).isNotBlank()) }
            listOf("folder", "alldebrid", "gdrive", "jellyfin", "kodi").forEach { assertTrue(SourceCatalogText.description(it, en).isNotBlank(), it) }
            assertTrue(SourceCatalogText.offNote("folder", en).isNotBlank())
            assertEquals("", SourceCatalogText.offNote("plex", en))
        }
        assertEquals("inconnu", SourceCatalogText.name("inconnu", false))
        assertEquals("", SourceCatalogText.description("inconnu", true))
    }

    @Test
    fun langueEnVigueur() {
        val before = Strings.current
        try {
            Strings.current = Strings.en
            assertEquals(TvStrings.en, TvStrings.current)
            assertEquals(SocialStrings.forCode("en"), SocialStrings.current)
            assertEquals(SourcesText.of("en"), SourcesText.current)
            Strings.current = Strings.fr
            assertEquals(TvStrings.fr, TvStrings.current)
            assertEquals(SocialStrings.forCode("fr"), SocialStrings.current)
        } finally {
            Strings.current = before
        }
    }
}
