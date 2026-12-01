//! Messages du lecteur, côté coque. La page (`apps/web/src/player/shell.ts`) envoie des appels `mpv-*` sous la forme
//! `[méthode, paramètre]` ; le lecteur répond par des signaux `[nom, charge]`, enveloppés par `ipc::RPCResponse`.
//!
//! Appels reçus :
//! - `["mpv-observe-prop", nom]` : suivre une propriété (le format de lecture dépend de la propriété, voir
//!   [`PROPERTIES`]) ;
//! - `["mpv-set-prop", [nom, valeur]]` : valeur booléenne, numérique ou texte ;
//! - `["mpv-command", [commande, arguments…]]` : `stop`, `loadfile`, `sub-add`, `sub-remove` (voir [`MediaCommand`]) ;
//! - `["mpv-set-gpu-video-processing", booléen]` : accepté et ignoré (traitement NVIDIA non proposé).
//!
//! Signaux émis : `mpv-prop-change {name, data}`, `mpv-event-ended {reason, error?}`,
//! `mpv-event-video-ready {loadId, ready}`, `player-capabilities {backends}`, `player-backend {backend}`.

use libmpv2::{events::PropertyData, mpv_end_file_reason, EndFileReason, Format};
use serde_json::{json, Number, Value};

// --- Propriétés ------------------------------------------------------------------------------------------------

/// Comment mpv doit lire une propriété suivie.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PropKind {
    Flag,
    Int,
    Double,
    Text,
}

impl PropKind {
    pub fn mpv_format(self) -> Format {
        match self {
            PropKind::Flag => Format::Flag,
            PropKind::Int => Format::Int64,
            PropKind::Double => Format::Double,
            PropKind::Text => Format::String,
        }
    }
}

/// Seules propriétés que la page peut lire ou régler, avec leur format de lecture.
pub const PROPERTIES: &[(&str, PropKind)] = &[
    // Lecture en cours
    ("pause", PropKind::Flag),
    ("paused-for-cache", PropKind::Flag),
    ("seeking", PropKind::Flag),
    ("eof-reached", PropKind::Flag),
    ("time-pos", PropKind::Double),
    ("duration", PropKind::Double),
    ("speed", PropKind::Double),
    ("cache-buffering-state", PropKind::Double),
    ("demuxer-cache-time", PropKind::Double),
    // Son (`af` : seulement les préréglages de [`audio_filter`], jamais un filtre écrit par la page)
    ("volume", PropKind::Double),
    ("mute", PropKind::Double),
    ("af", PropKind::Text),
    // Pistes (`secondary-sid` : second sous-titre du mode apprentissage de langue)
    ("aid", PropKind::Int),
    ("vid", PropKind::Int),
    ("sid", PropKind::Int),
    ("secondary-sid", PropKind::Int),
    ("track-list", PropKind::Text),
    // Sous-titres
    ("sub-delay", PropKind::Double),
    ("sub-scale", PropKind::Double),
    ("sub-pos", PropKind::Double),
    ("sub-ass-override", PropKind::Text),
    ("sub-color", PropKind::Text),
    ("sub-back-color", PropKind::Text),
    ("sub-border-color", PropKind::Text),
    // Image (marges : mini-lecteur calé dans une vignette de la page)
    ("keepaspect", PropKind::Flag),
    ("panscan", PropKind::Double),
    ("video-margin-ratio-left", PropKind::Double),
    ("video-margin-ratio-right", PropKind::Double),
    ("video-margin-ratio-top", PropKind::Double),
    ("video-margin-ratio-bottom", PropKind::Double),
    ("video-params", PropKind::Text),
    ("vf", PropKind::Text),
    ("vo", PropKind::Text),
    ("hwdec", PropKind::Text),
    // Divers
    ("metadata", PropKind::Text),
    ("path", PropKind::Text),
    ("osc", PropKind::Text),
    ("input-default-bindings", PropKind::Text),
    ("input-vo-keyboard", PropKind::Text),
    ("mpv-version", PropKind::Text),
    ("ffmpeg-version", PropKind::Text),
];

