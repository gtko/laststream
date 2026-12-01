//! Réglages fixes de la coque de bureau : fenêtre, mises à jour, services locaux, liens externes.

use url::Url;

// --- Fenêtre ---------------------------------------------------------------------------------------------------

/// Taille minimale de la fenêtre principale, en pixels logiques.
pub const WINDOW_MIN_WIDTH: i32 = 1000;
pub const WINDOW_MIN_HEIGHT: i32 = 600;

// --- Mises à jour ----------------------------------------------------------------------------------------------

/// Intervalle entre deux recherches de mise à jour : deux fois par jour.
pub const UPDATE_INTERVAL: u64 = 60 * 60 * 12;
/// Flux de version de Windows publié à chaque release ; ignoré avec `--no-autoupdater`.
pub const DEFAULT_AUTOUPDATER_ENDPOINT: &str = "https://app.laststream.app/app/windows/latest.json";
/// Seul hôte d'où peuvent venir le flux, sa description et l'installeur (redirections comprises).
pub const AUTOUPDATER_ALLOWED_HOSTS: &[&str] = &["app.laststream.app"];
/// Clé publique ed25519 (hex, 32 octets) qui doit avoir signé `latest.json` (signature détachée
/// `latest.json.sig`, en base64). La clé privée n'existe que dans le secret de release
/// `LASTSTREAM_UPDATE_SIGNING_KEY` (voir `scripts/sign-update.mjs`).
pub const AUTOUPDATER_PUBLIC_KEY_HEX: &str =
    "4787c01d82cd2623d18040564ede9132347d8d9a234f1c55e85e013bcc8807d8";

// --- Services locaux -------------------------------------------------------------------------------------------

/// Interface chargée en mode `--development` (service local de développement).
pub const DEV_WEBUI_URL: &str = "http://127.0.0.1:11470";
/// Variables d'environnement transmises aux services enfants.
pub const ENV_SERVER_DEV_MODE: &str = "LASTSTREAM_SERVER_DEV_MODE";
pub const ENV_SERVER_IPC_KEY: &str = "SERVER_IPC_KEY";
/// Nombre de lignes de journal gardées par service enfant (pour le rapport d'erreur).
pub const SRV_LOG_SIZE: usize = 20;

// --- Liens externes --------------------------------------------------------------------------------------------

/// Adresse à ouvrir dans le navigateur par défaut, ou `None` si elle doit rester dans l'app. Seuls `http` et
/// `https` passent : fichiers locaux, chemins Windows (`C:\…` se lit comme un schéma d'une lettre) et autres
/// schémas sont refusés.
pub fn safe_url(uri: &str) -> Option<String> {
    let parsed = Url::parse(uri).ok()?;
    if parsed.scheme() == "http" || parsed.scheme() == "https" {
        Some(parsed.into())
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_file_urls_are_not_opened_externally() {
        for uri in [
            "file:///C:/Users/Test%20User/subtitle.srt",
            "file:///D:/a/_temp/Test%20User/legenda%20%C3%A7%C3%A3o.srt",
            "FILE:///C:/Users/Test/subtitle.srt",
            "file://server/share/subtitle.srt",
        ] {
            assert_eq!(safe_url(uri), None, "{uri}");
        }
    }

    #[test]
    fn windows_paths_are_not_opened_externally() {
        for uri in [
            r"C:\Users\Test User\subtitle.srt",
            "C:/Users/Test User/legenda ção.srt",
        ] {
            assert_eq!(safe_url(uri), None, "{uri}");
        }
    }

    #[test]
    fn http_links_open_directly() {
        assert_eq!(
            safe_url("https://www.example.com/"),
            Some("https://www.example.com/".to_string())
        );
        assert_eq!(
            safe_url("https://www.themoviedb.org/movie/603?language=fr"),
            Some("https://www.themoviedb.org/movie/603?language=fr".to_string())
        );
        assert_eq!(
            safe_url("http://example.com/page?a=1"),
            Some("http://example.com/page?a=1".to_string())
        );
    }

    #[test]
    fn non_http_schemes_are_not_opened() {
        for uri in [
            "data:text/plain,hello",
            "javascript:alert(1)",
            "ftp://example.com/file",
            "ipfs://bafy",
            "rtp://example.com",
            "calc",
        ] {
            assert_eq!(safe_url(uri), None, "{uri}");
        }
    }

    #[test]
    fn invalid_urls_are_not_opened() {
        assert_eq!(safe_url("not a url"), None);
    }
}
