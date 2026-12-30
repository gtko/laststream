use base64::Engine;
use serde_json::{json, Value};
use std::{
    fs::{self, OpenOptions},
    io::{self, Read, Seek, SeekFrom, Write},
    panic::{catch_unwind, AssertUnwindSafe},
    path::{Path, PathBuf},
    sync::OnceLock,
};
#[cfg(windows)]
use winapi::{shared::ntdef::ULARGE_INTEGER, um::fileapi::GetDiskFreeSpaceExW};

use crate::laststream_app::{
    ipc::RPCResponse,
    robust::{self, SERVICES},
    shell_config,
};

pub const MAX_WRITE_BYTES: usize = 16 * 1024 * 1024;
const MAX_WRITE_BASE64: usize = MAX_WRITE_BYTES.div_ceil(3) * 4;
const MAX_ID_LEN: usize = 128;
const ID_PREFIX: &str = "dl-";
const WRITE_TEST_NAME: &str = ".dl-write-test";
const PART_SUFFIX: &str = "part";
const FINAL_EXTENSIONS: [&str; 3] = ["mkv", "mp4", "bin"];
const FOLDER_NAME: &str = "Laststream";
const WORKER_METHODS: [&str; 10] = [
    "download-folder-get",
    "download-folder-reveal",
    "download-open",
    "download-write",
    "download-truncate",
    "download-size",
    "download-finalize",
    "download-path",
    "download-remove",
    "download-usage",
];
const ERROR_HANDLE_DISK_FULL: i32 = 39;
const ERROR_DISK_FULL: i32 = 112;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DlError {
    pub code: &'static str,
    pub message: &'static str,
}

const BAD_ID: DlError = DlError {
    code: "bad_id",
    message: "invalid download id",
};
const BAD_RANGE: DlError = DlError {
    code: "bad_range",
    message: "offset or length out of range",
};
const TOO_LARGE: DlError = DlError {
    code: "too_large",
    message: "data larger than 16 MiB",
};
const BAD_DATA: DlError = DlError {
    code: "bad_data",
    message: "data is not valid base64",
};
const NOT_FOUND: DlError = DlError {
    code: "not_found",
    message: "no such download",
};
const ALREADY_FINAL: DlError = DlError {
    code: "not_found",
    message: "download already finalized",
};
const STORE_FULL: DlError = DlError {
    code: "store_full",
    message: "not enough disk space",
};
const IO: DlError = DlError {
    code: "io",
    message: "file operation failed",
};
const NO_FOLDER: DlError = DlError {
    code: "no_folder",
    message: "downloads folder unavailable",
};

pub fn validate_id(id: &str) -> Result<&str, DlError> {
    let charset = id
        .bytes()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'_' | b'-'));
    let valid = (ID_PREFIX.len() + 1..=MAX_ID_LEN).contains(&id.len())
        && id.starts_with(ID_PREFIX)
        && charset
        && id != "."
        && id != ".."
        && !is_device_name(id);
    if valid {
        Ok(id)
    } else {
        Err(BAD_ID)
    }
}

fn is_device_name(id: &str) -> bool {
    let stem = id.split('.').next().unwrap_or_default();
    let fixed = ["CON", "PRN", "AUX", "NUL"]
        .iter()
        .any(|name| stem.eq_ignore_ascii_case(name));
    let bytes = stem.as_bytes();
    let numbered = bytes.len() == 4
        && (bytes[..3].eq_ignore_ascii_case(b"COM") || bytes[..3].eq_ignore_ascii_case(b"LPT"))
        && bytes[3].is_ascii_digit();
    fixed || numbered
}

fn part_path(dir: &Path, id: &str) -> PathBuf {
    dir.join(format!("{id}.{PART_SUFFIX}"))
}

fn final_path(dir: &Path, id: &str, ext: &str) -> PathBuf {
    dir.join(format!("{id}.{ext}"))
}

fn find_final(dir: &Path, id: &str) -> Option<PathBuf> {
    FINAL_EXTENSIONS
        .iter()
        .map(|ext| final_path(dir, id, ext))
        .find(|path| path.is_file())
}

