//! Serveurs de médias de l'utilisateur (LAST-1667) :
//!  - `native-media-http` : requêtes vers Plex, Jellyfin ou Emby, sur le réseau local (http) ou à distance. Contrairement aux
//!    ponts des débrideurs et des addons, les adresses privées sont permises : c'est le serveur que l'utilisateur a ajouté
//!    lui-même. Méthodes, en-têtes et tailles restent limités ; rien n'est journalisé (ni adresse, ni jeton) ;
//!  - dossiers de vidéos (disque, partage réseau monté, chemin `\\NAS\partage`) : choisis avec le sélecteur natif, enregistrés
//!    dans `media_folders.json`, listés à la demande, et servis à mpv par un serveur local (127.0.0.1, jeton aléatoire tiré à
//!    chaque lancement, lecture par plages). La page ne donne jamais de chemin : seulement l'identifiant d'un dossier choisi.

use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{self, BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Component, Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::Duration;

use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::laststream_app::native_http::{NativeHttpRequest, RESPONSE_HEADERS};

// ---------- Pont HTTP ----------

const ALLOWED_REQUEST_HEADERS: &[&str] = &[
    "accept",
    "content-type",
    "authorization",
    "x-emby-authorization",
    "x-emby-token",
    "x-mediabrowser-token",
    "depth",
];
const MAX_RESPONSE_BYTES: usize = 48 * 1024 * 1024;
const MAX_REQUEST_BYTES: usize = 64 * 1024;
const DEFAULT_TIMEOUT_MS: u64 = 20_000;
const MAX_TIMEOUT_MS: u64 = 120_000;

/// En-tête de requête transmis : liste fixe, plus les `X-Plex-*` (produit, identifiant d'appareil, jeton).
pub fn header_allowed(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    ALLOWED_REQUEST_HEADERS.contains(&lower.as_str())
        || (lower.starts_with("x-plex-")
            && lower.len() <= 40
            && lower.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
}

/// http(s) seulement, sans identifiants dans l'adresse.
pub fn url_allowed(raw: &str) -> Option<url::Url> {
    let url = url::Url::parse(raw).ok()?;
    let ok = matches!(url.scheme(), "http" | "https")
        && url.host_str().is_some_and(|h| !h.is_empty())
        && url.username().is_empty()
        && url.password().is_none();
    ok.then_some(url)
}

fn error_reply(request_id: u64, code: &str) -> Value {
    json!({ "requestId": request_id, "error": code })
}

/// Exécute la requête (bloquant : à lancer dans un fil). Renvoie la charge du signal `native-http-response`.
pub fn run_http(req: &NativeHttpRequest) -> Value {
    let Some(url) = url_allowed(&req.url) else {
        return error_reply(req.request_id, "host_not_allowed");
    };
    let method = match req
        .method
        .as_deref()
        .unwrap_or("GET")
        .to_ascii_uppercase()
        .as_str()
    {
        "GET" => reqwest::Method::GET,
        "POST" => reqwest::Method::POST,
        "HEAD" => reqwest::Method::HEAD,
        // WebDAV (LAST-1677) : liste d'un dossier (Nextcloud, pCloud, NAS).
        "PROPFIND" => match reqwest::Method::from_bytes(b"PROPFIND") {
            Ok(m) => m,
            Err(_) => return error_reply(req.request_id, "method_not_allowed"),
        },
        _ => return error_reply(req.request_id, "method_not_allowed"),
    };
    let timeout = Duration::from_millis(
        req.timeout_ms
            .unwrap_or(DEFAULT_TIMEOUT_MS)
            .min(MAX_TIMEOUT_MS),
    );
    let policy = reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= 3 || url_allowed(attempt.url().as_str()).is_none() {
            attempt.stop()
        } else {
            attempt.follow()
        }
    });
    // Plex en local répond souvent sur `*.plex.direct` (certificat valide) ; Jellyfin sur le réseau local, en http.
    let client = match reqwest::blocking::Client::builder()
        .timeout(timeout)
        .redirect(policy)
        .build()
    {
        Ok(c) => c,
        Err(_) => return error_reply(req.request_id, "client"),
    };
    let mut builder = client.request(method, url);
    if let Some(headers) = &req.headers {
        for (name, value) in headers {
            if header_allowed(name) && value.len() <= 4096 {
                builder = builder.header(name.as_str(), value.as_str());
            }
        }
    }
    if let Some(b64) = &req.body_base64 {
        match base64::engine::general_purpose::STANDARD.decode(b64) {
            Ok(bytes) if bytes.len() <= MAX_REQUEST_BYTES => builder = builder.body(bytes),
            _ => return error_reply(req.request_id, "bad_body"),
        }
    } else if let Some(text) = &req.body {
        if text.len() > MAX_REQUEST_BYTES {
            return error_reply(req.request_id, "bad_body");
        }
        builder = builder.body(text.clone());
    }
    let response = match builder.send() {
        Ok(r) => r,
        Err(e) if e.is_timeout() => return error_reply(req.request_id, "timeout"),
        Err(_) => return error_reply(req.request_id, "network"),
    };
    let status = response.status().as_u16();
    let mut headers = serde_json::Map::new();
    for name in RESPONSE_HEADERS {
        if let Some(value) = response.headers().get(*name).and_then(|v| v.to_str().ok()) {
            headers.insert((*name).to_owned(), Value::String(value.to_owned()));
        }
    }
    let mut bytes = Vec::new();
    if response
        .take(MAX_RESPONSE_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .is_err()
    {
        return error_reply(req.request_id, "network");
    }
    if bytes.len() > MAX_RESPONSE_BYTES {
        return error_reply(req.request_id, "too_large");
    }
    json!({
        "requestId": req.request_id,
        "status": status,
        "headers": headers,
        "bodyBase64": base64::engine::general_purpose::STANDARD.encode(&bytes),
    })
}

// ---------- Dossiers enregistrés ----------

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct Folder {
    pub id: String,
    pub path: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderRequest {
    pub request_id: u64,
    #[serde(default)]
    pub id: Option<String>,
    /// `media-dav-set` : adresse du dossier WebDAV, identifiant et mot de passe (gardés en mémoire seulement).
    #[serde(default)]
    pub base: Option<String>,
    #[serde(default)]
    pub user: Option<String>,
    #[serde(default)]
    pub pass: Option<String>,
    /// `media-dav-set` pour Kodi : chemin complet en un segment (voir `DavRemote::whole`).
    #[serde(default)]
    pub whole: Option<bool>,
    /// `media-ftp-set` : hôte, port et dossier de départ du partage FTP.
    #[serde(default)]
    pub host: Option<String>,
    #[serde(default)]
    pub port: Option<u16>,
    #[serde(default)]
    pub path: Option<String>,
}

fn folders_path() -> Option<PathBuf> {
    Some(
        dirs::config_dir()?
            .join("Laststream")
            .join("media_folders.json"),
    )
}

fn folders_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

pub fn parse_folders(text: &str) -> Vec<Folder> {
    serde_json::from_str::<Vec<Folder>>(text.trim_start_matches('\u{feff}')).unwrap_or_default()
}

pub fn load_folders() -> Vec<Folder> {
    folders_path()
        .and_then(|p| fs::read_to_string(p).ok())
        .map(|t| parse_folders(&t))
        .unwrap_or_default()
}

fn save_folders(list: &[Folder]) -> io::Result<()> {
    let file = folders_path()
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "no configuration directory"))?;
    if let Some(parent) = file.parent() {
        fs::create_dir_all(parent)?;
    }
    let temp = file.with_extension("json.tmp");
    fs::write(
        &temp,
        serde_json::to_string_pretty(list).unwrap_or_else(|_| "[]".into()),
    )?;
    fs::rename(temp, file)
}

