package app.laststream.core.data

import app.laststream.core.api.ApiClient
import app.laststream.core.api.download
import app.laststream.core.api.systemNowMillis
import app.laststream.core.model.faces.CastFace
import app.laststream.core.model.faces.CharRef
import app.laststream.core.model.faces.FaceBox
import app.laststream.core.model.faces.FaceAnalysis
import app.laststream.core.model.faces.FaceEvent
import app.laststream.core.model.faces.FaceFound
import app.laststream.core.model.faces.FaceMatch
import app.laststream.core.model.faces.FaceMatching
import app.laststream.core.model.faces.FaceRef
import app.laststream.core.model.faces.FaceTitle
import app.laststream.core.model.faces.Pixels
import app.laststream.core.repo.FaceRepository
import app.laststream.core.repo.Settings
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlin.concurrent.Volatile
import kotlin.coroutines.coroutineContext

/**
 * « Qui est à l'écran ? » sur l'appareil (web : faces/identify.ts, recognize.ts, player/sessionWho.ts). Deux passes : la
 * photo de profil des premiers rôles, puis le reste du casting si des visages restent incertains, et enfin, pour ceux-là
 * seulement, d'autres photos des acteurs qui leur ressemblent le plus (autres angles, images du titre).
 *
 * Données biométriques (RGPD, art. 9) : tout se passe sur l'appareil, image par image, sur demande ou à la pause. Les
 * empreintes des photos du casting restent en mémoire le temps de la lecture et sont oubliées par [forget] ; l'image
 * analysée n'est ni gardée ni envoyée, et aucune empreinte ne part dans les journaux.
 */