/// Propriétés texte dont mpv renvoie du JSON : la page les reçoit déjà décodées.
const JSON_PROPERTIES: &[&str] = &["track-list", "video-params", "metadata"];

/// Mode nuit (LAST-1683) : un compresseur tasse les pics (explosions, musique) au-dessus d'environ -30 dB, puis une
/// normalisation dynamique lente remonte les passages calmes (dialogues) sans pomper.
pub const NIGHT_AUDIO_FILTER: &str = "lavfi=[acompressor=threshold=0.03:ratio=8:attack=5:release=300:makeup=4,dynaudnorm=f=250:g=15:p=0.9:m=8]";

/// Filtre audio d'un préréglage envoyé par la page : `night` ou `""` (aucun). Tout autre texte est refusé (un filtre lavfi
/// libre pourrait lire ou écrire des fichiers).
fn audio_filter(value: &Setting) -> Option<Setting> {
    match value {
        Setting::Text(preset) if preset == "night" => {
            Some(Setting::Text(NIGHT_AUDIO_FILTER.to_owned()))
        }
        Setting::Text(preset) if preset.is_empty() => Some(Setting::Text(String::new())),
        _ => None,
    }
}

/// Valeur envoyée par `mpv-set-prop`.
#[derive(Clone, Debug, PartialEq)]
pub enum Setting {
    Flag(bool),
    Number(f64),
    Text(String),
}

impl Setting {
    fn from_json(value: &Value) -> Option<Self> {
        match value {
            Value::Bool(flag) => Some(Setting::Flag(*flag)),
            Value::Number(number) => number.as_f64().map(Setting::Number),
            Value::String(text) => Some(Setting::Text(text.clone())),
            _ => None,
        }
    }
}

// --- Commandes -------------------------------------------------------------------------------------------------

/// Commandes `mpv-command` acceptées ; toute autre forme est refusée.
#[derive(Clone, Debug, PartialEq)]
pub enum MediaCommand {
    Stop,
    /// `loadfile <url>`, ou `loadfile <url> replace [-1] start=+<secondes>`.
    Load {
        url: String,
        start: Option<f64>,
    },
    /// `sub-add <url> auto <titre> <langue>`.
    AddSubtitle {
        url: String,
        title: String,
        language: String,
    },
    /// `sub-remove <piste>` (numéro de piste strictement positif).
    RemoveSubtitle {
        track: u64,
    },
}

/// Position de départ `start=+<secondes>` (seule option de `loadfile` acceptée).
fn start_seconds(option: &str) -> Option<f64> {
    let seconds: f64 = option.strip_prefix("start=+")?.parse().ok()?;
    (seconds.is_finite() && seconds >= 0.0).then_some(seconds)
}

impl MediaCommand {
    pub fn parse(words: &[&str]) -> Option<Self> {
        let command = match *words {
            ["stop"] => MediaCommand::Stop,
            ["loadfile", url] => MediaCommand::Load {
                url: url.to_owned(),
                start: None,
            },
            ["loadfile", url, "replace", option] | ["loadfile", url, "replace", "-1", option] => {
                MediaCommand::Load {
                    url: url.to_owned(),
                    start: Some(start_seconds(option)?),
                }
            }
            ["sub-add", url, "auto", title, language] => MediaCommand::AddSubtitle {
                url: url.to_owned(),
                title: title.to_owned(),
                language: language.to_owned(),
            },
            ["sub-remove", track] => {
                let track: u64 = track.parse().ok()?;
                if track == 0 {
                    return None;
                }
                MediaCommand::RemoveSubtitle { track }
            }
            _ => return None,
        };
        Some(command)
    }

