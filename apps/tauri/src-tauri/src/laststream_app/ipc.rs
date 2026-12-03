//! Messages échangés entre la page et la coque de bureau.
//!
//! Format sur le fil (JSON), inchangé côté page (`apps/web/src/player/shell.ts`) :
//! - page → coque : `{"id": n, "args": ["méthode", paramètre?]}` ; `id: 0` est la poignée de main ;
//! - coque → page, poignée de main : `{"id":0,"object":"transport","type":3,"data":{"transport":{…}}}`, où
//!   `properties` liste les capacités de la coque sous la forme `["", nom, "", valeur]` ;
//! - coque → page, événement : `{"id":1,"object":"transport","type":1,"args":["événement", charge?]}`.

use serde::Deserialize;
use serde_json::{json, Value};

use crate::laststream_app::gpu_video_processing;

/// Type des messages « événement » et « poignée de main » attendus par la page.
const KIND_EVENT: u32 = 1;
const KIND_HANDSHAKE: u32 = 3;

/// Demande de choix du dossier de cache du serveur de streaming local.
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheDirectoryRequest {
    pub request_id: u64,
    pub server_url: String,
    pub directory: Option<String>,
}

/// Message reçu de la page.
#[derive(Debug, Clone, Deserialize)]
pub struct RPCRequest {
    pub id: u64,
    #[serde(default)]
    pub args: Option<Vec<Value>>,
}

impl RPCRequest {
    /// La page ouvre l'échange avec un message d'identifiant 0.
    pub fn is_handshake(&self) -> bool {
        self.id == 0
    }

    /// Nom de la commande : premier élément de `args`, s'il est une chaîne.
    pub fn get_method(&self) -> Option<&str> {
        self.args.as_deref()?.first()?.as_str()
    }

    /// Paramètre de la commande : second élément de `args`.
    pub fn get_params(&self) -> Option<&Value> {
        self.args.as_deref()?.get(1)
    }
}

/// Forme attendue du paramètre (`args[1]`) d'une commande de la liste blanche.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ParamKind {
    /// Aucun paramètre lu.
    Unused,
    /// Le gestionnaire valide son argument et répond lui-même en cas d'erreur
    /// (`download-*`, `native-range`) : la liste ne doit pas les faire taire.
    SelfChecked,
    /// Objet JSON requis.
    Object,
    /// Chaîne JSON requise.
    Str,
    /// Booléen JSON requis.
    Bool,
    /// Tableau JSON requis.
    Array,
}

/// Commandes que la page peut envoyer au shell, avec la forme attendue de leur paramètre.
///
/// Seule source de vérité : une méthode absente de cette liste est refusée et journalisée
/// avant tout traitement (`app.rs`). Une méthode présente doit avoir son traitement dans
/// `app.rs`. Ajouter une commande = la déclarer ici avec sa forme, puis la traiter.
/// Les `download-*` (`downloads::is_worker_method`) et `mpv-*` (`laststream_player`) sont listés un à un.
pub const ALLOWED_COMMANDS: &[(&str, ParamKind)] = &[
    // Fenêtre et interface
    ("win-set-interface-scale", ParamKind::Object),
    ("win-set-visibility", ParamKind::Object),
    ("win-set-pip", ParamKind::Object),
    ("win-drag", ParamKind::Unused),
    ("win-focus", ParamKind::Unused),
    // Cycle de vie
    ("app-ready", ParamKind::Unused),
    ("app-error", ParamKind::Unused),
    ("quit", ParamKind::Unused),
    ("autoupdater-notif-clicked", ParamKind::Unused),
    // Liens et lecteur externes
    ("open-external", ParamKind::Str),
    ("play-external", ParamKind::Str),
    // Sélecteur de dossier du cache
    ("pick-cache-directory", ParamKind::Object),
    // Téléchargements
    ("download-folder-pick", ParamKind::Unused),
    ("download-folder-get", ParamKind::Unused),
    ("download-folder-reveal", ParamKind::Unused),
    ("download-usage", ParamKind::Unused),
    ("download-open", ParamKind::SelfChecked),
    ("download-write", ParamKind::SelfChecked),
    ("download-truncate", ParamKind::SelfChecked),
    ("download-size", ParamKind::SelfChecked),
    ("download-finalize", ParamKind::SelfChecked),
    ("download-path", ParamKind::SelfChecked),
    ("download-remove", ParamKind::SelfChecked),
    // Ponts HTTP et lecture par plages
    ("native-http", ParamKind::Object),
    ("native-addon-http", ParamKind::Object),
    ("native-box-playlist", ParamKind::Object),
    ("native-range", ParamKind::SelfChecked),
    ("native-range-cancel", ParamKind::Object),
    ("native-range-caps", ParamKind::Unused),
    // Serveurs de médias de l'utilisateur (Plex, Jellyfin, Emby) et dossiers de vidéos (LAST-1667)
    ("native-media-http", ParamKind::Object),
    ("media-folder-pick", ParamKind::Object),
    ("media-folder-scan", ParamKind::Object),
    ("media-folder-remove", ParamKind::Object),
    ("media-folder-base", ParamKind::Object),
    // Lecteur mpv
    ("mpv-set-prop", ParamKind::Array),
    ("mpv-command", ParamKind::Array),
    ("mpv-observe-prop", ParamKind::Str),
    ("mpv-set-gpu-video-processing", ParamKind::Bool),
    // Image affichée pour « Qui est à l'écran ? » (LAST-1692) : `{id, maxWidth}`, réponse `mpv-frame`.
    ("mpv-frame", ParamKind::Object),
    // Choix du moteur de lecture (LAST-504) : `{backend:"mpv"|"libvlc"}`. Sorties : `player-capabilities` (moteurs disponibles) et `player-backend`
    // `{backend}` (moteur réellement actif après la demande, repli sur mpv compris).
    ("player-set-backend", ParamKind::Object),
    ("player-get-capabilities", ParamKind::Unused),
];

