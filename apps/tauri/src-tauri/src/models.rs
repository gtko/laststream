use tauri::http::{header, Request, Response, StatusCode};
use tauri::{AppHandle, Builder, Runtime};

pub const SCHEME: &str = "lsmodel";

const FILES: &[(&str, &str)] = &[(
    "/sensitive/tinyclip40-vision-int8.onnx.gz",
    "tinyclip40-vision-int8.onnx.gz",
)];

fn file_for(path: &str) -> Option<&'static str> {
    FILES.iter().find(|(p, _)| *p == path).map(|(_, f)| *f)
}

pub fn register<R: Runtime>(builder: Builder<R>) -> Builder<R> {
    builder.register_asynchronous_uri_scheme_protocol(SCHEME, |ctx, request, responder| {
        let app = ctx.app_handle().clone();
        std::thread::spawn(move || responder.respond(respond(&app, &request)));
    })
}

fn respond<R: Runtime>(app: &AppHandle<R>, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let base = Response::builder()
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::CACHE_CONTROL, "no-store");
    let head = request.method() == "HEAD";
    let body = if head || request.method() == "GET" {
        file_for(request.uri().path()).and_then(|name| read(app, name))
    } else {
        None
    };
    let response = match body {
        Some(bytes) => base
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, "application/gzip")
            .header(header::CONTENT_LENGTH, bytes.len())
            .body(if head { Vec::new() } else { bytes }),
        None => base.status(StatusCode::NOT_FOUND).body(Vec::new()),
    };
    response.unwrap_or_else(|_| Response::new(Vec::new()))
}

#[cfg(desktop)]
fn read<R: Runtime>(app: &AppHandle<R>, name: &str) -> Option<Vec<u8>> {
    use tauri::Manager;
    let dir = app.path().resource_dir().ok()?;
    std::fs::read(dir.join("models").join(name)).ok()
}

#[cfg(target_os = "android")]
fn read<R: Runtime>(_app: &AppHandle<R>, name: &str) -> Option<Vec<u8>> {
    use std::io::Read;
    let ctx = ndk_context::android_context();
    let vm = unsafe { jni::JavaVM::from_raw(ctx.vm().cast()) }.ok()?;
    let mut env = vm.attach_current_thread().ok()?;
    let activity = unsafe { jni::objects::JObject::from_raw(ctx.context().cast()) };
    let assets = env
        .call_method(
            &activity,
            "getAssets",
            "()Landroid/content/res/AssetManager;",
            &[],
        )
        .ok()?
        .l()
        .ok()?;
    let raw =
        unsafe { ndk_sys::AAssetManager_fromJava(env.get_raw().cast(), assets.as_raw().cast()) };
    let manager = unsafe { ndk::asset::AssetManager::from_ptr(std::ptr::NonNull::new(raw)?) };
    let path = std::ffi::CString::new(format!("models/{name}")).ok()?;
    let mut asset = manager.open(&path)?;
    let mut out = Vec::new();
    asset.read_to_end(&mut out).ok()?;
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_listed_files_are_served() {
        assert_eq!(
            file_for("/sensitive/tinyclip40-vision-int8.onnx.gz"),
            Some("tinyclip40-vision-int8.onnx.gz")
        );
        assert_eq!(file_for("/sensitive/../../etc/passwd"), None);
        assert_eq!(file_for("/sensitive/"), None);
        assert_eq!(file_for("tinyclip40-vision-int8.onnx.gz"), None);
    }
}
