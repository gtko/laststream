rootProject.name = "laststream-native"

pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositories {
        google()
        mavenCentral()
    }
}

// :core    — données (API services/core, comptes, profils, bibliothèque, sources), sans Compose.
// :player  — moteur de lecture mpv (Android : libmpv, bureau : libmpv par JNA) + surface vidéo Compose.
// :ui      — design system (thème, animations, focus télécommande) et écrans, communs aux 3 plateformes.
// :androidApp / :desktopApp — points d'entrée minces.
// :arch     — gardes d'architecture (les 10 concepts), tests JVM sur les sources des autres modules.
include(":core", ":player", ":ui", ":androidApp", ":desktopApp", ":arch")
