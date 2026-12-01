//! Partages FTP d'un NAS ou d'une box (LAST-1677), lus par l'app ordinateur :
//!  - `media-ftp-set` : enregistre le partage en mémoire (hôte, port, identifiant, mot de passe, dossier de départ) ;
//!  - `media-ftp-scan` : liste les vidéos et le contenu des .nfo, comme un dossier ;
//!  - lecture : le serveur local relaie `/<jeton>/ftp/<id>/<chemin>` vers le partage, plage comprise (REST).
//!
//! Le mot de passe reste dans la page et dans la mémoire de l'app, jamais dans une adresse ni un journal.

use std::collections::HashMap;
use std::io::{self, Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::path::Path;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use serde_json::{json, Value};
use suppaftp::list::File as FtpEntry;
use suppaftp::types::FileType;
use suppaftp::FtpStream;

use super::media_library::{content_type, is_video, parse_range};

const MAX_DEPTH: usize = 10;
const MAX_DIRS: usize = 3_000;
const MAX_VIDEOS: usize = 50_000;
const MAX_NFO: usize = 400;
const MAX_NFO_BYTES: usize = 256 * 1024;
const TIMEOUT: Duration = Duration::from_secs(20);

#[derive(Clone)]
pub struct FtpRemote {
    pub host: String,
    pub port: u16,
    pub user: String,
    pub pass: String,
    /// Dossier de départ, toujours `/…/` (commence et finit par `/`).
    pub root: String,
}

fn remotes() -> &'static Mutex<HashMap<String, FtpRemote>> {
    static REMOTES: OnceLock<Mutex<HashMap<String, FtpRemote>>> = OnceLock::new();
    REMOTES.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Dossier saisi → `/…/`. Refuse `..` et les caractères de contrôle.
pub fn normalize_root(path: &str) -> Option<String> {
    let parts: Vec<&str> = path
        .split('/')
        .filter(|p| !p.is_empty() && *p != ".")
        .collect();
    if parts
        .iter()
        .any(|p| *p == ".." || p.chars().any(char::is_control))
    {
        return None;
    }
    Some(if parts.is_empty() {
        "/".to_owned()
    } else {
        format!("/{}/", parts.join("/"))
    })
}

/// Enregistre (ou remplace) un partage. Hôte : nom ou adresse IP, sans schéma ni chemin.
pub fn set_ftp(id: &str, host: &str, port: u16, user: &str, pass: &str, path: &str) -> bool {
    let host = host.trim();
    let id_ok = !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    let host_ok = !host.is_empty()
        && host.len() <= 253
        && host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':' | '[' | ']'));
    let Some(root) = normalize_root(path) else {
        return false;
    };
    if !id_ok || !host_ok || port == 0 {
        return false;
    }
    remotes().lock().unwrap_or_else(|e| e.into_inner()).insert(
        id.to_owned(),
        FtpRemote {
            host: host.trim_matches(['[', ']']).to_owned(),
            port,
            user: user.to_owned(),
            pass: pass.to_owned(),
            root,
        },
    );
    true
}

fn remote(id: &str) -> Option<FtpRemote> {
    remotes()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(id)
        .cloned()
}

/// Connexion, identification (anonyme sans identifiant) et mode binaire.
fn connect(r: &FtpRemote) -> io::Result<FtpStream> {
    let addr = (r.host.as_str(), r.port)
        .to_socket_addrs()?
        .next()
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "host"))?;
    let mut ftp = FtpStream::connect_timeout(addr, TIMEOUT).map_err(io::Error::other)?;
    ftp.get_ref().set_read_timeout(Some(TIMEOUT)).ok();
    let user = if r.user.is_empty() {
        "anonymous"
    } else {
        r.user.as_str()
    };
    ftp.login(user, r.pass.as_str())
        .map_err(|_| io::Error::new(io::ErrorKind::PermissionDenied, "login"))?;
    ftp.transfer_type(FileType::Binary)
        .map_err(io::Error::other)?;
    Ok(ftp)
}

/// Ligne de `LIST` (formats Unix et DOS) → nom, dossier ?, taille.
pub fn parse_line(line: &str) -> Option<(String, bool, u64)> {
    let entry = FtpEntry::try_from(line).ok()?;
    let name = entry.name().to_owned();
    if name.is_empty() || name == "." || name == ".." || name.contains('/') {
        return None;
    }
    Some((name, entry.is_directory(), entry.size() as u64))
}

