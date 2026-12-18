package app.laststream.core.model

import io.kotest.property.Arb
import io.kotest.property.PropTestConfig
import io.kotest.property.arbitrary.enum
import io.kotest.property.arbitrary.string
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

@OptIn(io.kotest.common.ExperimentalKotest::class)
class MediaServerCatalogTest {

    @Test
    fun specsCoverAllLocalServerKinds() {
        assertEquals(6, MediaServerCatalog.LOCAL_KINDS.size)
        for (kind in MediaServerKind.entries) {
            val spec = MediaServerCatalog.specOf(kind)
            assertEquals(kind, spec.kind)
            assertTrue(spec.defaultName.isNotBlank())
            assertTrue(spec.fields.isNotEmpty())
        }
        val plex = MediaServerCatalog.specOf(MediaServerKind.Plex)
        assertTrue(plex.needsUrl)
        assertTrue(plex.usesToken)
        assertFalse(plex.needsPath)
        assertFalse(plex.usesCredentials)

        val folder = MediaServerCatalog.specOf(MediaServerKind.Folder)
        assertTrue(folder.needsPath)
        assertFalse(folder.needsUrl)

        val jellyfin = MediaServerCatalog.specOf(MediaServerKind.Jellyfin)
        assertTrue(jellyfin.usesCredentials)
        assertTrue(jellyfin.needsUrl)
    }

    @Test
    fun normalizesUrlsAndPaths() {
        assertEquals("http://nas.local:32400", MediaServerCatalog.normalizeUrl(MediaServerKind.Plex, " nas.local:32400/ "))
        assertEquals("https://nas.local/webdav", MediaServerCatalog.normalizeUrl(MediaServerKind.WebDav, "nas.local/webdav///"))
        assertEquals("ftp://nas.local:21", MediaServerCatalog.normalizeUrl(MediaServerKind.Ftp, "nas.local:21"))
        assertEquals("https://plex.home", MediaServerCatalog.normalizeUrl(MediaServerKind.Plex, "https://plex.home/"))
        assertEquals("", MediaServerCatalog.normalizeUrl(MediaServerKind.Plex, "   "))
        assertEquals("raw", MediaServerCatalog.normalizeUrl(MediaServerKind.Folder, "raw/"))

        assertEquals("/mnt/films", MediaServerCatalog.normalizePath(" /mnt/films/ "))
        assertEquals("/", MediaServerCatalog.normalizePath("/"))
        assertEquals("D:\\", MediaServerCatalog.normalizePath("D:\\"))
        assertEquals("D:\\Films", MediaServerCatalog.normalizePath("D:\\Films\\"))
        assertEquals("", MediaServerCatalog.normalizePath("  "))
    }

    @Test
    fun validatesAllServerTypes() {
        assertEquals("missing_url", MediaServerCatalog.validate(MediaServerDraft(kind = MediaServerKind.Plex, secret = "tok")))
        assertEquals("invalid_url", MediaServerCatalog.validate(MediaServerDraft(kind = MediaServerKind.Plex, url = "http://bad host", secret = "tok")))
        assertEquals("missing_token", MediaServerCatalog.validate(MediaServerDraft(kind = MediaServerKind.Plex, url = "http://nas.local:32400")))
        assertNull(MediaServerCatalog.validate(MediaServerDraft(kind = MediaServerKind.Plex, url = "http://nas.local:32400", secret = "tok")))

        assertEquals("missing_credentials", MediaServerCatalog.validate(MediaServerDraft(kind = MediaServerKind.Jellyfin, url = "http://jf.local:8096")))
        assertNull(MediaServerCatalog.validate(MediaServerDraft(kind = MediaServerKind.Jellyfin, url = "http://jf.local:8096", username = "admin", secret = "pw")))

        assertNull(MediaServerCatalog.validate(MediaServerDraft(kind = MediaServerKind.Kodi, url = "kodi.local:8080")))
        assertNull(MediaServerCatalog.validate(MediaServerDraft(kind = MediaServerKind.WebDav, url = "nas.local/dav", username = "u", secret = "p")))
        assertNull(MediaServerCatalog.validate(MediaServerDraft(kind = MediaServerKind.Ftp, url = "ftp.local:21")))
        assertEquals("invalid_url", MediaServerCatalog.validate(MediaServerDraft(kind = MediaServerKind.Ftp, url = "http://not-ftp")))

        assertEquals("missing_path", MediaServerCatalog.validate(MediaServerDraft(kind = MediaServerKind.Folder)))
        assertNull(MediaServerCatalog.validate(MediaServerDraft(kind = MediaServerKind.Folder, localPath = "/srv/media")))
    }

    @Test
    fun roundTripsMediaServerAndDraft() {
        val draft = MediaServerDraft(kind = MediaServerKind.WebDav, name = "", url = "nas.local/dav/", username = "alice", secret = "s3cr3t")
        val server = MediaServerCatalog.toMediaServer(draft, id = "srv-1", addedAt = 1000L, existingTitles = 42)
        assertEquals("srv-1", server.id)
        assertEquals("WebDAV", server.name)
        assertEquals("https://nas.local/dav", server.url)
        assertEquals("alice", server.userId)
        assertEquals("s3cr3t", server.token)
        assertEquals(42, server.titles)

        val back = MediaServerCatalog.fromMediaServer(server)
        assertEquals("srv-1", back.id)
        assertEquals("https://nas.local/dav", back.url)
        assertEquals("", back.localPath)

        val folderDraft = MediaServerDraft(id = "f-1", kind = MediaServerKind.Folder, name = "NAS", localPath = "/mnt/videos/")
        val folderServer = MediaServerCatalog.toMediaServer(folderDraft, id = "ignored", addedAt = 2000L)
        assertEquals("f-1", folderServer.id)
        assertEquals("NAS", folderServer.name)
        assertEquals("/mnt/videos", folderServer.url)
        assertEquals("/mnt/videos", MediaServerCatalog.fromMediaServer(folderServer).localPath)
        assertEquals("", MediaServerCatalog.fromMediaServer(folderServer).url)
    }

