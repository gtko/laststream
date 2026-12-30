use serde_json::Value;

pub trait Player: Send + Sync {
    fn send(&self, args_json: String);
    fn backends_json(&self) -> String;
    fn send_capabilities(&self);
    fn set_backend(&self, params: Option<&Value>);
    fn shutdown(&self) {}
}

pub mod mpv;
pub mod video;

use std::sync::Arc;

use tauri::{AppHandle, Manager, Runtime};

use crate::web::MAIN;

pub fn start<R: Runtime>(app: &AppHandle<R>, tx: flume::Sender<String>) -> Arc<dyn Player> {
    let Some(window) = app.get_webview_window(MAIN) else {
        return Arc::new(Unavailable { tx });
    };
    let surface = video::create(&window);
    app.manage(SurfaceHandle(Arc::clone(&surface)));
    let lost_app = app.clone();
    let on_lost: Arc<dyn Fn() + Send + Sync> = Arc::new(move || {
        crate::dialogs::error(
            &lost_app,
            "Laststream",
            "Le lecteur a rencontré trop d'erreurs. Redémarrez l'app.",
        );
    });
    match mpv::MpvPlayer::start(tx.clone(), surface, on_lost) {
        Ok(player) => player,
        Err(error) => {
            crate::laststream_app::robust::report_error("lecteur", &error);
            Arc::new(Unavailable { tx })
        }
    }
}

pub struct SurfaceHandle(pub Arc<dyn video::VideoSurface>);

use serde_json::json;

use crate::laststream_app::ipc::RPCResponse;

struct Unavailable {
    tx: flume::Sender<String>,
}

impl Player for Unavailable {
    fn send(&self, _args_json: String) {}
    fn backends_json(&self) -> String {
        "[]".into()
    }
    fn send_capabilities(&self) {
        self.tx
            .send(RPCResponse::response_message(Some(
                json!(["player-capabilities", {"backends": []}]),
            )))
            .ok();
    }
    fn set_backend(&self, _params: Option<&Value>) {
        self.tx
            .send(RPCResponse::response_message(Some(
                json!(["player-backend", {"backend": "mpv"}]),
            )))
            .ok();
    }
}
