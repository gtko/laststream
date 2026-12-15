package app.laststream.core

import app.laststream.core.settings.FileSettings
import java.io.File
import java.nio.file.Files
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull

class FileSettingsTest {
    @Test
    fun persisteEntreDeuxLancements() {
        val dir = Files.createTempDirectory("ls-settings").toFile()
        val file = File(dir, "sub/settings.json")
        FileSettings(file).apply {
            set("a", "1")
            set("b", "é\"\n")
            set("a", null)
        }
        val again = FileSettings(file)
        assertNull(again.get("a"))
        assertEquals("é\"\n", again.get("b"))
        assertFalse(File(dir, "sub/settings.json.tmp").exists())
        dir.deleteRecursively()
    }

    @Test
    fun fichierIllisibleIgnore() {
        val file = Files.createTempFile("ls", ".json").toFile().apply { writeText("{pas du json") }
        assertNull(FileSettings(file).get("x"))
        file.delete()
    }

    @Test
    fun emplacementParSysteme() {
        assertEquals(File(File("C:\\Users\\a\\AppData\\Roaming", "Laststream"), "settings.json"),
            FileSettings.defaultFile("Windows 11", "C:\\Users\\a\\AppData\\Roaming", "C:\\Users\\a"))
        assertEquals(File("/home/a/.laststream/settings.json"), FileSettings.defaultFile("Linux", null, "/home/a"))
    }
}