fn folder_by_id(id: &str) -> Option<Folder> {
    load_folders().into_iter().find(|f| f.id == id)
}

/// Enregistre un dossier choisi par l'utilisateur ; le même chemin garde son identifiant.
pub fn add_folder(path: &str) -> io::Result<Folder> {
    let _guard = folders_lock().lock().unwrap_or_else(|e| e.into_inner());
    let mut list = load_folders();
    if let Some(found) = list.iter().find(|f| f.path == path) {
        return Ok(found.clone());
    }
    let folder = Folder {
        id: uuid::Uuid::new_v4().simple().to_string(),
        path: path.to_owned(),
    };
    list.push(folder.clone());
    save_folders(&list)?;
    Ok(folder)
}

pub fn remove_folder(id: &str) -> io::Result<()> {
    let _guard = folders_lock().lock().unwrap_or_else(|e| e.into_inner());
    let list: Vec<Folder> = load_folders().into_iter().filter(|f| f.id != id).collect();
    save_folders(&list)
}

pub fn reply(request_id: u64, mut payload: Value) -> Value {
    if let Some(obj) = payload.as_object_mut() {
        obj.insert("requestId".into(), json!(request_id));
    }
    payload
}

/// Nom affiché d'un dossier : son dernier élément (« Films »), le chemin entier à défaut.
pub fn folder_name(path: &str) -> String {
    Path::new(path)
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|n| !n.is_empty())
        .unwrap_or(path)
        .to_owned()
}

