package app.laststream.ui.screens.settings

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.laststream.core.repo.Settings
import app.laststream.ui.design.LsPalette
import app.laststream.ui.design.LsPalettes
import app.laststream.ui.design.contrastRatio
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put
import kotlin.io.encoding.Base64
import kotlin.math.pow
import kotlin.io.encoding.ExperimentalEncodingApi

/**
 * Ambiances personnelles (« Mes ambiances », data/palettes.ts et data/theme.ts du web) : 4 couleurs, un nom court et une
 * police de titre de la liste. Validées à chaque lecture (fichier, code de partage, stockage) : rien d'autre n'est lu.
 * Code de partage : « lstheme1. » + JSON en base64url, lisible par le web et inversement.
 */
internal object CustomPalettes {
    /** Polices de titre proposées (TITLE_FONTS du web). */
    val TITLE_FONTS = listOf("Sora", "Fraunces", "Space Grotesk", "Bricolage Grotesque", "Outfit", "DM Serif Display")
    const val MAX = 8
    /** Clé de l'appareil (même nom que le stockage du web). */
    const val STORAGE_KEY = "laststream.palettes.custom"
    private const val CODE_PREFIX = "lstheme1."
    private const val FORMAT = "laststream-theme/1"
    private const val NAME_MAX = 40
    private const val SLUG_MAX = 24
    private const val LIGHT_LUMINANCE = 0.4
    private val HEX6 = Regex("^#[0-9a-fA-F]{6}$")
    private val CODE = Regex("lstheme1\\.([A-Za-z0-9_-]{8,4000})")
    private val json = Json { ignoreUnknownKeys = true }

    fun isCustom(id: String?): Boolean = id?.startsWith("perso-") == true

    /** Identifiant stable pour un nom : « perso- » + nom sans accents en minuscules. */
    fun idOf(name: String): String {
        val slug = foldText(name).replace(Regex("[^a-z0-9]+"), "-").trim('-').take(SLUG_MAX).trim('-')
        return "perso-" + slug.ifEmpty { "ambiance" }
    }

    /** Ambiance à partir de valeurs non fiables ; null si une des 4 couleurs n'est pas #rrggbb. */
    fun sanitize(name: String?, bg: String?, surface: String?, text: String?, accent: String?, font: String? = null): LsPalette? {
        val c = listOf(bg, surface, text, accent).map { v -> v?.takeIf { HEX6.matches(it) }?.let { argbOf(it) } ?: return null }
        val clean = name.orEmpty().filter { it >= ' ' && it != '<' && it != '>' }.trim().take(NAME_MAX).ifEmpty { "Mon ambiance" }
        return LsPalette(
            idOf(clean), clean, light = luminance(c[0]) > LIGHT_LUMINANCE, bg = c[0], surface = c[1], text = c[2], accent = c[3],
            fontTitle = TITLE_FONTS.firstOrNull { it == font }?.takeIf { it != "Sora" },
        )
    }

    fun hex(argb: Long): String = "#" + (argb and 0xFFFFFF).toString(16).padStart(6, '0')
    private fun argbOf(hex: String): Long = 0xFF000000 or hex.drop(1).toLong(16)

    private fun luminance(v: Long): Double {
        fun lin(c: Long): Double { val s = c / 255.0; return if (s <= 0.03928) s / 12.92 else ((s + 0.055) / 1.055).pow(2.4) }
        return 0.2126 * lin((v shr 16) and 0xFF) + 0.7152 * lin((v shr 8) and 0xFF) + 0.0722 * lin(v and 0xFF)
    }

    /** Contraste du texte sur le fond (message de lisibilité de l'éditeur). */
    fun textContrast(p: LsPalette): Double = contrastRatio(p.text, p.bg)

    fun toJson(p: LsPalette): JsonObject = buildJsonObject {
        put("format", FORMAT)
        put("name", p.name)
        put("colors", buildJsonObject { put("bg", hex(p.bg)); put("surface", hex(p.surface)); put("text", hex(p.text)); put("accent", hex(p.accent)) })
        p.fontTitle?.let { put("fontTitle", it) }
    }

