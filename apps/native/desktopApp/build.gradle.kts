import org.gradle.jvm.toolchain.JavaLanguageVersion
import org.jetbrains.compose.desktop.application.dsl.TargetFormat
import org.jetbrains.compose.desktop.application.tasks.AbstractJPackageTask
import java.nio.file.Files

plugins {
    alias(libs.plugins.kotlinMultiplatform)
    alias(libs.plugins.composeCompiler)
    alias(libs.plugins.composeMultiplatform)
}

kotlin {
    jvmToolchain(21)
    jvm()
    sourceSets {
        jvmMain.dependencies {
            implementation(project(":ui"))
            implementation(compose.desktop.currentOs)
            implementation(libs.kotlinx.coroutines.swing)
        }
    }
}

// ─── libmpv à côté de l'app (voir apps/native/player/DESKTOP.md) ───────────────────────────────────────────────────────
// Ressources du paquet Compose Desktop : <racine>/<os>-<arch>/ est copié dans le paquet de cette plateforme et exposé à
// l'exécution par la propriété `compose.application.resources.dir`, où MpvLoader cherche libmpv en premier.
//  - Windows : DLL autonome du dépôt (Git LFS), mêmes fichiers que la coque Tauri :
//      x64   : apps/tauri/mpv/libmpv-2_x64.zip (libmpv-2.dll quelque part dedans) ;
//      arm64 : apps/tauri/mpv/arm64/libmpv-2.dll.
//    Récupération : `git lfs pull --include="apps/tauri/mpv/libmpv-2_x64.zip,apps/tauri/mpv/arm64/libmpv-2.dll"`.
//  - macOS : libmpv de Homebrew et ses dépendances, préparées par apps/tauri/scripts/stage-mpv-macos.sh puis rendues
//    chargeables depuis leur dossier (rpath @loader_path) ; sans Homebrew, l'app dépend de `brew install mpv`.
//  - Linux : bibliothèque du système (paquet libmpv2), ajoutée aux dépendances du .deb (voir packageDeb plus bas).
val repoRoot = rootDir.resolve("../..")
val mpvResources = layout.buildDirectory.dir("mpv-resources")
val hostOs = System.getProperty("os.name").lowercase()
val hostArch = System.getProperty("os.arch").lowercase().let { if (it == "aarch64" || it == "arm64") "arm64" else "x64" }
val windowsZip = providers.gradleProperty("laststream.mpv.windowsZip").map { file(it) }
    .orElse(provider { repoRoot.resolve("apps/tauri/mpv/libmpv-2_x64.zip") })
val windowsArm64Dll = providers.gradleProperty("laststream.mpv.windowsArm64Dll").map { file(it) }
    .orElse(provider { repoRoot.resolve("apps/tauri/mpv/arm64/libmpv-2.dll") })

/** Fichier Git LFS non récupéré : un petit texte « version https://git-lfs… » au lieu du binaire. */
fun isLfsPointer(file: File) = file.isFile && file.length() < 1024 && file.readText().startsWith("version https://git-lfs")

val stageLibmpv = tasks.register("stageLibmpv") {
    group = "distribution"
    description = "Place libmpv dans les ressources du paquet (Windows : DLL du dépôt ; macOS : Homebrew)."
    val outDir = mpvResources
    val zip = windowsZip
    val arm64 = windowsArm64Dll
    // Obligatoire quand on construit un paquet sous Windows ; ailleurs (CI Linux, `run` en développement) un pointeur LFS
    // est toléré : l'app démarre, le lecteur signale « libmpv introuvable ».
    val packaging = gradle.startParameter.taskNames.any { it.contains("package", ignoreCase = true) || it.contains("Distributable") }
    val strict = (hostOs.startsWith("windows") && packaging) || providers.gradleProperty("laststream.mpv.strict").isPresent
    val isMac = hostOs.startsWith("mac")
    val stageScript = repoRoot.resolve("apps/tauri/scripts/stage-mpv-macos.sh")
    val arch = hostArch
    inputs.file(zip).optional()
    inputs.file(arm64).optional()
    outputs.dir(outDir)
    doLast {
        val root = outDir.get().asFile
        root.deleteRecursively()
        root.resolve("common").mkdirs()

        fun missing(what: String, file: File) {
            val message = "libmpv Windows absente ($what : ${file.path}) ; lancer " +
                "`git lfs pull --include=\"apps/tauri/mpv/libmpv-2_x64.zip,apps/tauri/mpv/arm64/libmpv-2.dll\"`"
            if (strict) throw GradleException(message) else logger.warn("Avertissement : $message")
        }

        // Windows x64 : extraction de libmpv-2.dll depuis le zip (chemin interne variable selon le build).
        val zipFile = zip.get()
        if (!zipFile.isFile || isLfsPointer(zipFile)) missing("x64", zipFile) else {
            val dll = zipTree(zipFile).matching { include("**/libmpv-2.dll") }.files.firstOrNull()
                ?: throw GradleException("libmpv-2.dll introuvable dans ${zipFile.path}")
            dll.copyTo(root.resolve("windows-x64/libmpv-2.dll"), overwrite = true)
        }
        val arm64File = arm64.get()
        if (!arm64File.isFile || isLfsPointer(arm64File)) missing("arm64", arm64File) else {
            arm64File.copyTo(root.resolve("windows-arm64/libmpv-2.dll"), overwrite = true)
        }

        // macOS : bibliothèques Homebrew empaquetées si Homebrew et dylibbundler sont là.
        if (isMac) {
            val target = root.resolve("macos-$arch")
            val staged = temporaryDir.resolve("mpv-stage")
            val ok = runCatching {
                val process = ProcessBuilder("bash", stageScript.absolutePath, staged.absolutePath).inheritIO().start()
                process.waitFor() == 0
            }.getOrDefault(false)
            if (!ok) {
                logger.warn("Avertissement : libmpv non empaquetée pour macOS (brew install mpv dylibbundler) ; l'app utilisera celle du système.")
            } else {
                target.mkdirs()
                staged.listFiles { f -> f.name.endsWith(".dylib") && !Files.isSymbolicLink(f.toPath()) }!!.forEach { lib ->
                    val copy = lib.copyTo(target.resolve(lib.name), overwrite = true)
                    // Le script vise le rpath de l'exécutable Tauri ; ici libmpv est ouverte par chemin (dlopen) depuis
                    // le dossier des ressources : ses dépendances @rpath/… se résolvent par un rpath @loader_path.
                    fun run(vararg cmd: String) = ProcessBuilder(*cmd).inheritIO().start().waitFor()
                    run("install_name_tool", "-add_rpath", "@loader_path", copy.absolutePath)
                    run("codesign", "--force", "--sign", "-", copy.absolutePath)
                }
            }
        }
    }
}

