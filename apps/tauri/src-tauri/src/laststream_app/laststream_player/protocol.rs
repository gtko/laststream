//! Messages du lecteur, côté coque. La page (`apps/web/src/player/shell.ts`) envoie des appels `mpv-*` sous la forme
//! `[méthode, paramètre]` ; le lecteur répond par des signaux `[nom, charge]`, enveloppés par `ipc::RPCResponse`.
//!
//! Appels reçus :
//! - `["mpv-observe-prop", nom]` : suivre une propriété (le format de lecture dépend de la propriété, voir
//!   [`PROPERTIES`]) ;
//! - `["mpv-set-prop", [nom, valeur]]` : valeur booléenne, numérique ou texte ; `["picture", profil]` choisit un profil
//!   d'image (LAST-1726, voir [`picture`](super::picture)) ;
//! - `["mpv-command", [commande, arguments…]]` : `stop`, `loadfile`, `sub-add`, `sub-remove` (voir [`MediaCommand`]) ;
//! - `["mpv-set-gpu-video-processing", booléen]` : accepté et ignoré (traitement NVIDIA non proposé) ;
//! - `["mpv-frame", {id, maxWidth}]` : copie de l'image affichée, pour « Qui est à l'écran ? » (LAST-1692).
//!
//! Signaux émis : `mpv-prop-change {name, data}`, `mpv-event-ended {reason, error?}`,
//! `mpv-event-video-ready {loadId, ready}`, `mpv-frame {id, width, height, data}` (RGBA en base64) ou `{id, error}`,
//! `player-capabilities {backends, frame}`, `player-backend {backend}`.

use base64::Engine as _;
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
    // Mode apprentissage : texte des deux sous-titres, dessinés par la page en un seul bloc sous l'image (mpv ne les affiche
    // plus lui-même, le second irait en haut de l'image dans une autre police).
    ("sub-text", PropKind::Text),
    ("secondary-sub-text", PropKind::Text),
    ("sub-visibility", PropKind::Flag),
    ("secondary-sub-visibility", PropKind::Flag),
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

/// Réglage `picture` (LAST-1726) : profil d'image, jamais une liste de shaders venue de la page. Le nom est réservé à la
/// coque (ce n'est pas une propriété de mpv) ; la coque le traduit en `glsl-shaders` et `deband`.
pub const PICTURE: &str = "picture";