    fun fromJson(o: JsonObject): LsPalette? {
        val c = o["colors"] as? JsonObject ?: return null
        fun s(obj: JsonObject, k: String) = (obj[k] as? JsonPrimitive)?.contentOrNull
        return sanitize(s(o, "name"), s(c, "bg"), s(c, "surface"), s(c, "text"), s(c, "accent"), s(o, "fontTitle"))
    }

    /** Code de partage compact. */
    @OptIn(ExperimentalEncodingApi::class)
    fun encode(p: LsPalette): String = CODE_PREFIX + Base64.UrlSafe.encode(toJson(p).toString().encodeToByteArray()).trimEnd('=')

    /** Lit un code, un lien qui en contient un, ou le texte d'un fichier .lstheme ; invalide : null. */
    @OptIn(ExperimentalEncodingApi::class)
    fun decode(input: String): LsPalette? = runCatching {
        val text = input.trim()
        val raw = if (text.startsWith("{")) text else {
            val b64 = CODE.find(text)?.groupValues?.get(1) ?: return null
            Base64.UrlSafe.withPadding(Base64.PaddingOption.ABSENT_OPTIONAL).decode(b64).decodeToString()
        }
        val o = json.parseToJsonElement(raw) as? JsonObject ?: return null
        if ((o["format"] as? JsonPrimitive)?.contentOrNull != FORMAT) null else fromJson(o)
    }.getOrNull()

    /** Liste enregistrée (au plus [MAX], revalidée). */
    fun read(stored: String?): List<LsPalette> = runCatching {
        (json.parseToJsonElement(stored ?: return emptyList()) as? JsonArray).orEmpty()
            .mapNotNull { (it as? JsonObject)?.let(::fromJson) }.distinctBy { it.id }.take(MAX)
    }.getOrDefault(emptyList())

    fun write(list: List<LsPalette>): String = buildJsonArray { list.take(MAX).forEach { add(toJson(it)) } }.toString()

    /** Ajoute ou remplace (même identifiant) ; la plus récente en premier. */
    fun upsert(list: List<LsPalette>, p: LsPalette): List<LsPalette> = (listOf(p) + list.filter { it.id != p.id }).take(MAX)

    /** Ambiance par identifiant : intégrées, puis personnelles ; inconnue : Laststream. */
    fun find(id: String?, custom: List<LsPalette>): LsPalette =
        LsPalettes.all.firstOrNull { it.id == id } ?: custom.firstOrNull { it.id == id } ?: LsPalettes.byId(null)
}

/** Ambiances personnelles enregistrées sur l'appareil (même clé que le web), observables par Compose. */
@Stable
internal class CustomPaletteStore(private val settings: Settings) {
    var list: List<LsPalette> by mutableStateOf(emptyList())
        private set

    init { reload() }

    fun reload() { list = CustomPalettes.read(settings.get(CustomPalettes.STORAGE_KEY)) }

    /** Remplace la liste (reçue du compte, ou après un ajout / un retrait). */
    fun replace(items: List<LsPalette>) {
        list = items.take(CustomPalettes.MAX)
        settings.set(CustomPalettes.STORAGE_KEY, CustomPalettes.write(list))
    }
}

/** Ajoute (ou remplace) une ambiance personnelle et la choisit ; le compte reçoit la liste avec l'ambiance. */
internal fun AppPreferences.saveCustomPalette(p: LsPalette) {
    themes.replace(CustomPalettes.upsert(themes.list, p))
    updatePalette(p.id)
}

/** Retire une ambiance personnelle ; si elle était choisie, revient à Laststream. */
internal fun AppPreferences.removeCustomPalette(id: String) {
    themes.replace(themes.list.filter { it.id != id })
    updatePalette(if (paletteId == id) LsPalettes.DEFAULT_ID else paletteId)
}
