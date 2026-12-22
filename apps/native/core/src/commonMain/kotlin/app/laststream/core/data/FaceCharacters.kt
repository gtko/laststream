package app.laststream.core.data

import app.laststream.core.api.ApiClient
import app.laststream.core.api.objects
import app.laststream.core.api.str
import app.laststream.core.api.strings
import app.laststream.core.model.faces.CastFace
import app.laststream.core.model.faces.CharNames
import app.laststream.core.model.faces.CharRef
import app.laststream.core.model.faces.CharTitle
import app.laststream.core.model.faces.FaceBox
import app.laststream.core.model.faces.FaceEvent
import app.laststream.core.model.faces.FaceTitle
import app.laststream.core.model.faces.Pixels
import app.laststream.core.repo.Settings
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonObject
import kotlin.concurrent.Volatile

/**
 * Personnages dessinés ou numériques de « Qui est à l'écran ? » (web : player/whoChars.ts) : titre lu (nom anglais,
 * studios, anime ou non), personnages et images de référence une fois par lecture, modèles téléchargés au premier usage
 * (environ 35 Mo), préparation pendant la lecture et comparaison à la pause ([CharRecognizer]).
 */
class FaceCharacters(
    api: ApiClient,
    private val runtime: FaceRuntime,
    settings: Settings?,
    /** Fiche TMDB en anglais d'un chemin (`movie/1`), null si indisponible. */
    private val tmdbEn: suspend (String) -> JsonObject?,
    now: () -> Long,
    image: suspend (String) -> Pixels?,
    private val models: List<FaceFile> = FaceModels.CHAR_MODELS,
) {
    private val installer = FaceInstaller(api, runtime, models)
    private val refs = CharRefs(api, settings, now)
    private val opening = Mutex()
    @Volatile private var nets: CharNets? = null
    val recognizer = CharRecognizer({ open {} }, image, now)
    /** Personnages du titre lu (une fois par lecture et par titre). */
    @Volatile private var known: Pair<String, List<CharRef>>? = null

    /** Modèles des personnages déjà présents. */
    fun installed(): Boolean = installer.installed()

    private suspend fun open(onEvent: (FaceEvent) -> Unit): CharNets = opening.withLock {
        nets ?: run {
            installer.ensure { done, total -> onEvent(FaceEvent.Download(done, total)) }
            runtime.openChars(runtime.files.pathOf(models[0].name), runtime.files.pathOf(models[1].name)).also { nets = it }
        }
    }

    /** Personnages de [title] avec leurs images ; [cast] : casting élargi, [stillsOf] : images TMDB du titre d'un comédien. */
    suspend fun refsOf(title: FaceTitle, cast: List<CastFace>, stillsOf: suspend (CastFace) -> List<String>): List<CharRef> {
        val key = "${title.type}:${title.id}"
        known?.takeIf { it.first == key }?.let { return it.second }
        val list = refs.of(cast, info(title, tmdbEn("${title.type}/${title.id}")), stillsOf)
        known = key to list
        return list
    }

    /** Pendant la lecture : empreintes des personnages (modèles téléchargés si besoin). */
    suspend fun warm(list: List<CharRef>, pause: suspend () -> Unit) {
        if (list.isEmpty()) return
        open {}
        recognizer.warm(list, pause)
    }

    /**
     * Têtes de [frame] comparées aux personnages. Dessin animé : les personnages pas encore prêts sont calculés maintenant ;
     * film en prises de vues réelles : seulement si des personnages sont déjà prêts (la pause n'attend pas le wiki).
     */
    suspend fun identify(frame: Pixels, list: List<CharRef>, animated: Boolean, skip: List<FaceBox>, onEvent: (FaceEvent) -> Unit): CharResult {
        if (list.isEmpty() || (!animated && !recognizer.ready(list))) return CharResult(emptyList(), emptyList())
        open(onEvent)
        onEvent(FaceEvent.Characters)
        return recognizer.identify(frame, list, skip, animated) { d, t -> if (t > 2) onEvent(FaceEvent.PreparingCharacters(d, t)) }
    }

    fun learn(key: String, prints: List<FloatArray>) = recognizer.learn(key, prints)

    fun forget() {
        known = null
        recognizer.forget()
    }

    companion object {
        /**
         * Titre lu pour le wiki et AniList : nom anglais (TMDB), nom d'origine, studios et chaînes ; anime = animation
         * d'origine japonaise (même règle que le web).
         */
        fun info(title: FaceTitle, en: JsonObject?): CharTitle {
            val english = en?.str("title") ?: en?.str("name") ?: title.name
            val original = en?.str("original_title") ?: en?.str("original_name") ?: ""
            val companies = title.companies + en?.objects("production_companies").orEmpty().mapNotNull { it.str("name") } +
                en?.objects("networks").orEmpty().mapNotNull { it.str("name") }
            val japanese = en?.str("original_language") == "ja" || "JP" in en?.strings("origin_country").orEmpty()
            return CharTitle("${title.type}:${title.id}", english, original, companies, title.animated, title.animated && japanese)
        }

        /** La clé désigne un personnage (et non un comédien). */
        fun isCharacter(id: String) = CharNames.isKey(id)
    }
}