fn skipped(name: &str) -> bool {
    name.starts_with('.')
        || name.starts_with('@')
        || matches!(
            name.to_ascii_lowercase().as_str(),
            "#recycle" | "$recycle.bin" | "system volume information" | "sample" | "samples"
        )
}

/// Vidéos du partage (chemins relatifs `p`, taille `s`) et contenu des .nfo.
pub fn scan(r: &FtpRemote) -> io::Result<(Vec<Value>, serde_json::Map<String, Value>)> {
    let mut ftp = connect(r)?;
    let mut files = Vec::new();
    let mut nfo_paths = Vec::new();
    let mut queue = vec![(String::new(), 0usize)];
    let mut dirs = 0;
    while let Some((rel_dir, depth)) = queue.pop() {
        dirs += 1;
        if dirs > MAX_DIRS || files.len() >= MAX_VIDEOS {
            break;
        }
        let dir = format!("{}{}", r.root, rel_dir);
        let lines = match ftp.list(Some(&dir)) {
            Ok(lines) => lines,
            // Le dossier de départ doit se lire ; un sous-dossier illisible n'arrête pas la lecture.
            Err(_) if depth > 0 => continue,
            Err(_) => return Err(io::Error::new(io::ErrorKind::NotFound, "root")),
        };
        for line in lines {
            let Some((name, is_dir, size)) = parse_line(&line) else {
                continue;
            };
            if skipped(&name) {
                continue;
            }
            let rel = if rel_dir.is_empty() {
                name.clone()
            } else {
                format!("{rel_dir}{name}")
            };
            if is_dir {
                if depth < MAX_DEPTH {
                    queue.push((format!("{rel}/"), depth + 1));
                }
            } else if is_video(Path::new(&name)) {
                files.push(json!({ "p": rel, "s": size }));
            } else if name.to_ascii_lowercase().ends_with(".nfo")
                && size as usize <= MAX_NFO_BYTES
                && nfo_paths.len() < MAX_NFO
            {
                nfo_paths.push(rel);
            }
        }
    }
    let mut nfos = serde_json::Map::new();
    for rel in nfo_paths {
        if let Ok(buf) = ftp.retr_as_buffer(&format!("{}{}", r.root, rel)) {
            nfos.insert(
                rel,
                Value::String(String::from_utf8_lossy(&buf.into_inner()).into_owned()),
            );
        }
    }
    let _ = ftp.quit();
    Ok((files, nfos))
}

pub fn scan_reply(id: &str) -> Value {
    let Some(r) = remote(id) else {
        return json!({ "ok": false, "code": "unknown" });
    };
    match scan(&r) {
        Ok((files, nfos)) => json!({ "ok": true, "files": files, "nfos": nfos }),
        Err(e) if e.kind() == io::ErrorKind::PermissionDenied => {
            json!({ "ok": false, "code": "denied" })
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            json!({ "ok": false, "code": "not_found" })
        }
        Err(_) => json!({ "ok": false, "code": "network" }),
    }
}

/// `/<jeton>/ftp/<id>/<chemin encodé>` → partage et chemin complet sur le serveur. Refuse le jeton faux, `..`, un
/// partage inconnu et ce qui n'est pas une vidéo.
pub fn resolve_ftp(target: &str, token: &str) -> Option<(FtpRemote, String)> {
    let path = target.split(['?', '#']).next()?;
    let mut segments = path.trim_start_matches('/').split('/');
    if segments.next()? != token || segments.next()? != "ftp" {
        return None;
    }
    let id = urlencoding::decode(segments.next()?).ok()?.into_owned();
    let r = remote(&id)?;
    let mut rel = Vec::new();
    for raw in segments {
        let part = urlencoding::decode(raw).ok()?.into_owned();
        if part.is_empty()
            || part == "."
            || part == ".."
            || part.contains(['/', '\\'])
            || part.chars().any(char::is_control)
        {
            return None;
        }
        rel.push(part);
    }
    if !is_video(Path::new(rel.last()?)) {
        return None;
    }
    let full = format!("{}{}", r.root, rel.join("/"));
    Some((r, full))
}