    @Test
    fun probeEndpointsStatusSummaryAndLocalProbe() {
        assertEquals("http://p:32400/identity", MediaServerCatalog.probeEndpoint(MediaServer("1", MediaServerKind.Plex, "P", "http://p:32400/")))
        assertEquals("http://j:8096/System/Info/Public", MediaServerCatalog.probeEndpoint(MediaServer("2", MediaServerKind.Jellyfin, "J", "http://j:8096")))
        assertEquals("http://e:8096/System/Info/Public", MediaServerCatalog.probeEndpoint(MediaServer("3", MediaServerKind.Emby, "E", "http://e:8096")))
        assertEquals("http://k:8080/jsonrpc", MediaServerCatalog.probeEndpoint(MediaServer("4", MediaServerKind.Kodi, "K", "http://k:8080")))
        assertEquals("https://w/dav", MediaServerCatalog.probeEndpoint(MediaServer("5", MediaServerKind.WebDav, "W", "https://w/dav")))
        assertEquals("ftp://f:21", MediaServerCatalog.probeEndpoint(MediaServer("6", MediaServerKind.Ftp, "F", "ftp://f:21")))
        assertNull(MediaServerCatalog.probeEndpoint(MediaServer("7", MediaServerKind.Folder, "D", "/mnt/films")))
        assertNull(MediaServerCatalog.probeEndpoint(MediaServer("8", MediaServerKind.Debrid, "RD", "")))

        assertEquals("Non testé", MediaServerCatalog.statusSummary(MediaServerProbeResult()))
        assertEquals("Not tested", MediaServerCatalog.statusSummary(MediaServerProbeResult(), en = true))
        assertEquals("Vérification…", MediaServerCatalog.statusSummary(MediaServerProbeResult(MediaServerProbeStatus.Checking)))
        assertEquals("Checking…", MediaServerCatalog.statusSummary(MediaServerProbeResult(MediaServerProbeStatus.Checking), en = true))
        assertEquals("Hors ligne", MediaServerCatalog.statusSummary(MediaServerProbeResult(MediaServerProbeStatus.Offline)))
        assertEquals("Offline · timeout", MediaServerCatalog.statusSummary(MediaServerProbeResult(MediaServerProbeStatus.Offline, error = "timeout"), en = true))
        assertEquals("En ligne · 14 ms · 12 titre(s)", MediaServerCatalog.statusSummary(MediaServerProbeResult(MediaServerProbeStatus.Online, 14, 12)))
        assertEquals("Online · 14 ms · 12 title(s)", MediaServerCatalog.statusSummary(MediaServerProbeResult(MediaServerProbeStatus.Online, 14, 12), en = true))

        val online = MediaServerCatalog.localProbe(MediaServer("p", MediaServerKind.Plex, "Plex", "http://nas:32400", token = "t", titles = 15))
        assertEquals(MediaServerProbeStatus.Online, online.status)
        assertEquals(14, online.latencyMs)
        assertEquals(15, online.titleCount)

        val offline = MediaServerCatalog.localProbe(MediaServer("p", MediaServerKind.Plex, "Plex", ""))
        assertEquals(MediaServerProbeStatus.Offline, offline.status)
        assertEquals("missing_url", offline.error)

        for (kind in listOf(MediaServerKind.Folder, MediaServerKind.Jellyfin, MediaServerKind.Kodi, MediaServerKind.WebDav, MediaServerKind.Ftp, MediaServerKind.Debrid)) {
            val srv = when (kind) {
                MediaServerKind.Folder -> MediaServer("id", kind, "D", "/tmp")
                MediaServerKind.Jellyfin -> MediaServer("id", kind, "J", "http://j:8096", userId = "u", token = "p")
                MediaServerKind.Ftp -> MediaServer("id", kind, "F", "ftp://f:21")
                MediaServerKind.Debrid -> MediaServer("id", kind, "R", "", token = "k")
                else -> MediaServer("id", kind, "S", "http://s:8080")
            }
            assertEquals(MediaServerProbeStatus.Online, MediaServerCatalog.localProbe(srv).status)
        }
    }

    @Test
    fun normalizationAndLocalProbeProperties() = runTest {
        checkAll(PropTestConfig(seed = 91L, iterations = 300), Arb.enum<MediaServerKind>(), Arb.string(0..40)) { kind, raw ->
            val u1 = MediaServerCatalog.normalizeUrl(kind, raw)
            val u2 = MediaServerCatalog.normalizeUrl(kind, u1)
            assertEquals(u1, u2)
            val p1 = MediaServerCatalog.normalizePath(raw)
            val p2 = MediaServerCatalog.normalizePath(p1)
            assertEquals(p1, p2)
            val srv = MediaServer("id", kind, "Name", u1, token = "t", userId = "u")
            val probe = MediaServerCatalog.localProbe(srv)
            assertTrue(MediaServerCatalog.statusSummary(probe).isNotBlank())
        }
    }
}