pub fn detect_extension(head: &[u8]) -> &'static str {
    if head.starts_with(&[0x1A, 0x45, 0xDF, 0xA3]) {
        "mkv"
    } else if head.len() >= 8 && &head[4..8] == b"ftyp" {
        "mp4"
    } else {
        "bin"
    }
}

pub fn default_download_dir(videos: Option<PathBuf>, home: Option<PathBuf>) -> Option<PathBuf> {
    videos
        .or_else(|| home.map(|home| home.join("Videos")))
        .map(|dir| dir.join(FOLDER_NAME))
}

pub fn resolve_folder(
    configured: Option<&str>,
    default: Option<PathBuf>,
) -> Result<(PathBuf, bool), DlError> {
    let (dir, is_default) = match configured.map(Path::new).filter(|path| path.is_absolute()) {
        Some(path) => (path.to_path_buf(), false),
        None => (default.ok_or(NO_FOLDER)?, true),
    };
    fs::create_dir_all(&dir).map_err(|_| NO_FOLDER)?;
    Ok((dir, is_default))
}

fn current_folder() -> Result<(PathBuf, bool), DlError> {
    resolve_folder(
        shell_config::downloads_dir().as_deref(),
        default_download_dir(dirs::video_dir(), dirs::home_dir()),
    )
}

fn path_text(path: &Path) -> Result<String, DlError> {
    path.to_str().map(str::to_owned).ok_or(IO)
}

fn map_io(error: io::Error) -> DlError {
    match error.raw_os_error() {
        Some(ERROR_DISK_FULL) | Some(ERROR_HANDLE_DISK_FULL) => STORE_FULL,
        _ if error.kind() == io::ErrorKind::NotFound => NOT_FOUND,
        _ => IO,
    }
}

fn remove_if_exists(path: &Path) -> Result<(), DlError> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(map_io(error)),
    }
}

fn current_size(dir: &Path, id: &str) -> Result<u64, DlError> {
    let part = part_path(dir, id);
    let path = if part.is_file() {
        part
    } else {
        match find_final(dir, id) {
            Some(path) => path,
            None => return Ok(0),
        }
    };
    Ok(fs::metadata(&path).map_err(map_io)?.len())
}

pub fn open(dir: &Path, id: &str) -> Result<Value, DlError> {
    validate_id(id)?;
    if let Some(path) = find_final(dir, id) {
        let size = fs::metadata(&path).map_err(map_io)?.len();
        return Ok(json!({ "ok": true, "size": size, "finalized": true }));
    }
    let file = OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(false)
        .open(part_path(dir, id))
        .map_err(map_io)?;
    let size = file.metadata().map_err(map_io)?.len();
    Ok(json!({ "ok": true, "size": size }))
}

pub fn write_chunk(dir: &Path, id: &str, offset: u64, data_base64: &str) -> Result<Value, DlError> {
    validate_id(id)?;
    if data_base64.len() > MAX_WRITE_BASE64 {
        return Err(TOO_LARGE);
    }
    let data = base64::engine::general_purpose::STANDARD
        .decode(data_base64)
        .map_err(|_| BAD_DATA)?;
    if data.len() > MAX_WRITE_BYTES {
        return Err(TOO_LARGE);
    }
    let part = part_path(dir, id);
    if !part.is_file() && find_final(dir, id).is_some() {
        return Err(ALREADY_FINAL);
    }
    if offset > current_size(dir, id)? {
        return Err(BAD_RANGE);
    }
    let mut file = OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(false)
        .open(&part)
        .map_err(map_io)?;
    file.seek(SeekFrom::Start(offset)).map_err(map_io)?;
    file.write_all(&data).map_err(map_io)?;
    let size = file.metadata().map_err(map_io)?.len();
    Ok(json!({ "ok": true, "size": size }))
}

pub fn truncate(dir: &Path, id: &str, len: u64) -> Result<Value, DlError> {
    validate_id(id)?;
    let part = part_path(dir, id);
    if !part.is_file() {
        if find_final(dir, id).is_some() {
            return Err(ALREADY_FINAL);
        }
        return if len == 0 {
            Ok(json!({ "ok": true, "size": 0 }))
        } else {
            Err(BAD_RANGE)
        };
    }
    let file = OpenOptions::new().write(true).open(&part).map_err(map_io)?;
    let size = file.metadata().map_err(map_io)?.len();
    if len > size {
        return Err(BAD_RANGE);
    }
    file.set_len(len).map_err(map_io)?;
    Ok(json!({ "ok": true, "size": len }))
}