/// Relaie une lecture (GET ou HEAD, avec sa plage) depuis le partage FTP. Connexion fermée après chaque lecture.
pub fn proxy_ftp(
    writer: &mut TcpStream,
    method: &str,
    r: &FtpRemote,
    path: &str,
    headers: &HashMap<String, String>,
) -> io::Result<()> {
    let mut ftp = match connect(r) {
        Ok(ftp) => ftp,
        Err(_) => {
            write!(
                writer,
                "HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            )?;
            return Ok(());
        }
    };
    let Ok(len) = ftp.size(path).map(|s| s as u64) else {
        write!(
            writer,
            "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        )?;
        return Ok(());
    };
    let (status, start, end) = match headers.get("range").map(|v| parse_range(v, len)) {
        Some(None) => {
            write!(writer, "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{len}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")?;
            return Ok(());
        }
        Some(Some((s, e))) => ("206 Partial Content", s, e),
        None => ("200 OK", 0, len.saturating_sub(1)),
    };
    let count = if len == 0 { 0 } else { end - start + 1 };
    let mut head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {}\r\nAccept-Ranges: bytes\r\nContent-Length: {count}\r\nAccess-Control-Allow-Origin: *\r\n",
        content_type(Path::new(path))
    );
    if status.starts_with("206") {
        head.push_str(&format!("Content-Range: bytes {start}-{end}/{len}\r\n"));
    }
    head.push_str("Connection: close\r\n\r\n");
    if method != "GET" || count == 0 {
        writer.write_all(head.as_bytes())?;
        return writer.flush();
    }
    if start > 0 && ftp.resume_transfer(start as usize).is_err() {
        write!(
            writer,
            "HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        )?;
        return Ok(());
    }
    let Ok(data) = ftp.retr_as_stream(path) else {
        write!(
            writer,
            "HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        )?;
        return Ok(());
    };
    writer.write_all(head.as_bytes())?;
    // Fin de plage avant la fin du fichier : la connexion de données est simplement fermée.
    io::copy(&mut data.take(count), writer)?;
    writer.flush()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ftp_lines_and_roots() {
        assert_eq!(
            parse_line("-rw-r--r--    1 nas  users  1048576 Jan 01 12:00 Dune (2021).mkv"),
            Some(("Dune (2021).mkv".to_owned(), false, 1_048_576))
        );
        assert_eq!(
            parse_line("drwxr-xr-x    2 nas  users     4096 Jan 01 12:00 Séries"),
            Some(("Séries".to_owned(), true, 4096))
        );
        assert_eq!(
            parse_line("01-01-24  12:00PM       <DIR>          Films"),
            Some(("Films".to_owned(), true, 0))
        );
        assert_eq!(parse_line("drwxr-xr-x 2 a b 0 Jan 01 12:00 .."), None);
        assert_eq!(normalize_root(""), Some("/".to_owned()));
        assert_eq!(
            normalize_root("video/Films/"),
            Some("/video/Films/".to_owned())
        );
        assert_eq!(normalize_root("/video/../etc"), None);
    }

    #[test]
    fn ftp_requests_stay_inside_the_share() {
        assert!(set_ftp("f1", "192.168.1.10", 21, "u", "p", "/video"));
        let (r, path) = resolve_ftp("/tok/ftp/f1/Films/Dune%20(2021).mkv", "tok").unwrap();
        assert_eq!(path, "/video/Films/Dune (2021).mkv");
        assert_eq!(r.port, 21);
        assert!(resolve_ftp("/bad/ftp/f1/Dune.mkv", "tok").is_none());
        assert!(resolve_ftp("/tok/ftp/f2/Dune.mkv", "tok").is_none());
        assert!(resolve_ftp("/tok/ftp/f1/../x.mkv", "tok").is_none());
        assert!(resolve_ftp("/tok/ftp/f1/a%2Fb.mkv", "tok").is_none());
        assert!(resolve_ftp("/tok/ftp/f1/notes.txt", "tok").is_none());
        assert!(!set_ftp("f1", "ftp://nas", 21, "", "", "/"));
        assert!(!set_ftp("../x", "nas", 21, "", "", "/"));
        assert!(!set_ftp("f3", "nas", 21, "", "", "/a/../b"));
    }
}
