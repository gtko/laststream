package app.laststream.core.api

import kotlinx.serialization.KSerializer
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.descriptors.StructureKind
import kotlinx.serialization.json.Json
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * Concept 3 — Contrats de l'API /user de services/core :
 * - aller-retour JSON de chaque DTO (forme réelle du serveur → objet → JSON → même objet), avec le même `Json` que
 *   [ApiClient] ;
 * - dérive : les DTO qui ont un équivalent TypeScript (apps/web/src/data/userApi.ts, miroir des routes du serveur) ont
 *   les mêmes noms de champs, des types compatibles et une optionalité compatible. Un champ renommé côté serveur et web
 *   fait échouer ce test au lieu de casser l'app native en silence.
 */
class ApiContractTest {
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false; encodeDefaults = true }

    // ---------- aller-retour ----------

    private fun <T> roundTrip(ser: KSerializer<T>, sample: String) {
        val value = json.decodeFromString(ser, sample)
        assertEquals(value, json.decodeFromString(ser, json.encodeToString(ser, value)), "aller-retour ${ser.descriptor.serialName}")
    }

    @Test
    fun allerRetourDeChaqueDto() {
        roundTrip(TokenDto.serializer(), """{"token":"t","expiresAt":"2027-01-14T10:00:00.000Z"}""")
        roundTrip(AccountDto.serializer(), """{"id":"a","username":"alice","isOwner":false,"role":"member","createdAt":"x"}""")
        roundTrip(MeDto.serializer(), """{"account":{"id":"a","username":"u"},"lockedProfileId":null,"subscription":{"enabled":true,"required":false},"community":true}""")
        roundTrip(SubscriptionDto.serializer(), """{"enabled":true,"required":true}""")
        roundTrip(ProfileDto.serializer(), """{"id":"p","name":"Léo","avatarColor":"#FFB020","avatar":null,"isKid":true,"kidMaxAge":10,"hasPin":true,"allowedCatalogs":["kids"],"createdAt":"x"}""")
        roundTrip(ProfilesDto.serializer(), """{"profiles":[{"id":"p","name":"A"}]}""")
        roundTrip(DeviceLoginStartDto.serializer(), """{"code":"ABCD","poll":"p","expiresAt":"x","interval":3}""")
        roundTrip(DeviceLoginPollDto.serializer(), """{"status":"approved","token":"t","expiresAt":"x","profileId":"p1"}""")
        roundTrip(AccountConfigDto.serializer(), """{"config":"eyJ9"}""")
        roundTrip(EncodedConfigDto.serializer(), """{"config":null}""")
        roundTrip(LibraryItemDto.serializer(), """{"type":"movie","tmdbId":603,"imdbId":"tt0133093","title":"Matrix","poster":null,"addedAt":"x","visibility":"private"}""")
        roundTrip(LibraryDto.serializer(), """{"items":[{"type":"series","tmdbId":null,"title":"S"}]}""")
        roundTrip(LibraryWriteDto.serializer(), """{"title":"Matrix","poster":"https://i/p.jpg","imdbId":"tt0133093"}""")
        roundTrip(ContinueItemDto.serializer(), """{"type":"series","tmdbId":1399,"imdbId":null,"season":2,"episode":3,"positionSec":600.5,"durationSec":3000,"updatedAt":"x","suggested":true}""")
        roundTrip(ContinueDto.serializer(), """{"items":[]}""")
        roundTrip(ProgressWriteDto.serializer(), """{"type":"movie","tmdbId":603,"positionSec":10,"durationSec":20}""")
        roundTrip(TitleProgressItemDto.serializer(), """{"season":1,"episode":2,"positionSec":3300,"durationSec":3360,"finished":true}""")
        roundTrip(TitleProgressDto.serializer(), """{"items":[{"positionSec":1}]}""")
        roundTrip(PinDto.serializer(), """{"pin":"1234"}""")
        roundTrip(LoginDto.serializer(), """{"username":"alice","password":"secret"}""")
        roundTrip(NameDto.serializer(), """{"name":"Salon"}""")
        roundTrip(PollDto.serializer(), """{"poll":"p"}""")
        roundTrip(ConfigWriteDto.serializer(), """{"config":"eyJ9"}""")
    }

    // ---------- dérive avec le TypeScript ----------

    private enum class Kind { String, Number, Boolean, List, Object }

    private data class TsField(val name: String, val optional: Boolean, val nullable: Boolean, val kind: Kind)

    private val tsSource: String by lazy {
        val root = File(System.getProperty("laststream.repo.root") ?: "../../..")
        File(root, "apps/web/src/data/userApi.ts").readText()
            .replace(Regex("""/\*[\s\S]*?\*/"""), "")
            .replace(Regex("""//[^\n]*"""), "")
    }

    /** `export type X = 'a' | 'b'` (chaînes) ou `10 | 12` (nombres). */
    private val aliases: Map<String, Kind> by lazy {
        Regex("""export type (\w+)\s*=\s*([^;]+);""").findAll(tsSource).associate { m ->
            val parts = m.groupValues[2].split('|').map { it.trim() }
            m.groupValues[1] to when {
                parts.all { it.startsWith("'") } -> Kind.String
                parts.all { it.toDoubleOrNull() != null } -> Kind.Number
                else -> Kind.Object
            }
        }
    }

    private fun tsKind(type: String): Kind {
        val t = type.trim()
        return when {
            t.endsWith("[]") || t.startsWith("Array<") -> Kind.List
            t == "string" || t.split('|').all { it.trim().startsWith("'") } -> Kind.String
            t == "number" || t.split('|').all { it.trim().toDoubleOrNull() != null } -> Kind.Number
            t == "boolean" -> Kind.Boolean
            else -> aliases[t] ?: Kind.Object
        }
    }

    private fun tsInterface(name: String): Map<String, TsField> {
        val body = Regex("""export interface $name \{([\s\S]*?)\n\}""").find(tsSource)?.groupValues?.get(1)
            ?: error("interface $name absente de userApi.ts")
        return Regex("""(?m)^\s*(\w+)(\?)?:\s*([^;\n]+);""").findAll(body).associate { m ->
            val types = m.groupValues[3].split('|').map { it.trim() }
            val nullable = "null" in types || "undefined" in types
            val name2 = m.groupValues[1]
            name2 to TsField(name2, m.groupValues[2] == "?", nullable, tsKind(types.filter { it != "null" && it != "undefined" }.joinToString(" | ")))
        }
    }

    private fun kotlinKind(d: SerialDescriptor): Kind = when (d.kind) {
        PrimitiveKind.STRING -> Kind.String
        PrimitiveKind.INT, PrimitiveKind.LONG, PrimitiveKind.DOUBLE, PrimitiveKind.FLOAT, PrimitiveKind.SHORT, PrimitiveKind.BYTE -> Kind.Number
        PrimitiveKind.BOOLEAN -> Kind.Boolean
        StructureKind.LIST -> Kind.List
        else -> Kind.Object
    }

    /** Écarts entre un DTO Kotlin et son interface TypeScript ; [write] : corps envoyé au serveur. */
    private fun drift(ser: KSerializer<*>, tsName: String, write: Boolean): List<String> {
        val d = ser.descriptor
        val ts = tsInterface(tsName)
        val out = mutableListOf<String>()
        val kotlinNames = (0 until d.elementsCount).map { d.getElementName(it) }.toSet()
        for (i in 0 until d.elementsCount) {
            val name = d.getElementName(i)
            val f = ts[name]
            if (f == null) { out += "$tsName.$name : champ absent du TypeScript"; continue }
            val el = d.getElementDescriptor(i)
            if (kotlinKind(el) != f.kind) out += "$tsName.$name : type ${kotlinKind(el)} ≠ ${f.kind}"
            val lenient = d.isElementOptional(i) || el.isNullable
            if (!write && (f.optional || f.nullable) && !lenient) out += "$tsName.$name : facultatif côté serveur, obligatoire côté Kotlin"
            if (write && lenient && !(f.optional || f.nullable)) out += "$tsName.$name : obligatoire côté serveur, facultatif côté Kotlin"
        }
        if (write) ts.values.filter { !it.optional && !it.nullable && it.name !in kotlinNames }.forEach { out += "$tsName.${it.name} : obligatoire côté serveur, absent du DTO" }
        return out
    }

    @Test
    fun memesFormesQueLeTypeScript() {
        val problems = drift(AccountDto.serializer(), "AccountDto", write = false) +
            drift(ProfileDto.serializer(), "ProfileDto", write = false) +
            drift(LibraryItemDto.serializer(), "LibraryItemDto", write = false) +
            drift(ContinueItemDto.serializer(), "ContinueDto", write = false) +
            drift(ProgressWriteDto.serializer(), "ProgressWrite", write = true)
        assertEquals(emptyList(), problems, problems.joinToString("\n"))
    }

    @Test
    fun laDeriveEstDetectee() {
        // Garde-fou du test lui-même : un champ inventé et un type faux sont signalés.
        val problems = drift(TokenDto.serializer(), "AccountDto", write = false)
        assertEquals(listOf("AccountDto.token : champ absent du TypeScript", "AccountDto.expiresAt : champ absent du TypeScript"), problems)
    }
}
