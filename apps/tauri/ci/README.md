# Clé de test des APK de la CI

`ci-test.keystore` signe les APK de test de `tauri-ci.yml` (mot de passe et alias publics : `android` / `androiddebugkey`).
Clé fixe et publique, réservée aux essais : chaque APK de test s'installe par-dessus le précédent (`adb install -r`), sans
désinstaller l'app ni perdre la connexion. Elle n'est PAS celle des releases (secret `ANDROID_DEBUG_KEYSTORE_B64`) : un APK
de test ne s'installe pas par-dessus une release, et inversement.
