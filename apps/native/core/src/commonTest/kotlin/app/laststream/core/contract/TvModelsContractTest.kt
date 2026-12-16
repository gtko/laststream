package app.laststream.core.contract

import app.laststream.core.model.EpgProgram
import app.laststream.core.model.FollowedChannel
import app.laststream.core.model.LaterVideo
import app.laststream.core.model.TvChannel
import app.laststream.core.model.TvStream
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * Contrat JSON des modèles sérialisés des espaces TV et Streaming : `FollowedChannel` et `LaterVideo` gardent les clés
 * courtes du réglage du profil (`p`/`id`/`n`, `id`/`t`/`c`, data/channels.ts) ; `TvChannel`, `TvStream` et `EpgProgram`
 * font l'aller-retour.
 */
class TvModelsContractTest {
    private val json = Json { encodeDefaults = true; ignoreUnknownKeys = true }

    @Test
    fun followedChannelGardeLesClesDuWeb() {
        val list = listOf(FollowedChannel("yt", "UCSMOQeBJ2RAnuFungnQOxLg", "Blender"))
        val text = json.encodeToString(ListSerializer(FollowedChannel.serializer()), list)
        assertEquals("""[{"p":"yt","id":"UCSMOQeBJ2RAnuFungnQOxLg","n":"Blender"}]""", text)
        assertEquals(list, json.decodeFromString(ListSerializer(FollowedChannel.serializer()), text))
    }

    @Test
    fun laterVideoGardeLesClesDuWeb() {
        val v = LaterVideo("dQw4w9WgXcQ", "Titre", "Chaîne")
        assertEquals("""{"id":"dQw4w9WgXcQ","t":"Titre","c":"Chaîne"}""", json.encodeToString(LaterVideo.serializer(), v))
        assertEquals(LaterVideo("dQw4w9WgXcQ"), json.decodeFromString(LaterVideo.serializer(), """{"id":"dQw4w9WgXcQ","x":1}"""))
    }

    @Test
    fun chaineEtProgrammeFontLAllerRetour() {
        val ch = TvChannel("freetv:tf1", "TF1", num = 1, source = "freetv", streams = listOf(TvStream("https://cdn.test/tf1.m3u8")), epgId = "TF1.fr")
        assertEquals(ch, json.decodeFromString(TvChannel.serializer(), json.encodeToString(TvChannel.serializer(), ch)))
        val p = EpgProgram("TF1.fr", 100, 200, "Journal", icon = "https://img.test/j.jpg")
        assertEquals(p, json.decodeFromString(EpgProgram.serializer(), json.encodeToString(EpgProgram.serializer(), p)))
        assertEquals("freetv:tf1", json.decodeFromString(TvChannel.serializer(), """{"id":"freetv:tf1","name":"TF1"}""").epgId)
    }
}
