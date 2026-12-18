package app.laststream.core.model

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class LangRulesAndMigrationTest {
    @Test fun langRulesCrudAndReorder() {
        val defaults = LangRulesEngine.defaultRules()
        assertEquals(3, defaults.size)

        val added = LangRulesEngine.addRule(defaults, LangRuleTarget.Documentary, LangRuleOrigin.France, LangRuleAction.Vo)
        assertEquals(4, added.size)
        assertEquals("r4", added.last().id)

        val movedUp = LangRulesEngine.moveUp(added, "r4")
        assertEquals("r4", movedUp[2].id)
        assertEquals(movedUp, LangRulesEngine.moveUp(movedUp, "r1"))
        assertEquals(movedUp, LangRulesEngine.moveUp(movedUp, "unknown"))

        val movedDown = LangRulesEngine.moveDown(movedUp, "r1")
        assertEquals("r1", movedDown[1].id)
        assertEquals(movedDown, LangRulesEngine.moveDown(movedDown, movedDown.last().id))
        assertEquals(movedDown, LangRulesEngine.moveDown(movedDown, "unknown"))

        val toggled = LangRulesEngine.toggleRule(movedDown, "r1", false)
        assertFalse(toggled.first { it.id == "r1" }.enabled)

        val removed = LangRulesEngine.removeRule(toggled, "r4")
        assertEquals(3, removed.size)
    }

    @Test fun langRulesMatchingAndResolution() {
        val rules = listOf(
            ConditionalLangRule("r1", LangRuleTarget.Anime, LangRuleOrigin.Japan, LangRuleAction.Vostfr),
            ConditionalLangRule("r2", LangRuleTarget.Movie, LangRuleOrigin.Usa, LangRuleAction.Vo),
            ConditionalLangRule("r3", LangRuleTarget.Cartoon, LangRuleOrigin.France, LangRuleAction.Dub),
            ConditionalLangRule("r4", LangRuleTarget.Documentary, LangRuleOrigin.Europe, LangRuleAction.Vostfr),
            ConditionalLangRule("r5", LangRuleTarget.Series, LangRuleOrigin.Korea, LangRuleAction.Vostfr),
            ConditionalLangRule("r6", LangRuleTarget.Any, LangRuleOrigin.Any, LangRuleAction.Dub, enabled = false),
        )
        val animeJp = TitleLangContext(isAnime = true, originCountry = "JP", originalLanguage = "ja")
        assertEquals(LangRuleAction.Vostfr, LangRulesEngine.resolve(rules, animeJp, dubOnly = false))
        assertEquals(LangRuleAction.Dub, LangRulesEngine.resolve(rules, animeJp, dubOnly = true))

        val movieUs = TitleLangContext(isMovie = true, originCountry = "US", originalLanguage = "en")
        assertEquals(LangRuleAction.Vo, LangRulesEngine.resolve(rules, movieUs, dubOnly = false))

        val cartoonFr = TitleLangContext(isCartoon = true, originCountry = "FR", originalLanguage = "fr")
        assertEquals(LangRuleAction.Dub, LangRulesEngine.resolve(rules, cartoonFr, dubOnly = false))

        val docEu = TitleLangContext(isDocumentary = true, originCountry = "DE", originalLanguage = "de")
        assertEquals(LangRuleAction.Vostfr, LangRulesEngine.resolve(rules, docEu, dubOnly = false))

        val seriesKr = TitleLangContext(originCountry = "KR", originalLanguage = "ko")
        assertEquals(LangRuleAction.Vostfr, LangRulesEngine.resolve(rules, seriesKr, dubOnly = false))

        val unmatched = TitleLangContext(isMovie = true, originCountry = "BR", originalLanguage = "pt")
        assertEquals(LangRuleAction.Same, LangRulesEngine.resolve(rules, unmatched, dubOnly = false))
        assertFalse(LangRulesEngine.matches(rules.last(), unmatched))
    }

    @Test fun langRulesEncodeDecode() {
        val rules = LangRulesEngine.defaultRules()
        val encoded = LangRulesEngine.encode(rules)
        assertEquals(rules, LangRulesEngine.decode(encoded))
        assertTrue(LangRulesEngine.decode("").isEmpty())
        assertTrue(LangRulesEngine.decode("bad|row;r1|BadTarget|Any|Dub|1;r2|Anime|BadOrigin|Dub|1;r3|Anime|Any|BadAction|1;|Anime|Any|Dub|1").isEmpty())
    }

    @Test fun migrationSamplePayloadsAndImportReport() {
        for (src in MigrationSource.entries) {
            val bundle = MigrationLogic.parse(src, MigrationLogic.samplePayload(src))
            assertTrue(bundle.entries.isNotEmpty(), "empty sample for $src")
            val counts = MigrationLogic.categoryCounts(bundle)
            assertTrue(counts.values.sum() > 0)
            val usable = MigrationLogic.filterUsable(bundle, MigrationCategory.entries.toSet())
            assertEquals(counts.values.sum(), usable.size)
            val report = MigrationLogic.runImport(bundle, MigrationCategory.entries.toSet())
            assertEquals(usable.size, report.imported)
            assertEquals(0, report.failed)
        }
    }

    @Test fun migrationEdgeCasesAndErrors() {
        assertTrue(MigrationLogic.parse(MigrationSource.Stremio, "   ").notes.isNotEmpty())
        assertTrue(MigrationLogic.parse(MigrationSource.Stremio, "{bad").notes.isNotEmpty())
        assertTrue(MigrationLogic.parse(MigrationSource.Stremio, """{"other":1}""").notes.isNotEmpty())

        val stremioObj = MigrationLogic.parse(
            MigrationSource.Stremio,
            """{"items":[{"_id":"tt1","name":"Keep","type":"movie"},{"_id":"tt2","name":"Gone","removed":true},{"_id":"","name":"NoId"},{"_id":"tt3","name":""}]}""",
        )
        val report = MigrationLogic.runImport(stremioObj, setOf(MigrationCategory.Library), existingIds = setOf("tt1"))
        assertEquals(0, report.imported)
        assertEquals(3, report.skipped)
        assertEquals(1, report.failed)
        assertEquals(4, report.skippedDetails.size)

        val plexMeta = MigrationLogic.parse(MigrationSource.Plex, """{"Metadata":[{"guid":"g1","title":"Film","viewCount":0},{"guid":"g2","title":""}]}""")
        assertEquals(2, plexMeta.entries.size)
        assertEquals(MigrationCategory.Library, plexMeta.entries[0].category)
        assertTrue(plexMeta.entries[1].skipReason != null)
        assertTrue(MigrationLogic.parse(MigrationSource.Plex, """{"bad":1}""").notes.isNotEmpty())
        assertTrue(MigrationLogic.parse(MigrationSource.Plex, "only-one-line").notes.isNotEmpty())

        val simklJson = MigrationLogic.parse(
            MigrationSource.Simkl,
            """{"movies":[{"title":"A","imdb":"tt1","status":"favorite"}],"shows":[{"show":{"title":"B"},"id":"2","status":"hold"}],"anime":[{"title":"","id":"3","status":"unknown"}]}""",
        )
        assertEquals(3, simklJson.entries.size)
        assertEquals(MigrationCategory.Favorites, simklJson.entries[0].category)
        assertEquals(MigrationCategory.Progress, simklJson.entries[1].category)
        assertTrue(MigrationLogic.parse(MigrationSource.Simkl, "{invalid").notes.isNotEmpty())
        assertTrue(MigrationLogic.parse(MigrationSource.Nuvio, "[]").notes.isNotEmpty())
    }
}