// ─── Runtime jlink du paquet ────────────────────────────────────────────────────────────────────────────────────────
// Sans liste explicite, jpackage ne retient que les modules qu'il détecte : java.management manquait, donc
// SwVideoRenderer (ManagementFactory) échouait dans l'app installée. Liste unique : `nativeDistributions` l'embarque,
// `checkJlinkModules` vérifie qu'elle couvre ce que jdeps demande aux jars du runtime bureau.
val jlinkModules = listOf(
    "java.base",
    "java.datatransfer",
    "java.desktop",
    "java.instrument",
    "java.logging",
    "java.management",
    "java.prefs",
    "java.xml",
    "jdk.crypto.ec",
    "jdk.unsupported",
)

compose.desktop {
    application {
        mainClass = "app.laststream.desktop.MainKt"
        nativeDistributions {
            targetFormats(TargetFormat.Msi, TargetFormat.Exe, TargetFormat.Dmg, TargetFormat.Deb)
            // Nom distinct de l'app Tauri : l'installation par utilisateur irait sinon dans le même dossier
            // (%LOCALAPPDATA%\Laststream) et les raccourcis porteraient le même nom.
            packageName = "Laststream Natif"
            // Numéro de build distinct à chaque paquet : sans lui, Windows refuse la mise à jour (MSI 1638, « une autre
            // version est déjà installée »). CI : numéro du run ; en local : -Plaststream.buildNumber=…, sinon 0.
            // Contrainte MSI : 3e nombre ≤ 65535.
            val buildNumber = (providers.gradleProperty("laststream.buildNumber").orNull
                ?: System.getenv("GITHUB_RUN_NUMBER") ?: "0").toInt()
            require(buildNumber in 0..65535) { "Numéro de build $buildNumber hors bornes MSI (0..65535) : passer à 2.1.x." }
            packageVersion = "2.0.$buildNumber"
            vendor = "Laststream"
            appResourcesRootDir.set(mpvResources)
            // Runtime réduit embarqué : liste unique vérifiée par checkJlinkModules (jdeps).
            modules(*jlinkModules.toTypedArray())
            windows {
                iconFile.set(project.file("icons/icon.ico"))
                // Installation pour l'utilisateur courant : pas d'invite administrateur (UAC), comme l'app actuelle.
                perUserInstall = true
                // Raccourcis propres à l'app native, distincts de « Laststream » (app Tauri actuelle).
                shortcut = true
                menu = true
                menuGroup = "Laststream"
                // Identifiant fixe : une nouvelle version remplace la précédente au lieu de s'installer à côté.
                upgradeUuid = "6f1d8f4e-3c1a-4a7b-9b0e-2d5c7a1e9f42"
            }
            macOS { iconFile.set(project.file("icons/icon.icns")) }
            linux { iconFile.set(project.file("icons/icon.png")) }
        }
    }
}

tasks.matching { it.name == "prepareAppResources" }.configureEach { dependsOn(stageLibmpv) }