// ---------- Liste des vidéos ----------

const VIDEO_EXTS: &[&str] = &[
    "mkv", "mp4", "m4v", "avi", "mov", "wmv", "ts", "m2ts", "mts", "webm", "mpg", "mpeg", "flv",
    "ogv", "divx",
];
const MAX_DEPTH: usize = 12;
const MAX_VIDEOS: usize = 100_000;
const MAX_NFO_BYTES: u64 = 256 * 1024;
const MAX_NFO_TOTAL: usize = 24 * 1024 * 1024;
/// Dossiers de service des NAS et des systèmes : jamais parcourus.
const SKIPPED_DIRS: &[&str] = &[
    "@eadir",
    "#recycle",
    "#snapshot",
    "$recycle.bin",
    "system volume information",
    ".trash",
    "lost+found",
    "@recycle",
];

fn ext_of(path: &Path) -> String {
    path.extension()
        .and_then(|e| e.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
}

pub fn is_video(path: &Path) -> bool {
    VIDEO_EXTS.contains(&ext_of(path).as_str())
}

/// Échantillons et bandes-annonces rangés à côté des films : ignorés.
fn is_sample(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.contains("sample") || lower.ends_with("-trailer") || lower.contains(".trailer.")
}

fn rel_string(root: &Path, path: &Path) -> Option<String> {
    let rel = path.strip_prefix(root).ok()?;
    let mut parts = Vec::new();
    for c in rel.components() {
        match c {
            Component::Normal(s) => parts.push(s.to_str()?.to_owned()),
            _ => return None,
        }
    }
    Some(parts.join("/"))
}

#[derive(Default)]
pub struct Scan {
    pub files: Vec<Value>,
    pub nfos: serde_json::Map<String, Value>,
    nfo_total: usize,
}

/// Parcourt le dossier : vidéos (chemin relatif `p`, taille `s`) et contenu des .nfo (Kodi, Jellyfin, tinyMediaManager).
pub fn scan_dir(root: &Path) -> io::Result<Scan> {
    if !root.is_dir() {
        return Err(io::Error::new(io::ErrorKind::NotFound, "folder not found"));
    }
    let mut scan = Scan::default();
    walk(root, root, 0, &mut scan);
    Ok(scan)
}

fn walk(root: &Path, dir: &Path, depth: usize, scan: &mut Scan) {
    if depth > MAX_DEPTH || scan.files.len() >= MAX_VIDEOS {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut entries: Vec<_> = entries.flatten().collect();
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        let path = entry.path();
        // Les liens symboliques ne sont pas suivis : un lien vers `/` ne fait pas lister tout le disque.
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if kind.is_dir() {
            if !SKIPPED_DIRS.contains(&name.to_ascii_lowercase().as_str()) {
                walk(root, &path, depth + 1, scan);
            }
        } else if kind.is_file() {
            let Some(rel) = rel_string(root, &path) else {
                continue;
            };
            if is_video(&path) && !is_sample(&name) {
                let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
                scan.files.push(json!({ "p": rel, "s": size }));
                if scan.files.len() >= MAX_VIDEOS {
                    return;
                }
            } else if ext_of(&path) == "nfo" && scan.nfo_total < MAX_NFO_TOTAL {
                let small = entry
                    .metadata()
                    .map(|m| m.len() <= MAX_NFO_BYTES)
                    .unwrap_or(false);
                if small {
                    if let Ok(bytes) = fs::read(&path) {
                        let text = String::from_utf8_lossy(&bytes).into_owned();
                        scan.nfo_total += text.len();
                        scan.nfos.insert(rel, Value::String(text));
                    }
                }
            }
        }
    }
}

pub fn scan_reply(request: &FolderRequest) -> Value {
    let Some(folder) = request.id.as_deref().and_then(folder_by_id) else {
        return reply(
            request.request_id,
            json!({ "ok": false, "code": "unknown_folder" }),
        );
    };
    match scan_dir(Path::new(&folder.path)) {
        Ok(scan) => {
            let base = file_server_base().unwrap_or_default();
            reply(
                request.request_id,
                json!({ "ok": true, "files": scan.files, "nfos": scan.nfos, "base": base }),
            )
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => reply(
            request.request_id,
            json!({ "ok": false, "code": "not_found" }),
        ),
        Err(_) => reply(request.request_id, json!({ "ok": false, "code": "io" })),
    }
}

// ---------- Partages WebDAV (LAST-1677) ----------
//
// Les fichiers d'un partage WebDAV (Nextcloud, pCloud, NAS) sont lus par le même serveur local : `/<jeton>/dav/<id>/<chemin>`
// est relayé vers le partage avec l'en-tête d'authentification. Le mot de passe reste dans la page (stockage de l'appareil)
// et dans la mémoire de l'app, jamais dans une adresse : mpv, le lecteur et les journaux ne voient que 127.0.0.1.

#[derive(Clone)]
pub struct DavRemote {
    pub base: url::Url,
    pub auth: String,
    /// Kodi : le chemin complet du fichier (`smb://…`, `D:\\Films\\…`) tient en un seul segment encodé après `/vfs/`.
    pub whole: bool,
}

fn dav_remotes() -> &'static Mutex<HashMap<String, DavRemote>> {
    static REMOTES: OnceLock<Mutex<HashMap<String, DavRemote>>> = OnceLock::new();
    REMOTES.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Enregistre (ou remplace) un partage. L'adresse se termine toujours par `/` : les chemins relatifs s'y ajoutent.
pub fn set_dav(id: &str, base: &str, user: &str, pass: &str, whole: bool) -> bool {
    if id.is_empty()
        || id.len() > 64
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return false;
    }
    let Some(mut url) = url_allowed(base) else {
        return false;
    };
    if !url.path().ends_with('/') {
        let path = format!("{}/", url.path());
        url.set_path(&path);
    }
    url.set_query(None);
    url.set_fragment(None);
    let auth = if user.is_empty() && pass.is_empty() {
        String::new()
    } else {
        format!(
            "Basic {}",
            base64::engine::general_purpose::STANDARD.encode(format!("{user}:{pass}"))
        )
    };
    dav_remotes()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(
            id.to_owned(),
            DavRemote {
                base: url,
                auth,
                whole,
            },
        );
    true
}

/// `/<jeton>/dav/<id>/<chemin encodé>` → adresse du fichier sur le partage. Refuse le jeton faux, `..`, un partage inconnu
/// et ce qui n'est pas une vidéo ; l'adresse obtenue reste toujours sous le dossier du partage.
pub fn resolve_dav(
    target: &str,
    token: &str,
    remotes: &HashMap<String, DavRemote>,
) -> Option<(url::Url, String)> {
    let path = target.split(['?', '#']).next()?;
    let mut segments = path.trim_start_matches('/').split('/');
    if segments.next()? != token || segments.next()? != "dav" {
        return None;
    }
    let id = urlencoding::decode(segments.next()?).ok()?.into_owned();
    let remote = remotes.get(&id)?;
    if remote.whole {
        // Un seul segment : le chemin du fichier tel que Kodi le connaît, encodé en entier.
        let raw = segments.next()?;
        if segments.next().is_some() {
            return None;
        }
        let full = urlencoding::decode(raw).ok()?.into_owned();
        let name = full.rsplit(['/', '\\']).next()?;
        if full.contains('\0')
            || full.starts_with("stack://")
            || full.starts_with("plugin://")
            || !is_video(Path::new(name))
        {
            return None;
        }
        let url = remote.base.join(&urlencoding::encode(&full)).ok()?;
        return (url.as_str().starts_with(remote.base.as_str())
            && url_allowed(url.as_str()).is_some())
        .then(|| (url, remote.auth.clone()));
    }
    let mut rel = Vec::new();
    for raw in segments {
        let part = urlencoding::decode(raw).ok()?.into_owned();
        if part.is_empty() || part == "." || part == ".." || part.contains(['/', '\\', '\0']) {
            return None;
        }
        rel.push(urlencoding::encode(&part).into_owned());
    }
    let last = rel.last()?;
    if !is_video(Path::new(&*urlencoding::decode(last).ok()?)) {
        return None;
    }
    let url = remote.base.join(&rel.join("/")).ok()?;
    (url.as_str().starts_with(remote.base.as_str()) && url_allowed(url.as_str()).is_some())
        .then(|| (url, remote.auth.clone()))
}

/// Relaie une lecture (GET ou HEAD, avec sa plage) vers le partage WebDAV.
fn proxy_dav(
    writer: &mut TcpStream,
    method: &str,
    url: url::Url,
    auth: &str,
    headers: &HashMap<String, String>,
    keep_alive: bool,
) -> io::Result<()> {
    let client = reqwest::blocking::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .timeout(None::<Duration>)
        .redirect(reqwest::redirect::Policy::limited(3))
        .build()
        .map_err(io::Error::other)?;
    let mut req = client.request(
        if method == "HEAD" {
            reqwest::Method::HEAD
        } else {
            reqwest::Method::GET
        },
        url,
    );
    if !auth.is_empty() {
        req = req.header("Authorization", auth);
    }
    if let Some(range) = headers.get("range") {
        req = req.header("Range", range.as_str());
    }
    let Ok(mut res) = req.send() else {
        write!(
            writer,
            "HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        )?;
        return Ok(());
    };
    let status = res.status();
    let mut head = format!(
        "HTTP/1.1 {} {}\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\n",
        status.as_u16(),
        status.canonical_reason().unwrap_or("")
    );
    for name in ["content-type", "content-length", "content-range"] {
        if let Some(v) = res.headers().get(name).and_then(|v| v.to_str().ok()) {
            head.push_str(&format!("{name}: {v}\r\n"));
        }
    }
    head.push_str(if keep_alive {
        "Connection: keep-alive\r\n\r\n"
    } else {
        "Connection: close\r\n\r\n"
    });
    writer.write_all(head.as_bytes())?;
    if method == "GET" {
        io::copy(&mut res, writer)?;
    }
    writer.flush()
}

// ---------- Serveur local des fichiers ----------

struct FileServer {
    base: String,
}

fn file_server() -> &'static Mutex<Option<FileServer>> {
    static SERVER: OnceLock<Mutex<Option<FileServer>>> = OnceLock::new();
    SERVER.get_or_init(|| Mutex::new(None))
}

/// Adresse du serveur local (`http://127.0.0.1:<port>/<jeton>`), démarré au premier appel.
pub fn file_server_base() -> Option<String> {
    let mut guard = file_server().lock().unwrap_or_else(|e| e.into_inner());
    if let Some(server) = guard.as_ref() {
        return Some(server.base.clone());
    }
    let listener = TcpListener::bind("127.0.0.1:0").ok()?;
    let port = listener.local_addr().ok()?.port();
    let token = uuid::Uuid::new_v4().simple().to_string();
    let base = format!("http://127.0.0.1:{port}/{token}");
    let accept_token = token.clone();
    thread::Builder::new()
        .name("media-files".into())
        .spawn(move || {
            for stream in listener.incoming().flatten() {
                let token = accept_token.clone();
                thread::spawn(move || {
                    let _ = serve(stream, &token);
                });
            }
        })
        .ok()?;
    *guard = Some(FileServer { base: base.clone() });
    Some(base)
}

pub fn content_type(path: &Path) -> &'static str {
    match ext_of(path).as_str() {
        "mp4" | "m4v" | "mov" => "video/mp4",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "avi" | "divx" => "video/x-msvideo",
        "ts" | "m2ts" | "mts" => "video/mp2t",
        "mpg" | "mpeg" => "video/mpeg",
        "wmv" => "video/x-ms-wmv",
        "flv" => "video/x-flv",
        "ogv" => "video/ogg",
        _ => "application/octet-stream",
    }
}

