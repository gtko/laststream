package app.laststream.core.contract

import app.laststream.core.model.AddonProbe
import app.laststream.core.model.AddonStatus
import kotlin.test.assertNotNull
import app.laststream.core.model.DownloadAction
import app.laststream.core.model.DownloadState
import app.laststream.core.model.EntryAction
import app.laststream.core.model.MediaServerKind
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.SourceEntry
import app.laststream.core.model.StreamSource
import app.laststream.core.model.Downloads
import app.laststream.core.repo.DownloadsRepository
import app.laststream.core.repo.AddonReader
import app.laststream.core.repo.SourceListRepository
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

// Concept 3 — Contrats de la page Sources et des téléchargements (core.repo), exécutés sur la démo et sur l'implémentation
// réelle (faux serveur) : voir SourcesImplementations.kt.

/** Contrat de [AddonReader] : une extension inconnue ou injoignable donne une absence, jamais une exception. */
abstract class AddonReaderContract {
    abstract suspend fun reader(): AddonReader

    @Test
    fun ficheDExtensionInconnueAbsente() = runTest {
        val repo = reader()
        val ref = app.laststream.core.model.AddonRef("https://inconnue.test", "movie", "x")
        assertNull(repo.addonTitle(ref))
        assertTrue(runCatching { repo.addonStreams(ref, "x") }.getOrDefault(emptyList()).isEmpty())
    }

    @Test
    fun essaiDUneAdresseInvalideSansReponse() = runTest {
        assertEquals(AddonProbe(AddonStatus.Error), reader().probeAddon("pas une adresse"))
    }
}

abstract class SourceListRepositoryContract : AddonReaderContract() {
    override suspend fun reader(): AddonReader = ready()

    /** Dépôt rafraîchi qui a au moins deux lignes, et auquel [addonUrl] peut être ajoutée. */
    abstract suspend fun ready(): SourceListRepository
    abstract val addonUrl: String

    @Test
    fun laListeAUneCleParLigne() = runTest {
        val keys = ready().entries.value.map { it.key }
        assertTrue(keys.size >= 2)
        assertEquals(keys.distinct(), keys)
        assertTrue(keys.all { it.startsWith("m:") || it.startsWith("a:") }, "$keys")
    }

    @Test
    fun ajouterUneExtensionLaMetEnBas() = runTest {
        val repo = ready()
        assertTrue(repo.addAddon(addonUrl).isSuccess)
        assertIs<SourceEntry.Addon>(repo.entries.value.last())
        assertTrue(repo.addAddon(addonUrl).isFailure, "ajout en double accepté")
    }

    @Test
    fun testerUneExtensionNeLAjoutePas() = runTest {
        val repo = ready()
        val before = repo.entries.value
        assertNotNull(repo.probeAddon(addonUrl).latencyMs)
        assertEquals(AddonProbe(AddonStatus.Error), repo.probeAddon("pas une adresse"))
        assertEquals(before, repo.entries.value)
    }

    @Test
    fun uneAdresseInvalideEstRefusee() = runTest {
        val repo = ready()
        val before = repo.entries.value
        assertTrue(repo.addAddon("pas une adresse").isFailure)
        assertEquals(before, repo.entries.value)
        assertTrue(repo.addTvList("Liste", "pas une adresse").isFailure)
    }

    @Test
    fun deplacerMetLaLigneALaPlaceDemandee() = runTest {
        val repo = ready()
        val last = repo.entries.value.last().key
        assertTrue(repo.apply(last, EntryAction.Move(0)).isSuccess)
        assertEquals(last, repo.entries.value.first().key)
    }

    @Test
    fun desactiverPuisRetirer() = runTest {
        val repo = ready()
        val key = repo.entries.value.first().key
        assertTrue(repo.apply(key, EntryAction.Enable(false)).isSuccess)
        assertFalse(repo.entries.value.first { it.key == key }.enabled)
        assertTrue(repo.apply(key, EntryAction.Remove).isSuccess)
        assertTrue(repo.entries.value.none { it.key == key })
        assertTrue(repo.apply("m:inconnu", EntryAction.Remove).isFailure)
    }

    @Test
    fun optionSeulementCeQueJePossede() = runTest {
        val repo = ready()
        repo.setOwnedOnly(false)
        assertFalse(repo.ownedOnly.value)
        repo.setOwnedOnly(true)
        assertTrue(repo.ownedOnly.value)
    }

    @Test
    fun connexionSansIdentifiantRefusee() = runTest {
        val repo = ready()
        assertTrue(repo.connectServer(MediaServerKind.Jellyfin, "", "", "").isFailure)
        assertTrue(repo.addDebrid("realdebrid", " ").isFailure)
    }
}

abstract class DownloadsRepositoryContract {
    /** Dépôt vide dont les transferts tournent dans [scope]. */
    abstract fun fresh(scope: CoroutineScope): DownloadsRepository
    abstract val request: PlayRequest
    abstract val source: StreamSource

    private val id get() = Downloads.idOf(request.title, request.season, request.episode)

    @Test
    fun mettreEnFileUneSeuleFois() = runTest {
        val repo = fresh(backgroundScope)
        assertTrue(repo.enqueue(request, source).isSuccess)
        assertTrue(repo.enqueue(request, source).isSuccess)
        assertEquals(1, repo.items.value.count { it.id == id })
        assertTrue(repo.items.value.none { it.toString().contains(source.url) }, "le lien du flux est gardé")
    }

    @Test
    fun pausePuisReprise() = runTest {
        val repo = fresh(backgroundScope)
        repo.enqueue(request, source)
        repo.apply(id, DownloadAction.Pause)
        assertEquals(DownloadState.Paused, repo.items.value.first { it.id == id }.state)
        repo.apply(id, DownloadAction.Resume)
        assertTrue(repo.items.value.first { it.id == id }.state in setOf(DownloadState.Pending, DownloadState.Running))
    }

    @Test
    fun supprimerRetireDeLaFile() = runTest {
        val repo = fresh(backgroundScope)
        repo.enqueue(request, source)
        assertTrue(repo.apply(id, DownloadAction.Remove).isSuccess)
        assertTrue(repo.items.value.none { it.id == id })
        assertTrue(repo.apply(id, DownloadAction.Pause).isFailure)
        assertNull(repo.offlineSource(request))
    }

    @Test
    fun espaceJamaisNegatif() = runTest {
        val s = fresh(backgroundScope).space()
        assertTrue(s.used >= 0)
        assertTrue(s.available == null || s.available!! >= 0)
    }
}