class RealFaceRepository(
    private val api: ApiClient,
    private val runtime: FaceRuntime,
    /** Réponse TMDB d'un chemin (`person/1/images`…), null si indisponible. */
    private val tmdb: suspend (String) -> JsonObject?,
    private val compute: CoroutineDispatcher = Dispatchers.Default,
    private val warmGapMs: Long = WARM_GAP_MS,
    /** Modèles à installer (ceux de [FaceModels] ; les tests en donnent de petits). */
    private val models: List<FaceFile> = FaceModels.MODELS,
    /** Réglages locaux (cache des images des personnages), fiche TMDB en anglais d'un chemin, horloge. */
    settings: Settings? = null,
    tmdbEn: suspend (String) -> JsonObject? = { null },
    now: () -> Long = ::systemNowMillis,
    charModels: List<FaceFile> = FaceModels.CHAR_MODELS,
) : FaceRepository {
    override val supported = true
    override val downloadBytes: Long get() = FaceModels.downloadBytes(runtime.archive, models)

    private val installer = FaceInstaller(api, runtime, models)
    /** Personnages dessinés ou numériques (web : faces/characters.ts). */
    private val chars = FaceCharacters(api, runtime, settings, tmdbEn, now, { image(it, CHAR_IMAGE_WIDTH) }, charModels)
    /** Une inférence à la fois : la lecture et l'interface gardent le reste du processeur. */
    private val lane = Mutex()
    private val opening = Mutex()
    @Volatile private var analyzer: FaceAnalyzer? = null

    /** Empreintes de cette lecture ; [forget] remplace l'objet, un calcul lancé avant n'écrit plus que dans l'ancien. */
    private class Memory {
        val photos = HashMap<String, FloatArray?>()
        val stills = HashMap<String, List<FloatArray>>()
        val more = HashMap<String, CastFace>()
        var wide: Pair<String, List<CastFace>>? = null
        /** Écrit aussi depuis l'interface ([learn]) : carte immuable remplacée d'un coup. */
        @Volatile var learned: Map<String, List<FloatArray>> = emptyMap()
    }

    /** Les cartes de [Memory] ne sont lues et écrites que sur ce fil (les calculs lourds partent sur [compute]). */
    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    private val confined = compute.limitedParallelism(1)

    @Volatile private var memory = Memory()

    override suspend fun installed(): Boolean = withContext(Dispatchers.Default) { installer.installed() }

    override suspend fun identify(jpeg: ByteArray, title: FaceTitle, onEvent: (FaceEvent) -> Unit): FaceAnalysis = withContext(confined) {
        val mem = memory
        if (title.animated) return@withContext animated(jpeg, title, mem, onEvent)
        val engine = engine(onEvent)
        val frame = withContext(compute) { runtime.decode(jpeg, MAX_FRAME_WIDTH) } ?: error("frame_unreadable")
        val found = lane.withLock { withContext(compute) { engine.facesIn(frame) { onEvent(FaceEvent.Spotted(it, frame.width, frame.height)) } } }
        if (found.isEmpty()) return@withContext FaceAnalysis(frame.width, frame.height, 0, digital(frame, title, emptyList(), mem, onEvent))
        val cast = castOf(title, mem)
        val total = cast.size
        var refs = refsOf(engine, cast.take(PRIMARY), mem) { d, p -> onEvent(FaceEvent.Comparing(d, total, p)) }
        var matches = FaceMatching.matchFaces(found, refs)
        if (total > PRIMARY && FaceMatching.unsure(matches)) {
            refs = refs + refsOf(engine, cast.drop(PRIMARY), mem) { d, p -> onEvent(FaceEvent.Comparing(PRIMARY + d, total, p)) }
            matches = FaceMatching.matchFaces(found, refs)
        }
        val refine = FaceMatching.peopleToRefine(matches)
        if (refine.isNotEmpty()) {
            onEvent(FaceEvent.Refining)
            matches = refined(engine, found, refs, refine, title, mem)
        }
        remember(matches, mem)
        FaceAnalysis(frame.width, frame.height, found.size, (matches + digital(frame, title, found.map { it.box }, mem, onEvent)).sortedBy { it.box.x })
    }

    /**
     * Personnages numériques d'un film en prises de vues réelles (la Chose…) : têtes sans visage humain, comparées aux
     * images du wiki si les personnages sont déjà prêts ; seuls les personnages reconnus sont gardés.
     */
    private suspend fun digital(frame: Pixels, title: FaceTitle, skip: List<FaceBox>, mem: Memory, onEvent: (FaceEvent) -> Unit): List<FaceMatch> =
        runCatching { chars.identify(frame, charRefs(title, mem), false, skip, onEvent).matches.filter { it.person != null } }
            .rethrowCancellation().getOrDefault(emptyList())

    /** Dessin animé : têtes comparées aux personnages eux-mêmes, jamais aux photos des comédiens de doublage. */
    private suspend fun animated(jpeg: ByteArray, title: FaceTitle, mem: Memory, onEvent: (FaceEvent) -> Unit): FaceAnalysis {
        val frame = withContext(compute) { runtime.decode(jpeg, MAX_FRAME_WIDTH) } ?: error("frame_unreadable")
        val r = chars.identify(frame, charRefs(title, mem), true, emptyList(), onEvent)
        return FaceAnalysis(frame.width, frame.height, r.matches.size, r.matches, r.ranking, characters = true)
    }

    private suspend fun charRefs(title: FaceTitle, mem: Memory): List<CharRef> =
        chars.refsOf(title, castOf(title, mem)) { p -> moreOf(p, title, mem).stills }

    /** Deuxième avis sur les visages incertains : autres portraits et images du titre des acteurs qui leur ressemblent. */
    private suspend fun refined(engine: FaceAnalyzer, found: List<FaceFound>, refs: List<FaceRef>, people: List<CastFace>, title: FaceTitle, mem: Memory): List<FaceMatch> {
        val extra = people.map { moreOf(it, title, mem) }.filter { it.photos.isNotEmpty() || it.stills.isNotEmpty() }
        val byId = refsOf(engine, extra, mem).associateBy { it.person.id }
        val merged = refs.map { r -> byId[r.person.id]?.let { FaceRef(r.person, (r.prints + it.prints).distinct()) } ?: r }
        return FaceMatching.matchFaces(found, merged)
    }

    override suspend fun warm(title: FaceTitle) = withContext(confined) {
        val mem = memory
        if (!title.animated) {
            val engine = engine {}
            for (person in castOf(title, mem)) {
                coroutineContext.ensureActive()
                if (mem !== memory) break
                refOf(engine, person, mem)
                delay(warmGapMs)
            }
        }
        // Puis les personnages (dessin animé : eux seuls), une image à la fois.
        if (mem === memory) runCatching { chars.warm(charRefs(title, mem)) { delay(warmGapMs) } }.rethrowCancellation()
        Unit
    }

    override fun learn(personId: String, prints: List<FloatArray>) {
        if (FaceCharacters.isCharacter(personId)) return chars.learn(personId, prints)
        val mem = memory
        mem.learned = mem.learned + (personId to (mem.learned[personId].orEmpty() + prints).takeLast(MAX_LEARNED))
    }

    override fun forget() {
        memory = Memory()
        chars.forget()
    }

    private suspend fun engine(onEvent: (FaceEvent) -> Unit): FaceAnalyzer = opening.withLock {
        analyzer ?: run {
            installer.ensure { done, total -> onEvent(FaceEvent.Download(done, total)) }
            val nets = withContext(compute) {
                runtime.open(runtime.files.pathOf(models[0].name), runtime.files.pathOf(models[1].name))
            }
            FaceAnalyzer(nets).also { analyzer = it }
        }
    }

    /** Visages nommés avec certitude : références pour les pauses suivantes de cette lecture (mémoire seulement). */
    private fun remember(matches: List<FaceMatch>, mem: Memory) {
        if (mem !== memory) return
        for (m in matches) {
            val p = m.person ?: continue
            if (!m.likely) learn(p.id, m.prints)
        }
    }

    /** Références des acteurs, un par un dans l'ordre du casting ; [progress] après chacun. */
    private suspend fun refsOf(engine: FaceAnalyzer, people: List<CastFace>, mem: Memory, progress: (Int, CastFace) -> Unit = { _, _ -> }): List<FaceRef> =
        people.mapIndexed { i, p ->
            coroutineContext.ensureActive()
            refOf(engine, p, mem).also { progress(i + 1, p) }
        }

    private suspend fun refOf(engine: FaceAnalyzer, person: CastFace, mem: Memory): FaceRef {
        val prints = FaceCast.photosOf(person).mapNotNull { photoPrint(engine, it, mem) }
        val stills = person.stills.take(FaceCast.MORE_STILLS).mapNotNull { url -> FaceMatching.stillPrint(stillPrints(engine, url, mem), prints) }
        return FaceRef(person, prints + stills + mem.learned[person.id].orEmpty())
    }

    private suspend fun photoPrint(engine: FaceAnalyzer, url: String, mem: Memory): FloatArray? {
        if (mem.photos.containsKey(url)) return mem.photos[url]
        val img = image(url, PHOTO_WIDTH)
        val print = img?.let { lane.withLock { withContext(compute) { engine.photoPrint(it) } } }
        mem.photos[url] = print
        return print
    }

    private suspend fun stillPrints(engine: FaceAnalyzer, url: String, mem: Memory): List<FloatArray> {
        mem.stills[url]?.let { return it }
        val img = image(url, STILL_WIDTH)
        val prints = img?.let { lane.withLock { withContext(compute) { engine.allPrints(it) } } }.orEmpty()
        mem.stills[url] = prints
        return prints
    }

    /** Photo téléchargée directement par l'appareil (images TMDB publiques), décodée ; null si illisible. */
    private suspend fun image(url: String, maxWidth: Int): Pixels? = runCatching {
        val sink = ByteSink(MAX_IMAGE_BYTES)
        api.download(url, emptyMap(), 0, onHead = { status, _, _ -> check(status in 200..299) { "photo_http_$status" } }) { b, n -> sink.add(b, n) }
        withContext(compute) { runtime.decode(sink.bytes(), maxWidth) }
    }.rethrowCancellation().getOrNull()

    /** Casting élargi : épisode en cours et toutes les saisons pour une série ; une fois par lecture et par épisode. */
    private suspend fun castOf(title: FaceTitle, mem: Memory): List<CastFace> {
        val key = "${title.type}:${title.id}:${title.season}:${title.episode}"
        mem.wide?.takeIf { it.first == key }?.let { return it.second }
        val base = FaceCast.sized(title.cast)
        val list = if (title.type == "tv") {
            val ep = if (title.season != null && title.episode != null) tmdb("tv/${title.id}/season/${title.season}/episode/${title.episode}/credits") else null
            FaceCast.merge(FaceCast.episode(ep), base, FaceCast.aggregate(tmdb("tv/${title.id}/aggregate_credits")))
        } else FaceCast.merge(base)
        mem.wide = key to list
        return list
    }

    private suspend fun moreOf(person: CastFace, title: FaceTitle, mem: Memory): CastFace = mem.more[person.id] ?: run {
        FaceCast.more(person, tmdb("person/${person.id}/images"), tmdb("person/${person.id}/tagged_images"), title.type, title.id)
            .also { mem.more[person.id] = it }
    }

    companion object {
        /** Premiers rôles comparés d'abord : s'ils expliquent tous les visages, on ne calcule pas le reste (LAST-1709). */
        const val PRIMARY = 12
        /** Image analysée ramenée à cette largeur au plus. */
        const val MAX_FRAME_WIDTH = 1920
        const val PHOTO_WIDTH = 640
        const val STILL_WIDTH = 1280
        /** Images des personnages (wiki, AniList, TMDB) : DINOv2 les ramène à 224 de côté. */
        const val CHAR_IMAGE_WIDTH = 640
        const val MAX_IMAGE_BYTES = 8 * 1024 * 1024
        /** Visages confirmés retenus par acteur pendant la lecture. */
        const val MAX_LEARNED = 6
        /** Pause entre deux acteurs pendant le calcul en arrière-plan (lecture en cours). */
        const val WARM_GAP_MS = 250L
    }
}
