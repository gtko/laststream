// Gardes d'architecture de l'app native (les 10 concepts « code IA clean », voir scripts/arch/ pour le TypeScript).
// Tests JVM (Konsist) qui lisent les sources des autres modules ; la dette existante est gelée dans
// config/baselines.json, qui ne peut que rétrécir (scripts/arch/ratchet-shrink-only.mjs en PR).
// Mise à jour des cliquets après remboursement de dette : ARCH_UPDATE_BASELINES=1 ./gradlew :arch:test
plugins {
    alias(libs.plugins.kotlinJvm)
    alias(libs.plugins.kotlinSerialization)
}

kotlin { jvmToolchain(21) }

dependencies {
    testImplementation(kotlin("test"))
    testImplementation(libs.konsist)
    testImplementation(libs.kotlinx.serialization.json)
}

val nativeRoot = rootProject.layout.projectDirectory
val checkedModules = listOf("core", "player", "ui", "androidApp", "desktopApp")
tasks.test {
    // Concept 2 : les rapports detekt des modules sont comparés aux plafonds gelés.
    dependsOn(checkedModules.map { ":$it:detekt" })
    checkedModules.forEach { inputs.file(nativeRoot.file("$it/build/reports/detekt/detekt.xml")).optional().withPathSensitivity(PathSensitivity.RELATIVE) }
    systemProperty("native.root", nativeRoot.asFile.absolutePath)
    environment("ARCH_UPDATE_BASELINES", System.getenv("ARCH_UPDATE_BASELINES") ?: "0")
    // Les gardes lisent les sources, les cliquets et les rapports detekt : à relancer dès que l'un d'eux change.
    checkedModules.forEach {
        inputs.dir(nativeRoot.dir("$it/src")).withPathSensitivity(PathSensitivity.RELATIVE)
        inputs.file(nativeRoot.file("$it/build.gradle.kts")).withPathSensitivity(PathSensitivity.RELATIVE)
    }
    inputs.files(fileTree(nativeRoot.dir("spec"))).withPathSensitivity(PathSensitivity.RELATIVE)
    inputs.file(nativeRoot.file("config/baselines.json")).withPathSensitivity(PathSensitivity.RELATIVE)
    outputs.upToDateWhen { System.getenv("ARCH_UPDATE_BASELINES") != "1" }
    testLogging { events("failed"); exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL }
}