pub fn size(dir: &Path, id: &str) -> Result<Value, DlError> {
    validate_id(id)?;
    Ok(json!({ "ok": true, "size": current_size(dir, id)? }))
}

pub fn finalize(dir: &Path, id: &str) -> Result<Value, DlError> {
    validate_id(id)?;
    let part = part_path(dir, id);
    if !part.is_file() {
        let path = find_final(dir, id).ok_or(NOT_FOUND)?;
        let size = fs::metadata(&path).map_err(map_io)?.len();
        return Ok(json!({ "ok": true, "path": path_text(&path)?, "size": size }));
    }
    let mut file = OpenOptions::new()
        .read(true)
        .write(true)
        .open(&part)
        .map_err(map_io)?;
    let size = file.metadata().map_err(map_io)?.len();
    let head_len = size.min(8) as usize;
    let mut head = [0u8; 8];
    file.read_exact(&mut head[..head_len]).map_err(map_io)?;
    file.sync_data().map_err(map_io)?;
    drop(file);
    let ext = detect_extension(&head[..head_len]);
    for other in FINAL_EXTENSIONS.iter().filter(|other| **other != ext) {
        remove_if_exists(&final_path(dir, id, other))?;
    }
    let target = final_path(dir, id, ext);
    fs::rename(&part, &target).map_err(map_io)?;
    Ok(json!({ "ok": true, "path": path_text(&target)?, "size": size }))
}

pub fn locate(dir: &Path, id: &str) -> Result<Value, DlError> {
    validate_id(id)?;
    let path = find_final(dir, id).ok_or(NOT_FOUND)?;
    Ok(json!({ "ok": true, "path": path_text(&path)? }))
}

pub fn remove(dir: &Path, id: &str) -> Result<Value, DlError> {
    validate_id(id)?;
    remove_if_exists(&part_path(dir, id))?;
    for ext in FINAL_EXTENSIONS {
        remove_if_exists(&final_path(dir, id, ext))?;
    }
    Ok(json!({ "ok": true }))
}

pub fn usage(dir: &Path) -> Result<Value, DlError> {
    let mut used = 0u64;
    for entry in fs::read_dir(dir).map_err(map_io)? {
        let entry = entry.map_err(map_io)?;
        let is_download = entry
            .file_name()
            .to_str()
            .is_some_and(|name| name.starts_with(ID_PREFIX));
        if let Ok(metadata) = entry.metadata() {
            if is_download && metadata.is_file() {
                used = used.saturating_add(metadata.len());
            }
        }
    }
    Ok(json!({ "ok": true, "used": used, "available": available_space(dir)? }))
}