// .deb : libmpv est ouverte par dlopen (JNA), invisible pour l'analyse des dépendances de jpackage. On ajoute
// `Depends: libmpv2` au paquet produit (dpkg-deb, présent partout où jpackage sait faire un .deb).
tasks.withType<AbstractJPackageTask>().matching { it.name == "packageDeb" || it.name == "packageReleaseDeb" }.configureEach {
    val outputDir = destinationDir
    doLast {
        val deb = outputDir.get().asFile.walkTopDown().firstOrNull { it.extension == "deb" } ?: return@doLast
        val work = temporaryDir.resolve("deb").apply { deleteRecursively() }
        fun run(vararg cmd: String) {
            val process = ProcessBuilder(*cmd).redirectErrorStream(true).start()
            val log = process.inputStream.bufferedReader().readText()
            if (process.waitFor() != 0) throw GradleException("${cmd.joinToString(" ")} : $log")
        }
        run("dpkg-deb", "-R", deb.absolutePath, work.absolutePath)
        val control = work.resolve("DEBIAN/control")
        control.writeText(addDebDependency(control.readText(), "libmpv2"))
        run("dpkg-deb", "--root-owner-group", "-b", work.absolutePath, deb.absolutePath)
        logger.lifecycle("${deb.name} : dépendance libmpv2 ajoutée")
    }
}

/** Ajoute `dep` au champ Depends d'un fichier control Debian (créé s'il manque). */
fun addDebDependency(control: String, dep: String): String {
    val lines = control.trimEnd('\n').lines().toMutableList()
    val index = lines.indexOfFirst { it.startsWith("Depends:") }
    if (index < 0) lines += "Depends: $dep"
    else if (lines[index].split(':', ',').none { it.trim().substringBefore(' ') == dep }) lines[index] = lines[index] + ", $dep"
    return lines.joinToString("\n") + "\n"
}

// ─── Contrôle des modules du runtime ───────────────────────────────────────────────────────────────────────────────
// jdeps (JDK 21 du toolchain) liste les modules que demandent les jars du runtime bureau et ceux de l'app. Un module
// demandé qui n'est pas dans `jlinkModules` ferait échouer l'app installée à l'exécution : la tâche échoue avant.
val checkJlinkModules = tasks.register("checkJlinkModules") {
    group = "verification"
    description = "Échoue si jdeps demande au runtime bureau un module absent de jlinkModules (nativeDistributions)."
    val launcher = javaToolchains.launcherFor { languageVersion.set(JavaLanguageVersion.of(21)) }
    // Bibliothèques modulaires que jdeps doit trouver sur le module-path (okhttp3 -> okio).
    val jdepsModulePathPrefixes = listOf("okio-")
    val runtimeJars = configurations.getByName("jvmRuntimeClasspath")
    val appJar = tasks.named<Jar>("jvmJar")
    inputs.files(runtimeJars, appJar)
    doLast {
        val jdepsName = if (hostOs.startsWith("windows")) "jdeps.exe" else "jdeps"
        val jdeps = launcher.get().metadata.installationPath.asFile.resolve("bin/$jdepsName")
        val jars = (runtimeJars.files + appJar.get().archiveFile.get().asFile).filter { it.exists() }.map { it.absolutePath }
        val out = temporaryDir.resolve("jdeps-modules.txt")
        val err = temporaryDir.resolve("jdeps-erreurs.txt")
        // jdeps doit résoudre les `requires` des jars modulaires (okhttp3 exige okio) : ceux de `jdepsModulePathPrefixes`
        // vont sur le module-path, le reste en class-path. Pas tous sur le module-path : les paquets partagés de Compose
        // (ui.skiko.desktop, ui.text.desktop) y feraient échouer jdeps.
        val (modulePath, classPath) = jars.partition { path -> jdepsModulePathPrefixes.any { File(path).name.startsWith(it) } }
        val options = buildList {
            addAll(listOf("--ignore-missing-deps", "--multi-release", "21"))
            if (modulePath.isNotEmpty()) addAll(listOf("--module-path", modulePath.joinToString(File.pathSeparator)))
            if (classPath.isNotEmpty()) addAll(listOf("--class-path", classPath.joinToString(File.pathSeparator)))
            addAll(listOf("--print-module-deps"))
        }
        val exit = ProcessBuilder(listOf(jdeps.absolutePath) + options + jars).redirectOutput(out).redirectError(err).start().waitFor()
        // jdeps écrit ses erreurs sur stdout : on remonte les deux flux.
        if (exit != 0) throw GradleException("jdeps a échoué (code $exit) : ${out.readText().trim()} ${err.readText().trim()}")
        // jdeps imprime ses avertissements (« Warning: split package ») sur la même sortie : la liste est sur la dernière ligne.
        val moduleLine = out.readLines().lastOrNull { it.isNotBlank() }.orEmpty()
        val required = moduleLine.split(',').map { it.trim() }.filter { it.isNotEmpty() }.toSortedSet()
        val missing = required - jlinkModules.toSet()
        if (missing.isNotEmpty()) {
            throw GradleException(
                "Modules requis par le runtime bureau absents de jlinkModules (desktopApp/build.gradle.kts) : " +
                    "${missing.joinToString(", ")}. Ajoute-les à la liste, sinon l'app installée échoue à l'exécution.",
            )
        }
        logger.lifecycle("jlink : modules requis ${required.joinToString(", ")} ; tous présents dans jlinkModules.")
    }
}

tasks.matching { it.name == "check" }.configureEach { dependsOn(checkJlinkModules) }