    /// Arguments à passer à mpv, nom de la commande en tête.
    pub fn to_mpv_args(&self) -> Vec<String> {
        match self {
            MediaCommand::Stop => vec!["stop".into()],
            MediaCommand::Load { url, start: None } => vec!["loadfile".into(), url.clone()],
            MediaCommand::Load {
                url,
                start: Some(seconds),
            } => vec![
                "loadfile".into(),
                url.clone(),
                "replace".into(),
                "-1".into(),
                format!("start=+{seconds}"),
            ],
            MediaCommand::AddSubtitle {
                url,
                title,
                language,
            } => vec![
                "sub-add".into(),
                url.clone(),
                "auto".into(),
                title.clone(),
                language.clone(),
            ],
            MediaCommand::RemoveSubtitle { track } => vec!["sub-remove".into(), track.to_string()],
        }
    }

    pub fn is_subtitle(&self) -> bool {
        matches!(
            self,
            MediaCommand::AddSubtitle { .. } | MediaCommand::RemoveSubtitle { .. }
        )
    }

    /// Le média change-t-il, et si oui un fichier est-il chargé ? (`None` pour les sous-titres.)
    pub fn loads_media(&self) -> Option<bool> {
        match self {
            MediaCommand::Stop => Some(false),
            MediaCommand::Load { .. } => Some(true),
            _ => None,
        }
    }
}