/// Chemin de la requête → fichier du dossier. Refuse le jeton faux, `..`, les chemins absolus et ce qui n'est pas une vidéo.
pub fn resolve_request(target: &str, token: &str, folders: &[Folder]) -> Option<PathBuf> {
    let path = target.split(['?', '#']).next()?;
    let mut segments = path.trim_start_matches('/').split('/');
    if segments.next()? != token {
        return None;
    }
    let folder_id = urlencoding::decode(segments.next()?).ok()?.into_owned();
    let folder = folders.iter().find(|f| f.id == folder_id)?;
    let mut rel = PathBuf::new();
    for raw in segments {
        let part = urlencoding::decode(raw).ok()?.into_owned();
        if part.is_empty()
            || part == "."
            || part == ".."
            || part.contains(['/', '\\', '\0'])
            || (cfg!(windows) && part.contains(':'))
        {
            return None;
        }
        rel.push(part);
    }
    if rel.as_os_str().is_empty() || !is_video(&rel) {
        return None;
    }
    let root = Path::new(&folder.path);
    let full = root.join(&rel);
    // Un lien symbolique ne fait pas sortir du dossier choisi.
    let canon_root = fs::canonicalize(root).ok()?;
    let canon = fs::canonicalize(&full).ok()?;
    canon.starts_with(&canon_root).then_some(canon)
}