#[cfg(windows)]
fn available_space(dir: &Path) -> Result<u64, DlError> {
    use std::os::windows::ffi::OsStrExt;
    let wide: Vec<u16> = dir
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let mut available: ULARGE_INTEGER = unsafe { std::mem::zeroed() };
    let ok = unsafe {
        GetDiskFreeSpaceExW(
            wide.as_ptr(),
            &mut available,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    };
    if ok == 0 {
        return Err(map_io(io::Error::last_os_error()));
    }
    Ok(unsafe { *available.QuadPart() })
}

#[cfg(unix)]
fn available_space(dir: &Path) -> Result<u64, DlError> {
    use std::os::unix::ffi::OsStrExt;
    let path = std::ffi::CString::new(dir.as_os_str().as_bytes())
        .map_err(|_| map_io(io::Error::from(io::ErrorKind::InvalidInput)))?;
    let mut stat: libc::statvfs = unsafe { std::mem::zeroed() };
    if unsafe { libc::statvfs(path.as_ptr(), &mut stat) } != 0 {
        return Err(map_io(io::Error::last_os_error()));
    }
    #[allow(clippy::unnecessary_cast)]
    Ok((stat.f_bavail as u64).saturating_mul(stat.f_frsize as u64))
}

fn envelope(outcome: Result<Value, DlError>) -> Value {
    match outcome {
        Ok(value) => value,
        Err(error) => json!({ "ok": false, "code": error.code, "message": error.message }),
    }
}

fn folder_get() -> Result<Value, DlError> {
    let (dir, is_default) = current_folder()?;
    Ok(json!({ "ok": true, "path": path_text(&dir)?, "isDefault": is_default }))
}

fn folder_reveal() -> Result<Value, DlError> {
    let (dir, _) = current_folder()?;
    fs::create_dir_all(&dir).map_err(map_io)?;
    open::that_detached(&dir).map_err(|_| IO)?;
    Ok(json!({ "ok": true, "path": path_text(&dir)? }))
}

fn check_writable(dir: &Path) -> Result<(), DlError> {
    let probe = dir.join(WRITE_TEST_NAME);
    match OpenOptions::new().write(true).create_new(true).open(&probe) {
        Ok(_) => fs::remove_file(&probe).map_err(|_| NO_FOLDER),
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => OpenOptions::new()
            .write(true)
            .open(&probe)
            .map(|_| ())
            .map_err(|_| NO_FOLDER),
        Err(_) => Err(NO_FOLDER),
    }
}

pub fn finish_pick(selected: Result<Option<String>, String>) -> Value {
    let outcome = match selected {
        Ok(Some(path)) => check_writable(Path::new(&path))
            .and_then(|()| shell_config::save_downloads_dir(&path).map_err(|_| IO))
            .map(|()| json!({ "ok": true, "path": path })),
        Ok(None) => Ok(json!({ "ok": true, "path": null })),
        Err(_) => Err(IO),
    };
    envelope(outcome)
}

pub fn is_worker_method(method: &str) -> bool {
    WORKER_METHODS.contains(&method)
}

struct Job {
    method: String,
    params: Value,
    reply: flume::Sender<String>,
}

static WORKER: OnceLock<flume::Sender<Job>> = OnceLock::new();

pub fn submit(method: &str, params: Value, reply: flume::Sender<String>) {
    let worker = WORKER.get_or_init(|| {
        let (tx, rx) = flume::unbounded::<Job>();
        SERVICES.spawn("downloads-worker", move || {
            run_worker(|| SERVICES.recv(&rx), execute);
        });
        tx
    });
    worker
        .send(Job {
            method: method.to_owned(),
            params,
            reply,
        })
        .ok();
}

fn run_worker(mut next: impl FnMut() -> Option<Job>, exec: impl Fn(&str, &Value) -> Value) {
    while let Some(job) = next() {
        let payload = catch_unwind(AssertUnwindSafe(|| exec(&job.method, &job.params)))
            .unwrap_or_else(|_| {
                robust::report_error("downloads: méthode arrêtée par une panique", &job.method);
                envelope(Err(IO))
            });
        job.reply
            .send(RPCResponse::download_reply(&job.method, payload))
            .ok();
    }
}

pub fn execute(method: &str, params: &Value) -> Value {
    let outcome = match method {
        "download-folder-get" => folder_get(),
        "download-folder-reveal" => folder_reveal(),
        _ => current_folder().and_then(|(dir, _)| run_in(&dir, method, params)),
    };
    envelope(outcome)
}

fn run_in(dir: &Path, method: &str, params: &Value) -> Result<Value, DlError> {
    let id = params.get("id").and_then(Value::as_str).unwrap_or("");
    match method {
        "download-open" => open(dir, id),
        "download-write" => {
            let offset = params
                .get("offset")
                .and_then(Value::as_u64)
                .ok_or(BAD_RANGE)?;
            let data = params.get("data").and_then(Value::as_str).ok_or(BAD_DATA)?;
            write_chunk(dir, id, offset, data)
        }
        "download-truncate" => {
            let len = params.get("len").and_then(Value::as_u64).ok_or(BAD_RANGE)?;
            truncate(dir, id, len)
        }
        "download-size" => size(dir, id),
        "download-finalize" => finalize(dir, id),
        "download-path" => locate(dir, id),
        "download-remove" => remove(dir, id),
        "download-usage" => usage(dir),
        _ => Err(IO),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(tag: &str) -> Self {
            static COUNTER: AtomicUsize = AtomicUsize::new(0);
            let nanos = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            let unique = COUNTER.fetch_add(1, Ordering::SeqCst);
            let dir = std::env::temp_dir().join(format!(
                "laststream-dl-{tag}-{}-{nanos}-{unique}",
                std::process::id()
            ));
            fs::create_dir_all(&dir).unwrap();
            TempDir(dir)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            fs::remove_dir_all(&self.0).ok();
        }
    }

    fn b64(bytes: &[u8]) -> String {
        base64::engine::general_purpose::STANDARD.encode(bytes)
    }

    const EBML: [u8; 8] = [0x1A, 0x45, 0xDF, 0xA3, 0x01, 0x00, 0x00, 0x00];
    const MP4: [u8; 12] = [
        0, 0, 0, 0x18, b'f', b't', b'y', b'p', b'i', b's', b'o', b'm',
    ];

    #[test]
    fn ids_are_strictly_validated() {
        let long = format!("dl-{}", "a".repeat(125));
        let too_long = format!("dl-{}", "a".repeat(126));
        for ok in [
            "dl-a",
            "dl-A-b_c.d",
            "dl-tt0111161",
            "dl-tt1_003a1_003a2",
            "dl-movie.2024.1080p.mkv",
            "dl-.hidden",
            "dl-COM10",
            "dl-con-x",
            "dl-CON",
            "dl-nul.part",
            long.as_str(),
        ] {
            assert_eq!(validate_id(ok), Ok(ok), "{ok}");
        }
        for ko in [
            "",
            "dl-",
            "dl",
            "DL-a",
            "tt1",
            "con",
            "film",
            "CON",
            "COM1",
            ".",
            "..",
            "../x",
            "dl-a/b",
            "dl-a\\b",
            "C:x",
            "dl-a b",
            "dl-é",
            "dl-a\0b",
            "dl-a%2F",
            too_long.as_str(),
        ] {
            assert_eq!(validate_id(ko), Err(BAD_ID), "{ko}");
        }
    }

    #[test]
    fn windows_device_names_are_refused_with_or_without_extension() {
        for name in [
            "CON",
            "nul.mkv",
            "COM0",
            "com0.part",
            "LPT0",
            "lpt9.bin",
            "COM9",
            "PRN.x",
            "AUX",
        ] {
            assert!(is_device_name(name), "{}", name);
        }
        for name in ["COM10", "dl-COM0", "CONX", "LPT", "dl-nul.part"] {
            assert!(!is_device_name(name), "{}", name);
        }
    }

    #[test]
    fn invalid_ids_never_reach_the_disk() {
        let tmp = TempDir::new("badid");
        for id in ["..", "tt1", "con", "dl-", "dl", "film"] {
            for method in [
                "download-open",
                "download-size",
                "download-finalize",
                "download-remove",
            ] {
                let reply = envelope(run_in(tmp.path(), method, &json!({ "id": id })));
                assert_eq!(reply["code"], "bad_id", "{method} {id}");
                assert_eq!(reply["ok"], false);
            }
        }
        let reply = envelope(run_in(tmp.path(), "download-open", &json!({})));
        assert_eq!(reply["code"], "bad_id");
        assert_eq!(fs::read_dir(tmp.path()).unwrap().count(), 0);
    }

    #[test]
    fn write_then_resume_keeps_the_size() {
        let tmp = TempDir::new("resume");
        let dir = tmp.path();
        assert_eq!(open(dir, "dl-film").unwrap()["size"], 0);
        assert_eq!(
            write_chunk(dir, "dl-film", 0, &b64(b"hello")).unwrap()["size"],
            5
        );
        assert_eq!(open(dir, "dl-film").unwrap()["size"], 5);
        assert_eq!(
            write_chunk(dir, "dl-film", 5, &b64(b" world")).unwrap()["size"],
            11
        );
        assert_eq!(fs::read(dir.join("dl-film.part")).unwrap(), b"hello world");
        assert_eq!(size(dir, "dl-film").unwrap()["size"], 11);
        assert_eq!(
            write_chunk(dir, "dl-film", 0, &b64(b"J")).unwrap()["size"],
            11
        );
        assert_eq!(fs::read(dir.join("dl-film.part")).unwrap(), b"Jello world");
    }

    #[test]
    fn offset_beyond_the_size_is_refused() {
        let tmp = TempDir::new("offset");
        let dir = tmp.path();
        write_chunk(dir, "dl-film", 0, &b64(b"hello world")).unwrap();
        assert_eq!(write_chunk(dir, "dl-film", 12, &b64(b"x")), Err(BAD_RANGE));
        assert_eq!(size(dir, "dl-film").unwrap()["size"], 11);
        assert_eq!(write_chunk(dir, "dl-neuf", 1, &b64(b"x")), Err(BAD_RANGE));
        assert!(!dir.join("dl-neuf.part").exists());
    }

    #[test]
    fn data_is_capped_at_sixteen_mebibytes_and_must_be_base64() {
        let tmp = TempDir::new("cap");
        let dir = tmp.path();
        let over = b64(&vec![0u8; MAX_WRITE_BYTES + 1]);
        assert_eq!(write_chunk(dir, "dl-film", 0, &over), Err(TOO_LARGE));
        assert_eq!(
            write_chunk(dir, "dl-film", 0, "pas du base64 !"),
            Err(BAD_DATA)
        );
        assert!(!dir.join("dl-film.part").exists());
        let max = b64(&vec![7u8; MAX_WRITE_BYTES]);
        assert_eq!(
            write_chunk(dir, "dl-film", 0, &max).unwrap()["size"],
            MAX_WRITE_BYTES as u64
        );
    }

    #[test]
    fn truncate_shrinks_and_refuses_to_grow() {
        let tmp = TempDir::new("truncate");
        let dir = tmp.path();
        write_chunk(dir, "dl-film", 0, &b64(b"hello world")).unwrap();
        assert_eq!(truncate(dir, "dl-film", 5).unwrap()["size"], 5);
        assert_eq!(fs::read(dir.join("dl-film.part")).unwrap(), b"hello");
        assert_eq!(truncate(dir, "dl-film", 10), Err(BAD_RANGE));
        assert_eq!(truncate(dir, "dl-film", 0).unwrap()["size"], 0);
        assert_eq!(size(dir, "dl-film").unwrap()["size"], 0);
    }

    #[test]
    fn finalize_names_the_file_by_its_signature() {
        let tmp = TempDir::new("finalize");
        let dir = tmp.path();
        write_chunk(dir, "dl-a", 0, &b64(&EBML)).unwrap();
        write_chunk(dir, "dl-b", 0, &b64(&MP4)).unwrap();
        write_chunk(dir, "dl-c", 0, &b64(b"garbage")).unwrap();

        let a = finalize(dir, "dl-a").unwrap();
        assert_eq!(a["ok"], true);
        assert_eq!(a["path"], dir.join("dl-a.mkv").to_str().unwrap());
        assert_eq!(a["size"], EBML.len() as u64);
        assert!(!dir.join("dl-a.part").exists());
        assert_eq!(
            finalize(dir, "dl-b").unwrap()["path"],
            dir.join("dl-b.mp4").to_str().unwrap()
        );
        assert_eq!(
            finalize(dir, "dl-c").unwrap()["path"],
            dir.join("dl-c.bin").to_str().unwrap()
        );

        assert_eq!(
            finalize(dir, "dl-a").unwrap()["path"],
            dir.join("dl-a.mkv").to_str().unwrap()
        );
        assert_eq!(write_chunk(dir, "dl-a", 0, &b64(b"x")), Err(ALREADY_FINAL));
        let reopened = open(dir, "dl-a").unwrap();
        assert_eq!(reopened["finalized"], true);
        assert_eq!(reopened["size"], EBML.len() as u64);
        assert_eq!(
            locate(dir, "dl-b").unwrap()["path"],
            dir.join("dl-b.mp4").to_str().unwrap()
        );
    }

    #[test]
    fn finalize_without_part_is_not_found() {
        let tmp = TempDir::new("nopart");
        assert_eq!(finalize(tmp.path(), "dl-absent"), Err(NOT_FOUND));
        assert_eq!(locate(tmp.path(), "dl-absent"), Err(NOT_FOUND));
    }

    #[test]
    fn stale_final_of_another_extension_is_replaced() {
        let tmp = TempDir::new("stale");
        let dir = tmp.path();
        fs::write(dir.join("dl-v.bin"), b"ancienne version").unwrap();
        fs::write(dir.join("dl-v.part"), EBML).unwrap();
        finalize(dir, "dl-v").unwrap();
        assert!(dir.join("dl-v.mkv").is_file());
        assert!(!dir.join("dl-v.bin").exists());
    }

    #[test]
    fn failed_rename_keeps_the_part_as_the_reference() {
        let tmp = TempDir::new("order");
        let dir = tmp.path();
        fs::write(dir.join("dl-v.part"), EBML).unwrap();
        fs::write(dir.join("dl-v.bin"), b"ancienne version").unwrap();
        fs::create_dir(dir.join("dl-v.mkv")).unwrap();
        assert_eq!(finalize(dir, "dl-v"), Err(IO));
        assert!(!dir.join("dl-v.bin").exists());
        assert!(dir.join("dl-v.part").is_file());
        assert_eq!(size(dir, "dl-v").unwrap()["size"], EBML.len() as u64);
    }

    #[test]
    fn chosen_folder_must_accept_a_write() {
        let tmp = TempDir::new("writable");
        let dir = tmp.path();
        assert_eq!(check_writable(dir), Ok(()));
        assert_eq!(fs::read_dir(dir).unwrap().count(), 0);
        fs::write(dir.join(WRITE_TEST_NAME), b"garde").unwrap();
        assert_eq!(check_writable(dir), Ok(()));
        assert_eq!(fs::read(dir.join(WRITE_TEST_NAME)).unwrap(), b"garde");
        let blocker = dir.join("fichier");
        fs::write(&blocker, b"x").unwrap();
        assert_eq!(check_writable(&blocker.join("x")), Err(NO_FOLDER));
        assert_eq!(check_writable(&dir.join("absent")), Err(NO_FOLDER));
    }

    #[test]
    fn remove_is_idempotent_and_clears_the_final_file() {
        let tmp = TempDir::new("remove");
        let dir = tmp.path();
        write_chunk(dir, "dl-r", 0, &b64(b"abc")).unwrap();
        assert_eq!(remove(dir, "dl-r").unwrap(), json!({ "ok": true }));
        assert_eq!(remove(dir, "dl-r").unwrap(), json!({ "ok": true }));
        assert_eq!(size(dir, "dl-r").unwrap()["size"], 0);
        assert_eq!(locate(dir, "dl-r"), Err(NOT_FOUND));

        write_chunk(dir, "dl-s", 0, &b64(&MP4)).unwrap();
        finalize(dir, "dl-s").unwrap();
        remove(dir, "dl-s").unwrap();
        assert!(!dir.join("dl-s.mp4").exists());
    }

    #[test]
    fn usage_counts_the_folder_and_reports_free_space() {
        let tmp = TempDir::new("usage");
        let dir = tmp.path();
        fs::write(dir.join("dl-a.part"), vec![0u8; 10]).unwrap();
        fs::write(dir.join("dl-b.bin"), vec![0u8; 5]).unwrap();
        fs::write(dir.join("rapport.txt"), vec![0u8; 100]).unwrap();
        let report = usage(dir).unwrap();
        assert_eq!(report["ok"], true);
        assert_eq!(report["used"], 15);
        assert!(report["available"].as_u64().unwrap() > 0);
    }

    #[test]
    fn disk_full_is_reported_as_store_full() {
        assert_eq!(map_io(io::Error::from_raw_os_error(112)), STORE_FULL);
        assert_eq!(map_io(io::Error::from_raw_os_error(39)), STORE_FULL);
        assert_eq!(map_io(io::Error::from(io::ErrorKind::NotFound)), NOT_FOUND);
        assert_eq!(map_io(io::Error::from(io::ErrorKind::PermissionDenied)), IO);
    }

    #[test]
    fn signature_detection_picks_the_extension() {
        assert_eq!(detect_extension(&EBML), "mkv");
        assert_eq!(detect_extension(&MP4), "mp4");
        assert_eq!(detect_extension(b"ftyp"), "bin");
        assert_eq!(detect_extension(b"garbage!"), "bin");
        assert_eq!(detect_extension(&[]), "bin");
    }

    #[test]
    fn default_folder_is_videos_laststream() {
        let videos = PathBuf::from(r"C:\Users\x\Videos");
        assert_eq!(
            default_download_dir(Some(videos.clone()), None),
            Some(videos.join("Laststream"))
        );
        let home = PathBuf::from(r"C:\Users\x");
        assert_eq!(
            default_download_dir(None, Some(home.clone())),
            Some(home.join("Videos").join("Laststream"))
        );
        assert_eq!(default_download_dir(None, None), None);
    }

    #[test]
    fn configured_folder_is_recreated_or_refused() {
        let tmp = TempDir::new("folder");
        let wanted = tmp.path().join("sub").join("dossier");
        let (dir, is_default) = resolve_folder(wanted.to_str(), None).unwrap();
        assert!(dir.is_dir());
        assert!(!is_default);
        assert_eq!(dir, wanted);
        let (dir, is_default) =
            resolve_folder(Some("relatif"), Some(tmp.path().join("def"))).unwrap();
        assert!(is_default);
        assert!(dir.ends_with("def") && dir.is_dir());
        assert_eq!(resolve_folder(None, None).err(), Some(NO_FOLDER));
        let blocker = tmp.path().join("fichier");
        fs::write(&blocker, b"x").unwrap();
        let under_file = blocker.join("x");
        assert_eq!(
            resolve_folder(under_file.to_str(), None).err(),
            Some(NO_FOLDER)
        );
    }

    #[test]
    fn unknown_method_and_missing_params_are_refused() {
        let tmp = TempDir::new("params");
        let dir = tmp.path();
        assert_eq!(run_in(dir, "download-inconnu", &json!({})), Err(IO));
        assert_eq!(
            write_chunk(dir, "dl-film", 0, &b64(b"x")).unwrap()["ok"],
            true
        );
        assert_eq!(
            run_in(
                dir,
                "download-write",
                &json!({ "id": "dl-film", "data": "eA==" })
            ),
            Err(BAD_RANGE)
        );
        assert_eq!(
            run_in(
                dir,
                "download-write",
                &json!({ "id": "dl-film", "offset": 1 })
            ),
            Err(BAD_DATA)
        );
        assert_eq!(
            run_in(dir, "download-truncate", &json!({ "id": "dl-film" })),
            Err(BAD_RANGE)
        );
    }

    #[test]
    fn replies_carry_the_method_name_and_payload() {
        let wire: Value = serde_json::from_str(&RPCResponse::download_reply(
            "download-size",
            json!({ "ok": true, "size": 3 }),
        ))
        .unwrap();
        assert_eq!(wire["type"], 1);
        assert_eq!(wire["args"][0], "download-size");
        assert_eq!(wire["args"][1]["size"], 3);
        assert!(is_worker_method("download-finalize"));
        assert!(is_worker_method("download-folder-reveal"));
        assert!(!is_worker_method("download-folder-pick"));
    }

    #[test]
    fn a_panicking_method_is_answered_and_the_worker_keeps_going() {
        let (tx, rx) = flume::unbounded::<Job>();
        let (reply_tx, reply_rx) = flume::unbounded::<String>();
        for method in ["download-size", "download-usage"] {
            tx.send(Job {
                method: method.to_owned(),
                params: Value::Null,
                reply: reply_tx.clone(),
            })
            .unwrap();
        }
        drop(tx);
        run_worker(
            || rx.recv().ok(),
            |method, _| {
                if method == "download-size" {
                    panic!("boom");
                }
                json!({ "ok": true })
            },
        );
        let first = reply_rx.recv().unwrap();
        assert!(first.contains("\"code\":\"io\""), "{}", first);
        let second = reply_rx.recv().unwrap();
        assert!(second.contains("\"ok\":true"), "{}", second);
    }
}