// --- Appels reçus ----------------------------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq)]
pub enum PlayerCall {
    Observe(&'static str, PropKind),
    Set(&'static str, Setting),
    Command(MediaCommand),
    GpuProcessing(bool),
}

/// Nom connu, renvoyé sous sa forme statique (la table fait foi).
fn known_property(value: &Value) -> Result<(&'static str, PropKind), String> {
    let name = value.as_str().ok_or("nom de propriété attendu")?;
    PROPERTIES
        .iter()
        .find(|(known, _)| *known == name)
        .map(|(known, kind)| (*known, *kind))
        .ok_or_else(|| format!("propriété inconnue : {name}"))
}

impl PlayerCall {
    /// Décode `[méthode, paramètre]` tel que transmis par la coque.
    pub fn parse(raw: &str) -> Result<Self, String> {
        let message: Value = serde_json::from_str(raw).map_err(|e| e.to_string())?;
        let (method, param) = match message.as_array().map(Vec::as_slice) {
            Some([Value::String(method), param]) => (method.as_str(), param),
            _ => return Err("forme [méthode, paramètre] attendue".into()),
        };
        match method {
            "mpv-observe-prop" => {
                let (name, kind) = known_property(param)?;
                Ok(PlayerCall::Observe(name, kind))
            }
            "mpv-set-prop" => match param.as_array().map(Vec::as_slice) {
                Some([name, value]) => {
                    let (name, _) = known_property(name)?;
                    let value = Setting::from_json(value).ok_or("valeur non prise en charge")?;
                    let value = if name == "af" {
                        audio_filter(&value).ok_or("filtre audio inconnu")?
                    } else {
                        value
                    };
                    Ok(PlayerCall::Set(name, value))
                }
                _ => Err("[nom, valeur] attendu".into()),
            },
            "mpv-command" => {
                let words = param
                    .as_array()
                    .ok_or("liste d'arguments attendue")?
                    .iter()
                    .map(|word| word.as_str().ok_or("argument texte attendu"))
                    .collect::<Result<Vec<_>, _>>()?;
                MediaCommand::parse(&words)
                    .map(PlayerCall::Command)
                    .ok_or_else(|| format!("commande refusée : {words:?}"))
            }
            "mpv-set-gpu-video-processing" => param
                .as_bool()
                .map(PlayerCall::GpuProcessing)
                .ok_or_else(|| "booléen attendu".into()),
            other => Err(format!("appel inconnu : {other}")),
        }
    }
}

// --- Signaux émis ----------------------------------------------------------------------------------------------

fn signal(name: &str, payload: Value) -> Value {
    json!([name, payload])
}

/// `mpv-prop-change` ; `Err` si mpv renvoie un nombre non fini ou un JSON illisible.
pub fn property_changed(name: &str, data: PropertyData) -> Result<Value, String> {
    let number = |n: f64| {
        Number::from_f64(n)
            .map(Value::Number)
            .ok_or_else(|| format!("{name} : nombre invalide"))
    };
    let data = match data {
        PropertyData::Flag(flag) => Value::Bool(flag),
        PropertyData::Int64(n) => number(n as f64)?,
        PropertyData::Double(n) => number(n)?,
        PropertyData::OsdStr(text) => Value::String(text.to_owned()),
        PropertyData::Str(text) if JSON_PROPERTIES.contains(&name) => {
            serde_json::from_str(text).map_err(|e| format!("{name} : JSON illisible ({e})"))?
        }
        PropertyData::Str(text) => Value::String(text.to_owned()),
    };
    Ok(signal(
        "mpv-prop-change",
        json!({ "name": name, "data": data }),
    ))
}

/// `mpv-event-ended` : la fin en erreur porte une erreur non critique.
pub fn playback_ended(reason: EndFileReason) -> Value {
    let label = match reason {
        mpv_end_file_reason::Eof => "eof",
        mpv_end_file_reason::Stop => "stop",
        mpv_end_file_reason::Quit => "quit",
        mpv_end_file_reason::Error => "error",
        mpv_end_file_reason::Redirect => "redirect",
        _ => "other",
    };
    let mut payload = json!({ "reason": label });
    if reason == mpv_end_file_reason::Error {
        payload["error"] = json!({ "message": "Unknown error", "critical": false });
    }
    signal("mpv-event-ended", payload)
}

/// `mpv-event-video-ready` : `ready=false` au début d'un chargement, `true` à la première image.
pub fn video_ready(load_id: u64, ready: bool) -> Value {
    signal(
        "mpv-event-video-ready",
        json!({ "loadId": load_id, "ready": ready }),
    )
}

/// `player-capabilities` : cette coque n'a que mpv.
pub fn capabilities() -> Value {
    signal("player-capabilities", json!({ "backends": ["mpv"] }))
}

/// `player-backend` : moteur réellement actif.
pub fn active_backend() -> Value {
    signal("player-backend", json!({ "backend": "mpv" }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn calls_are_decoded() {
        assert_eq!(
            PlayerCall::parse(r#"["mpv-observe-prop","time-pos"]"#),
            Ok(PlayerCall::Observe("time-pos", PropKind::Double))
        );
        assert_eq!(
            PlayerCall::parse(r#"["mpv-set-prop",["volume",50]]"#),
            Ok(PlayerCall::Set("volume", Setting::Number(50.0)))
        );
        assert_eq!(
            PlayerCall::parse(r#"["mpv-set-prop",["pause",true]]"#),
            Ok(PlayerCall::Set("pause", Setting::Flag(true)))
        );
        assert_eq!(
            PlayerCall::parse(r#"["mpv-set-gpu-video-processing",false]"#),
            Ok(PlayerCall::GpuProcessing(false))
        );
        assert!(PlayerCall::parse(r#"["mpv-observe-prop","unknown-prop"]"#).is_err());
        assert!(PlayerCall::parse(r#"["mpv-set-prop",["volume",null]]"#).is_err());
        assert!(PlayerCall::parse(r#"["player-set-backend",{"backend":"mpv"}]"#).is_err());
    }

    #[test]
    fn audio_filter_accepts_only_presets() {
        assert_eq!(
            PlayerCall::parse(r#"["mpv-set-prop",["af","night"]]"#),
            Ok(PlayerCall::Set(
                "af",
                Setting::Text(NIGHT_AUDIO_FILTER.to_owned())
            ))
        );
        assert_eq!(
            PlayerCall::parse(r#"["mpv-set-prop",["af",""]]"#),
            Ok(PlayerCall::Set("af", Setting::Text(String::new())))
        );
        for refused in [
            r#"["mpv-set-prop",["af","lavfi=[amovie=/etc/passwd]"]]"#,
            r#"["mpv-set-prop",["af",true]]"#,
            r#"["mpv-set-prop",["af",1]]"#,
        ] {
            assert!(PlayerCall::parse(refused).is_err(), "{refused}");
        }
    }

    #[test]
    fn commands_are_whitelisted() {
        let parse = |raw: &str| match PlayerCall::parse(raw) {
            Ok(PlayerCall::Command(command)) => Some(command),
            _ => None,
        };
        assert_eq!(
            parse(r#"["mpv-command",["stop"]]"#),
            Some(MediaCommand::Stop)
        );
        assert_eq!(
            parse(
                r#"["mpv-command",["loadfile","https://x.y/a.mkv","replace","-1","start=+12.5"]]"#
            ),
            Some(MediaCommand::Load {
                url: "https://x.y/a.mkv".into(),
                start: Some(12.5)
            })
        );
        assert_eq!(
            parse(r#"["mpv-command",["loadfile","https://x.y/a.mkv","replace","start=+3"]]"#),
            Some(MediaCommand::Load {
                url: "https://x.y/a.mkv".into(),
                start: Some(3.0)
            })
        );
        assert_eq!(
            parse(r#"["mpv-command",["sub-remove","2"]]"#),
            Some(MediaCommand::RemoveSubtitle { track: 2 })
        );
        for refused in [
            r#"["mpv-command",["loadfile","a","replace","-1","script=evil.lua"]]"#,
            r#"["mpv-command",["loadfile","a","replace","start=-4"]]"#,
            r#"["mpv-command",["sub-remove","0"]]"#,
            r#"["mpv-command",["run","calc"]]"#,
            r#"["mpv-command",["stop",1]]"#,
        ] {
            assert_eq!(parse(refused), None, "{refused}");
        }
    }

    #[test]
    fn commands_round_trip() {
        for command in [
            MediaCommand::Stop,
            MediaCommand::Load {
                url: "file:///a.mkv".into(),
                start: None,
            },
            MediaCommand::Load {
                url: "file:///a.mkv".into(),
                start: Some(42.5),
            },
            MediaCommand::AddSubtitle {
                url: "http://s/a.srt".into(),
                title: "FR".into(),
                language: "fre".into(),
            },
            MediaCommand::RemoveSubtitle { track: 3 },
        ] {
            let args = command.to_mpv_args();
            let words: Vec<&str> = args.iter().map(String::as_str).collect();
            assert_eq!(MediaCommand::parse(&words), Some(command));
        }
    }

    #[test]
    fn signals_keep_the_page_format() {
        assert_eq!(
            video_ready(4, true),
            json!(["mpv-event-video-ready", { "loadId": 4, "ready": true }])
        );
        assert_eq!(
            playback_ended(mpv_end_file_reason::Error),
            json!(["mpv-event-ended", { "reason": "error", "error": { "message": "Unknown error", "critical": false } }])
        );
        assert_eq!(
            playback_ended(mpv_end_file_reason::Eof),
            json!(["mpv-event-ended", { "reason": "eof" }])
        );
        assert_eq!(
            property_changed("track-list", PropertyData::Str("[]")),
            Ok(json!(["mpv-prop-change", { "name": "track-list", "data": [] }]))
        );
        assert_eq!(
            property_changed("path", PropertyData::Str("[]")),
            Ok(json!(["mpv-prop-change", { "name": "path", "data": "[]" }]))
        );
        assert!(property_changed("time-pos", PropertyData::Double(f64::NAN)).is_err());
        assert_eq!(
            capabilities(),
            json!(["player-capabilities", { "backends": ["mpv"] }])
        );
        assert_eq!(
            active_backend(),
            json!(["player-backend", { "backend": "mpv" }])
        );
    }
}