/// `bytes=a-b`, `bytes=a-`, `bytes=-n` → (début, fin incluse) ; None si invalide ou hors du fichier.
pub fn parse_range(value: &str, len: u64) -> Option<(u64, u64)> {
    let spec = value.trim().strip_prefix("bytes=")?;
    let first = spec.split(',').next()?.trim();
    let (a, b) = first.split_once('-')?;
    if len == 0 {
        return None;
    }
    let (start, end) = if a.is_empty() {
        let n: u64 = b.parse().ok()?;
        if n == 0 {
            return None;
        }
        (len.saturating_sub(n), len - 1)
    } else {
        let start: u64 = a.parse().ok()?;
        let end = if b.is_empty() {
            len - 1
        } else {
            b.parse::<u64>().ok()?.min(len - 1)
        };
        (start, end)
    };
    (start <= end && start < len).then_some((start, end))
}

fn serve(stream: TcpStream, token: &str) -> io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(30))).ok();
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut writer = stream;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line)? == 0 {
            return Ok(());
        }
        let mut parts = line.split_whitespace();
        let method = parts.next().unwrap_or_default().to_owned();
        let target = parts.next().unwrap_or_default().to_owned();
        let mut headers = HashMap::new();
        loop {
            let mut h = String::new();
            if reader.read_line(&mut h)? == 0 || h.trim().is_empty() {
                break;
            }
            if let Some((k, v)) = h.split_once(':') {
                headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_owned());
            }
            if headers.len() > 64 {
                break;
            }
        }
        let keep_alive = !headers
            .get("connection")
            .is_some_and(|c| c.eq_ignore_ascii_case("close"));
        if method != "GET" && method != "HEAD" {
            write!(
                writer,
                "HTTP/1.1 405 Method Not Allowed\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            )?;
            return Ok(());
        }
        let dav = {
            let remotes = dav_remotes().lock().unwrap_or_else(|e| e.into_inner());
            resolve_dav(&target, token, &remotes)
        };
        if let Some((remote, path)) = super::media_ftp::resolve_ftp(&target, token) {
            super::media_ftp::proxy_ftp(&mut writer, &method, &remote, &path, &headers)?;
            return Ok(());
        }
        if let Some((url, auth)) = dav {
            // La taille de la réponse relayée n'est pas toujours connue : connexion fermée après chaque lecture.
            proxy_dav(&mut writer, &method, url, &auth, &headers, false)?;
            return Ok(());
        }
        let Some(path) = resolve_request(&target, token, &load_folders()) else {
            write!(
                writer,
                "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            )?;
            return Ok(());
        };
        let mut file = File::open(&path)?;
        let len = file.metadata()?.len();
        let range = headers.get("range").map(|r| parse_range(r, len));
        let (status, start, end) = match range {
            Some(None) => {
                write!(writer, "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{len}\r\nContent-Length: 0\r\n\r\n")?;
                if keep_alive {
                    continue;
                }
                return Ok(());
            }
            Some(Some((s, e))) => ("206 Partial Content", s, e),
            None => ("200 OK", 0, len.saturating_sub(1)),
        };
        let count = if len == 0 { 0 } else { end - start + 1 };
        let mut head = format!(
            "HTTP/1.1 {status}\r\nContent-Type: {}\r\nAccept-Ranges: bytes\r\nContent-Length: {count}\r\nAccess-Control-Allow-Origin: *\r\n",
            content_type(&path)
        );
        if status.starts_with("206") {
            head.push_str(&format!("Content-Range: bytes {start}-{end}/{len}\r\n"));
        }
        head.push_str(if keep_alive {
            "Connection: keep-alive\r\n\r\n"
        } else {
            "Connection: close\r\n\r\n"
        });
        writer.write_all(head.as_bytes())?;
        if method == "GET" && count > 0 {
            file.seek(SeekFrom::Start(start))?;
            io::copy(&mut (&mut file).take(count), &mut writer)?;
        }
        writer.flush()?;
        if !keep_alive {
            return Ok(());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn headers_are_limited() {
        for ok in [
            "Accept",
            "X-Plex-Token",
            "x-plex-client-identifier",
            "Authorization",
            "X-Emby-Authorization",
        ] {
            assert!(header_allowed(ok), "{ok}");
        }
        for no in [
            "Cookie",
            "Host",
            "X-Plex-Token\r\nX",
            "Origin",
            "x-forwarded-for",
        ] {
            assert!(!header_allowed(no), "{no}");
        }
    }

    #[test]
    fn urls_allow_lan_but_not_credentials_or_other_schemes() {
        assert!(url_allowed("http://192.168.1.20:8096/System/Info/Public").is_some());
        assert!(url_allowed("https://1-2-3-4.abc.plex.direct:32400/identity").is_some());
        assert!(url_allowed("http://user:pw@192.168.1.20/").is_none());
        assert!(url_allowed("file:///etc/passwd").is_none());
        assert!(url_allowed("ftp://nas/").is_none());
    }

    #[test]
    fn dav_requests_stay_inside_the_share() {
        let mut remotes = HashMap::new();
        remotes.insert(
            "d1".to_owned(),
            DavRemote {
                base: url::Url::parse("https://cloud.example/remote.php/dav/files/alex/Films/")
                    .unwrap(),
                auth: "Basic x".into(),
                whole: false,
            },
        );
        let (url, auth) =
            resolve_dav("/tok/dav/d1/Dune%20(2021)/Dune%202021.mkv", "tok", &remotes).unwrap();
        assert_eq!(url.as_str(), "https://cloud.example/remote.php/dav/files/alex/Films/Dune%20%282021%29/Dune%202021.mkv");
        assert_eq!(auth, "Basic x");
        assert!(resolve_dav("/bad/dav/d1/Dune.mkv", "tok", &remotes).is_none());
        assert!(resolve_dav("/tok/dav/d2/Dune.mkv", "tok", &remotes).is_none());
        assert!(resolve_dav("/tok/dav/d1/../secret.mkv", "tok", &remotes).is_none());
        assert!(resolve_dav("/tok/dav/d1/%2e%2e/secret.mkv", "tok", &remotes).is_none());
        assert!(resolve_dav("/tok/dav/d1/notes.txt", "tok", &remotes).is_none());
        assert!(resolve_dav("/tok/dav/d1/a%2Fb.mkv", "tok", &remotes).is_none());
    }

    #[test]
    fn kodi_requests_carry_the_whole_path() {
        let mut remotes = HashMap::new();
        remotes.insert(
            "k1".to_owned(),
            DavRemote {
                base: url::Url::parse("http://192.168.1.30:8080/vfs/").unwrap(),
                auth: "Basic k".into(),
                whole: true,
            },
        );
        let (url, _) = resolve_dav(
            "/tok/dav/k1/smb%3A%2F%2Fnas%2FFilms%2FDune%20(2021).mkv",
            "tok",
            &remotes,
        )
        .unwrap();
        assert_eq!(
            url.as_str(),
            "http://192.168.1.30:8080/vfs/smb%3A%2F%2Fnas%2FFilms%2FDune%20%282021%29.mkv"
        );
        assert!(resolve_dav("/tok/dav/k1/D%3A%5CFilms%5CDune.mkv", "tok", &remotes).is_some());
        assert!(resolve_dav("/tok/dav/k1/smb%3A%2F%2Fnas%2Fnotes.txt", "tok", &remotes).is_none());
        assert!(resolve_dav("/tok/dav/k1/a/b.mkv", "tok", &remotes).is_none());
        assert!(resolve_dav("/tok/dav/k1/stack%3A%2F%2Fa.mkv", "tok", &remotes).is_none());
    }

    #[test]
    fn dav_registration_checks_the_address() {
        assert!(set_dav("d9", "https://dav.example/share", "u", "p", false));
        assert!(!set_dav(
            "d9",
            "https://u:p@dav.example/share",
            "u",
            "p",
            false
        ));
        assert!(!set_dav(
            "../x",
            "https://dav.example/share",
            "u",
            "p",
            false
        ));
        assert!(!set_dav("d9", "file:///etc", "", "", false));
        let remotes = dav_remotes().lock().unwrap();
        assert_eq!(
            remotes.get("d9").unwrap().base.as_str(),
            "https://dav.example/share/"
        );
    }

    #[test]
    fn ranges() {
        assert_eq!(parse_range("bytes=0-99", 1000), Some((0, 99)));
        assert_eq!(parse_range("bytes=900-", 1000), Some((900, 999)));
        assert_eq!(parse_range("bytes=-100", 1000), Some((900, 999)));
        assert_eq!(parse_range("bytes=0-5000", 1000), Some((0, 999)));
        assert_eq!(parse_range("bytes=1000-", 1000), None);
        assert_eq!(parse_range("bytes=5-1", 1000), None);
        assert_eq!(parse_range("items=0-1", 1000), None);
    }

    #[test]
    fn requests_stay_inside_the_chosen_folder() {
        let dir = std::env::temp_dir().join(format!("ls-media-{}", uuid::Uuid::new_v4().simple()));
        fs::create_dir_all(dir.join("Films")).unwrap();
        fs::write(dir.join("Films").join("Dune 2021.mkv"), b"x").unwrap();
        fs::write(dir.join("secret.txt"), b"x").unwrap();
        let folders = vec![Folder {
            id: "f1".into(),
            path: dir.to_string_lossy().into_owned(),
        }];
        let ok = resolve_request("/tok/f1/Films/Dune%202021.mkv", "tok", &folders);
        assert!(ok.is_some_and(|p| p.ends_with("Dune 2021.mkv")));
        assert!(resolve_request("/bad/f1/Films/Dune%202021.mkv", "tok", &folders).is_none());
        assert!(resolve_request("/tok/f2/Films/Dune%202021.mkv", "tok", &folders).is_none());
        assert!(resolve_request("/tok/f1/../secret.txt", "tok", &folders).is_none());
        assert!(resolve_request("/tok/f1/%2E%2E/secret.txt", "tok", &folders).is_none());
        assert!(resolve_request("/tok/f1/secret.txt", "tok", &folders).is_none());
        assert!(resolve_request("/tok/f1/Films%2F..%2F..%2Fx.mkv", "tok", &folders).is_none());
        let scan = scan_dir(&dir).unwrap();
        assert_eq!(scan.files.len(), 1);
        assert_eq!(scan.files[0]["p"], "Films/Dune 2021.mkv");
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn folders_file_is_tolerant() {
        assert!(parse_folders("not json").is_empty());
        assert_eq!(
            parse_folders("\u{feff}[{\"id\":\"a\",\"path\":\"D:\\\\Films\"}]"),
            vec![Folder {
                id: "a".into(),
                path: "D:\\Films".into()
            }]
        );
        assert_eq!(folder_name("/mnt/nas/Films"), "Films");
    }
}
