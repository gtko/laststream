package app.laststream.core

import app.laststream.core.contract.SettingsContract
import app.laststream.core.settings.FileSettings
import java.io.File
import java.nio.file.Files

/** Contrat `Settings` sur le fichier JSON du bureau (dossier temporaire neuf à chaque test). */
class FileSettingsContractTest : SettingsContract() {
    override fun fresh() = FileSettings(File(Files.createTempDirectory("ls-contract").toFile(), "settings.json"))
}