/// Vérifie qu'une méthode est dans la liste blanche et que son paramètre a la forme attendue.
/// Renvoie la raison du refus, sans la valeur du paramètre (rien de sensible dans le journal).
pub fn check_command(method: &str, params: Option<&serde_json::Value>) -> Result<(), &'static str> {
    let Some((_, kind)) = ALLOWED_COMMANDS.iter().find(|(name, _)| *name == method) else {
        return Err("command not in the allowlist");
    };
    let shape_ok = match kind {
        ParamKind::Unused | ParamKind::SelfChecked => true,
        ParamKind::Object => params.is_some_and(|p| p.is_object()),
        ParamKind::Str => params.is_some_and(|p| p.is_string()),
        ParamKind::Bool => params.is_some_and(|p| p.is_boolean()),
        ParamKind::Array => params.is_some_and(|p| p.is_array()),
    };
    if shape_ok {
        Ok(())
    } else {
        Err("argument has the wrong JSON type")
    }
}

/// Fabrique des messages envoyés à la page (chaînes JSON prêtes à poster).
pub struct RPCResponse;

impl RPCResponse {
    /// Réponse à la poignée de main : capacités de la coque. `player_backends` est un tableau JSON
    /// des moteurs de lecture utilisables (`["mpv"]` ou `["mpv","libvlc"]`).
    pub fn get_handshake(streaming_server_url: Option<&str>, player_backends: &str) -> String {
        let capabilities: [(&str, String); 9] = [
            ("shellVersion", env!("CARGO_PKG_VERSION").to_owned()),
            (
                "gpuVideoProcessing",
                gpu_video_processing::gpu_video_processing_supported().to_string(),
            ),
            (
                "cacheDirectoryPicker",
                streaming_server_url.is_some().to_string(),
            ),
            (
                "streamingServerUrl",
                streaming_server_url.unwrap_or("").to_owned(),
            ),
            ("nativeInterfaceScale", "true".to_owned()),
            ("nativeAssSubtitles", "true".to_owned()),
            // Texte des sous-titres de mpv (`sub-text`, `secondary-sub-text`) : la page dessine le double sous-titre.
            ("subtitleText", "true".to_owned()),
            ("downloadStore", "true".to_owned()),
            ("playerBackends", player_backends.to_owned()),
        ];
        // La page lit chaque entrée par position : `[_, nom, _, valeur]` ; la première est réservée (vide).
        let mut properties = vec![json!([])];
        properties.extend(
            capabilities
                .iter()
                .map(|(name, value)| json!(["", name, "", value])),
        );
        Self::encode(&json!({
            "id": 0,
            "object": "transport",
            "type": KIND_HANDSHAKE,
            "data": { "transport": {
                "properties": properties,
                "signals": [],
                "methods": [["onEvent", ""]],
            }},
        }))
    }

    /// Événement générique : `message` est le tableau `["événement", charge?]` (ou rien).
    pub fn response_message(message: Option<Value>) -> String {
        let mut envelope = json!({ "id": 1, "object": "transport", "type": KIND_EVENT });
        if let Some(args) = message {
            envelope["args"] = args;
        }
        Self::encode(&envelope)
    }

    fn event(name: &str, payload: Value) -> String {
        Self::response_message(Some(json!([name, payload])))
    }

    /// Sérialise un message ; un échec (jamais attendu) est journalisé et un objet vide part à la place.
    fn encode(value: &Value) -> String {
        serde_json::to_string(value).unwrap_or_else(|error| {
            crate::laststream_app::robust::report_error("ipc: réponse non sérialisable", &error);
            "{}".to_owned()
        })
    }