/// Profil d'image envoyé par la page : `anime`, `film` ou `""` (image d'origine). Tout autre texte est refusé.
fn picture_profile(value: &Value) -> Option<Setting> {
    match value.as_str()? {
        profile @ ("anime" | "film" | "") => Some(Setting::Text(profile.to_owned())),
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
    /// Image affichée demandée par la page (numéro de demande, largeur maximale en pixels).
    Frame {
        id: u64,
        max_width: u32,
    },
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
                Some([name, value]) if name.as_str() == Some(PICTURE) => picture_profile(value)
                    .map(|profile| PlayerCall::Set(PICTURE, profile))
                    .ok_or_else(|| "profil d'image inconnu".into()),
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
            "mpv-frame" => {
                let id = param
                    .get("id")
                    .and_then(Value::as_u64)
                    .ok_or("numéro de demande attendu")?;
                let max_width = param
                    .get("maxWidth")
                    .and_then(Value::as_u64)
                    .unwrap_or(FRAME_MAX_WIDTH as u64)
                    .clamp(64, FRAME_MAX_WIDTH as u64) as u32;
                Ok(PlayerCall::Frame { id, max_width })
            }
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

/// `player-capabilities` : cette coque n'a que mpv, sait rendre l'image affichée (`mpv-frame`) et appliquer les profils
/// d'image (`picture`).
pub fn capabilities() -> Value {
    signal(
        "player-capabilities",
        json!({ "backends": ["mpv"], "frame": true, "picture": true }),
    )
}

// --- Image affichée (« Qui est à l'écran ? », LAST-1692) ----------------------------------------------------------

/// Largeur maximale de l'image rendue à la page : assez pour des visages, sans faire transiter une image 4K.
pub const FRAME_MAX_WIDTH: u32 = 1920;

/// Image brute de `screenshot-raw` : pixels de 4 octets, lignes de `stride` octets.
pub struct RawFrame<'a> {
    pub width: usize,
    pub height: usize,
    pub stride: usize,
    pub format: &'a str,
    pub data: &'a [u8],
}

/// Image réduite (moyenne de blocs entiers) et convertie en RGBA opaque, prête pour un `ImageData`.
/// `None` si le format n'est pas un des formats 4 octets de mpv ou si les dimensions ne tiennent pas dans les données.
pub fn frame_to_rgba(raw: &RawFrame, max_width: u32) -> Option<(usize, usize, Vec<u8>)> {
    let (r, g, b) = match raw.format {
        "bgr0" | "bgra" => (2, 1, 0),
        "rgb0" | "rgba" => (0, 1, 2),
        _ => return None,
    };
    if raw.width == 0
        || raw.height == 0
        || raw.stride < raw.width * 4
        || raw.data.len() < raw.stride * (raw.height - 1) + raw.width * 4
    {
        return None;
    }
    let step = raw.width.div_ceil(max_width.max(1) as usize).max(1);
    let (w, h) = (raw.width / step, raw.height / step);
    if w == 0 || h == 0 {
        return None;
    }
    let area = (step * step) as u32;
    let mut out = Vec::with_capacity(w * h * 4);
    for oy in 0..h {
        for ox in 0..w {
            let mut sum = [0u32; 3];
            for dy in 0..step {
                let row = (oy * step + dy) * raw.stride;
                for dx in 0..step {
                    let px = row + (ox * step + dx) * 4;
                    sum[0] += raw.data[px + r] as u32;
                    sum[1] += raw.data[px + g] as u32;
                    sum[2] += raw.data[px + b] as u32;
                }
            }
            out.extend_from_slice(&[
                (sum[0] / area) as u8,
                (sum[1] / area) as u8,
                (sum[2] / area) as u8,
                255,
            ]);
        }
    }
    Some((w, h, out))
}

/// `mpv-frame` : l'image (RGBA en base64), ou `error` quand mpv n'a rien à montrer. Rien n'est gardé côté coque.
pub fn frame_grabbed(id: u64, frame: Option<(usize, usize, Vec<u8>)>) -> Value {
    match frame {
        Some((width, height, rgba)) => signal(
            "mpv-frame",
            json!({
                "id": id,
                "width": width,
                "height": height,
                "data": base64::engine::general_purpose::STANDARD.encode(rgba),
            }),
        ),
        None => signal("mpv-frame", json!({ "id": id, "error": "unavailable" })),
    }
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
    fn picture_accepts_only_profiles() {
        for profile in ["anime", "film", ""] {
            assert_eq!(
                PlayerCall::parse(&format!(r#"["mpv-set-prop",["picture","{profile}"]]"#)),
                Ok(PlayerCall::Set(PICTURE, Setting::Text(profile.to_owned())))
            );
        }
        for refused in [
            r#"["mpv-set-prop",["picture","C:/shaders/x.glsl"]]"#,
            r#"["mpv-set-prop",["picture","modern"]]"#,
            r#"["mpv-set-prop",["picture",true]]"#,
            r#"["mpv-set-prop",["glsl-shaders","/tmp/x.glsl"]]"#,
            r#"["mpv-observe-prop","picture"]"#,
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
            json!(["player-capabilities", { "backends": ["mpv"], "frame": true, "picture": true }])
        );
        assert_eq!(
            active_backend(),
            json!(["player-backend", { "backend": "mpv" }])
        );
    }

    #[test]
    fn frame_calls_are_decoded_and_bounded() {
        assert_eq!(
            PlayerCall::parse(r#"["mpv-frame",{"id":7,"maxWidth":640}]"#),
            Ok(PlayerCall::Frame {
                id: 7,
                max_width: 640
            })
        );
        assert_eq!(
            PlayerCall::parse(r#"["mpv-frame",{"id":1,"maxWidth":99999}]"#),
            Ok(PlayerCall::Frame {
                id: 1,
                max_width: FRAME_MAX_WIDTH
            })
        );
        assert!(PlayerCall::parse(r#"["mpv-frame",{}]"#).is_err());
    }

    #[test]
    fn frames_are_reduced_and_converted_to_rgba() {
        // 4×2 en bgr0, lignes de 20 octets (4 octets de bourrage) : réduit de moitié, chaque bloc 2×2 moyenné.
        let mut data = Vec::new();
        for y in 0..2u8 {
            for x in 0..4u8 {
                data.extend_from_slice(&[10 * x, 100, 200 + y, 0]);
            }
            data.extend_from_slice(&[0; 4]);
        }
        let raw = RawFrame {
            width: 4,
            height: 2,
            stride: 20,
            format: "bgr0",
            data: &data,
        };
        let (w, h, rgba) = frame_to_rgba(&raw, 2).unwrap();
        assert_eq!((w, h), (2, 1));
        assert_eq!(rgba, vec![200, 100, 5, 255, 200, 100, 25, 255]);
        // Pleine taille : pas de réduction, ordre RGBA.
        let (w, _, rgba) = frame_to_rgba(&raw, 1920).unwrap();
        assert_eq!(w, 4);
        assert_eq!(&rgba[..4], &[200, 100, 0, 255]);
        // Format inconnu ou données trop courtes : rien.
        assert!(frame_to_rgba(
            &RawFrame {
                format: "yuv420p",
                ..raw
            },
            2
        )
        .is_none());
        let short = RawFrame {
            width: 4,
            height: 2,
            stride: 20,
            format: "bgr0",
            data: &data[..30],
        };
        assert!(frame_to_rgba(&short, 2).is_none());
    }

    #[test]
    fn frames_are_signalled() {
        let ok = frame_grabbed(3, Some((1, 1, vec![1, 2, 3, 255])));
        assert_eq!(ok[0], "mpv-frame");
        assert_eq!(ok[1]["data"], "AQID/w==");
        assert_eq!(frame_grabbed(4, None)[1]["error"], "unavailable");
    }
}