    /// Fenêtre affichée, cachée ou passée en plein écran.
    pub fn visibility_change(visible: bool, visibility: u32, is_full_screen: bool) -> String {
        Self::event(
            "win-visibility-changed",
            json!({ "visible": visible, "visibility": visibility, "isFullscreen": is_full_screen }),
        )
    }

    pub fn pip_change(pip: bool) -> String {
        Self::event("win-pip-changed", json!({ "pip": pip }))
    }

    /// État de la fenêtre (normale, réduite, agrandie, plein écran).
    pub fn state_change(state: u32) -> String {
        Self::event("win-state-changed", json!({ "state": state }))
    }

    /// Une mise à jour est prête : la page affiche sa notification.
    pub fn update_available() -> String {
        Self::response_message(Some(json!(["autoupdater-show-notif"])))
    }

    /// Touche multimédia du clavier (lecture, pause, suivant…).
    pub fn media_key(action: &str) -> String {
        Self::event("media-key", json!(action))
    }

    /// Réponse du pont HTTP natif (voir native_http.rs) : `native-http-response` avec l'identifiant de la requête.
    pub fn native_http_response(payload: Value) -> String {
        Self::event("native-http-response", payload)
    }

    /// Morceau du pont de lecture par plages (voir native_range.rs), émis pendant la lecture.
    pub fn native_range_chunk(payload: Value) -> String {
        Self::event("native-range-chunk", payload)
    }

    /// Réponse finale du pont de lecture par plages : statut et en-têtes, ou erreur.
    pub fn native_range_response(payload: Value) -> String {
        Self::event("native-range-response", payload)
    }

    /// Capacités du pont de lecture par plages, en réponse à `native-range-caps`.
    pub fn native_range_caps(payload: Value) -> String {
        Self::event("native-range-caps", payload)
    }

    /// Réponse d'une méthode `download-*` (voir downloads.rs) : `["nom-de-méthode", {ok, ...}]`.
    pub fn download_reply(method: &str, payload: Value) -> String {
        Self::event(method, payload)
    }

    /// Résultat du sélecteur de dossier de cache : chemin choisi, annulation (`null`) ou erreur.
    pub fn cache_directory_selected(
        request_id: u64,
        result: Result<Option<String>, String>,
    ) -> String {
        let (path, error) = result.map_or_else(|e| (None, Some(e)), |p| (p, None));
        Self::event(
            "cache-directory-selected",
            json!({ "requestId": request_id, "path": path, "error": error }),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_params(kind: ParamKind) -> Option<serde_json::Value> {
        match kind {
            ParamKind::Unused | ParamKind::SelfChecked => None,
            ParamKind::Object => Some(json!({})),
            ParamKind::Str => Some(json!("https://example.com/")),
            ParamKind::Bool => Some(json!(true)),
            ParamKind::Array => Some(json!([])),
        }
    }

    #[test]
    fn listed_commands_are_accepted_with_their_parameter_shape() {
        for (name, kind) in ALLOWED_COMMANDS {
            let params = sample_params(*kind);
            assert!(
                check_command(name, params.as_ref()).is_ok(),
                "{} must be accepted with a {:?} parameter",
                name,
                kind
            );
        }
    }

    #[test]
    fn unlisted_commands_are_refused() {
        for method in [
            "eval-script",
            "download-delete",
            "mpv-unknown",
            "QUIT",
            "quit ",
            "",
        ] {
            assert!(
                check_command(method, None).is_err(),
                "{:?} is not in the allowlist and must be refused",
                method
            );
        }
    }

    #[test]
    fn a_listed_command_with_the_wrong_parameter_type_is_refused() {
        assert!(check_command("open-external", Some(&json!(42))).is_err());
        assert!(check_command("win-set-pip", None).is_err());
        assert!(check_command("mpv-command", Some(&json!("stop"))).is_err());
        assert!(check_command("mpv-set-gpu-video-processing", Some(&json!("yes"))).is_err());
    }

    #[test]
    fn the_allowlist_has_no_duplicate_names() {
        let mut names: Vec<&str> = ALLOWED_COMMANDS.iter().map(|(name, _)| *name).collect();
        let listed = names.len();
        names.sort_unstable();
        names.dedup();
        assert_eq!(names.len(), listed);
    }

    #[test]
    fn handshake_announces_the_download_store() {
        let wire: serde_json::Value =
            serde_json::from_str(&RPCResponse::get_handshake(None, "[\"mpv\"]")).unwrap();
        let properties = wire["data"]["transport"]["properties"].as_array().unwrap();
        let announced = properties
            .iter()
            .find(|entry| entry[1] == "downloadStore")
            .map(|entry| entry[3].clone());
        assert_eq!(announced, Some(json!("true")));
        let backends = properties
            .iter()
            .find(|entry| entry[1] == "playerBackends")
            .map(|entry| entry[3].clone());
        assert_eq!(backends, Some(json!("[\"mpv\"]")));
    }
}
