//! Moteur mpv de la coque Tauri (protocole : `laststream_app/laststream_player/protocol.rs`).
//!
//! - Les appels de la page sont traités dans l'ordre par un fil ; les événements de mpv sont lus par un autre fil.
//! - Les sous-titres passent par un client mpv à part, en commandes asynchrones, une à la fois : un fichier de
//!   sous-titres lent ne bloque pas la lecture, et tout changement de média annule ce qui reste à charger.
//! - Chaque chargement reçoit un numéro : `mpv-event-video-ready` part une fois `ready=false` au début du chargement,
//!   puis une fois `ready=true` à la première image de ce même chargement.
//! - Si mpv s'arrête sans qu'on le lui demande, il est relancé (3 fois en 60 s au plus) : réglages, propriétés suivies
//!   et média sont rejoués, à la dernière position connue. Au-delà, la lecture finit en erreur et la coque prévient.
//!
//! La surface vidéo dépend du système (voir `video.rs`).

use std::collections::VecDeque;
use std::ffi::{c_char, CString};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use flume::{Receiver, Sender};
use libmpv2::{
    events::{Event, PropertyData},
    mpv_end_file_reason, Format, Mpv,
};
use libmpv2_sys as sys;
use serde_json::Value;

use crate::laststream_app::ipc::RPCResponse;
use crate::laststream_app::laststream_player::picture;
use crate::laststream_app::laststream_player::protocol::{self, MediaCommand, PlayerCall, Setting};
use crate::laststream_app::robust::{
    join_with_timeout, lock, panic_message, report_error, RestartPolicy,
};

use super::video::VideoSurface;
use super::Player;

const MAX_RESTARTS: usize = 3;
const RESTART_WINDOW: Duration = Duration::from_secs(60);
const RESTART_BASE_DELAY: Duration = Duration::from_millis(250);
const GENERATION_STOP_TIMEOUT: Duration = Duration::from_secs(2);
const POSITION_OBSERVER_ID: u64 = u64::MAX;
const MIN_RESUME_SECONDS: f64 = 1.0;
const THREAD_POLL: Duration = Duration::from_millis(100);

const MIB: u64 = 1024 * 1024;
/// Tampon par défaut (mesures LAST-146).
const BUFFER_OPTIONS: [(&str, &str); 6] = [
    ("cache", "yes"),
    ("cache-secs", "3600"),
    ("demuxer-readahead-secs", "3600"),
    ("demuxer-max-bytes", "125829120"),
    ("demuxer-max-back-bytes", "31457280"),
    ("cache-pause-wait", "5"),
];
const _: () = assert!(120 * MIB == 125829120 && 30 * MIB == 31457280);

// ---------- Sous-titres ----------

/// Ce que le fil des appels demande au chargeur de sous-titres.
enum SubtitleOrder {
    /// `sub-add` ou `sub-remove`, arguments mpv complets.
    Run(Vec<String>),
    /// Le média va changer : vider la file, annuler la commande en cours, répondre quand mpv l'a lâchée.
    Hold(Sender<()>),
    /// Le nouveau média est demandé : les commandes suivantes peuvent partir.
    Release,
}

/// File des commandes de sous-titres d'un client mpv : une seule en vol, identifiée par son numéro de réponse.
struct SubtitleQueue {
    waiting: VecDeque<Vec<String>>,
    running: Option<(u64, String)>,
    last_id: u64,
    held: bool,
    on_released: Option<Sender<()>>,
}

impl SubtitleQueue {
    fn new() -> Self {
        SubtitleQueue {
            waiting: VecDeque::new(),
            running: None,
            last_id: 0,
            held: false,
            on_released: None,
        }
    }

    fn order(&mut self, client: &Mpv, order: SubtitleOrder) {
        match order {
            SubtitleOrder::Run(args) => self.waiting.push_back(args),
            SubtitleOrder::Release => self.held = false,
            SubtitleOrder::Hold(done) => {
                self.held = true;
                self.waiting.clear();
                match &self.running {
                    Some((id, _)) => {
                        // SAFETY: client valide, possédé par le fil du chargeur ; un numéro inconnu est ignoré par mpv.
                        unsafe { sys::mpv_abort_async_command(client.ctx.as_ptr(), *id) };
                        self.on_released = Some(done);
                    }
                    None => {
                        let _ = done.send(());
                    }
                }
            }
        }
    }

    /// Réponse de mpv à la commande `id`.
    fn finished(&mut self, id: u64, error: i32) {
        if self.running.as_ref().map(|(running, _)| *running) != Some(id) {
            return;
        }
        if let Some((_, name)) = self.running.take() {
            if error < 0 {
                eprintln!("mpv: échec de {name}: {}", sys::mpv_error_str(error));
            }
        }
        if let Some(done) = self.on_released.take() {
            let _ = done.send(());
        }
    }

    /// Lance la commande suivante si rien n'est en vol et qu'aucun changement de média n'est en cours.
    fn launch_next(&mut self, client: &Mpv) {
        while self.running.is_none() && !self.held {
            let Some(args) = self.waiting.pop_front() else {
                return;
            };
            let name = args.first().cloned().unwrap_or_default();
            let owned: Vec<CString> = match args.into_iter().map(CString::new).collect() {
                Ok(owned) => owned,
                Err(_) => {
                    eprintln!("mpv: argument invalide pour {name}");
                    continue;
                }
            };
            let mut argv: Vec<*const c_char> = owned.iter().map(|arg| arg.as_ptr()).collect();
            argv.push(std::ptr::null());
            self.last_id = if self.last_id == u64::MAX {
                1
            } else {
                self.last_id + 1
            };
            // SAFETY: client valide ; `argv` finit par un pointeur nul et ses chaînes vivent pendant l'appel (mpv les
            // copie avant de rendre la main).
            let status = unsafe {
                sys::mpv_command_async(client.ctx.as_ptr(), self.last_id, argv.as_mut_ptr())
            };
            if status < 0 {
                eprintln!("mpv: {name} non envoyé: {}", sys::mpv_error_str(status));
            } else {
                self.running = Some((self.last_id, name));
            }
        }
    }
}

/// Réveil du fil des sous-titres : un ordre, ou des événements en attente sur le client mpv.
enum SubtitleWake {
    Order(SubtitleOrder),
    Mpv,
    Closed,
}

fn run_subtitle_loader(client: &mut Mpv, orders: Receiver<SubtitleOrder>) {
    let (notify, notified) = flume::bounded::<()>(1);
    client.set_wakeup_callback(move || {
        let _ = notify.try_send(());
    });
    let mut queue = SubtitleQueue::new();
    loop {
        let wake = flume::Selector::new()
            .recv(&orders, |order| {
                order.map_or(SubtitleWake::Closed, SubtitleWake::Order)
            })
            .recv(&notified, |signal| {
                signal.map_or(SubtitleWake::Closed, |_| SubtitleWake::Mpv)
            })
            .wait();
        match wake {
            SubtitleWake::Closed => return,
            SubtitleWake::Order(order) => queue.order(client, order),
            SubtitleWake::Mpv => {
                // SAFETY: client valide ; chaque événement reste lisible jusqu'au `mpv_wait_event` suivant.
                while let Some(event) =
                    unsafe { sys::mpv_wait_event(client.ctx.as_ptr(), 0.0).as_ref() }
                {
                    match event.event_id {
                        sys::mpv_event_id_MPV_EVENT_NONE => break,
                        sys::mpv_event_id_MPV_EVENT_SHUTDOWN => return,
                        sys::mpv_event_id_MPV_EVENT_COMMAND_REPLY => {
                            queue.finished(event.reply_userdata, event.error)
                        }
                        _ => {}
                    }
                }
            }
        }
        queue.launch_next(client);
    }
}

// ---------- Numéros de chargement (`mpv-event-video-ready`) ----------

/// Où en est le dernier chargement demandé.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
enum LoadPhase {
    #[default]
    Opening,
    Loaded,
    Announced,
}

#[derive(Debug, Default)]
struct LoadTracker {
    issued: u64,
    /// Dernier chargement (ou arrêt) demandé par la page.
    latest: Option<u64>,
    /// Chargements de fichier pas encore commencés par mpv, dans l'ordre.
    queued: VecDeque<u64>,
    /// Chargement que mpv est en train d'ouvrir.
    opening: Option<u64>,
    phase: LoadPhase,
}

impl LoadTracker {
    /// Nouveau chargement (ou arrêt si `opens_file` est faux) : son numéro.
    fn issue(&mut self, opens_file: bool) -> u64 {
        self.issued += 1;
        self.latest = Some(self.issued);
        self.phase = LoadPhase::Opening;
        if opens_file {
            self.queued.push_back(self.issued);
        }
        self.issued
    }
    /// Relance de mpv : les chargements en cours sont perdus, la numérotation continue.
    fn forget(&mut self) {
        *self = LoadTracker {
            issued: self.issued,
            ..LoadTracker::default()
        };
    }
    /// `START_FILE` : mpv commence le plus ancien chargement en attente.
    fn on_start_file(&mut self) {
        self.opening = self.queued.pop_front();
        self.phase = LoadPhase::Opening;
    }
    /// `FILE_LOADED` : ne compte que pour le dernier chargement demandé.
    fn on_file_loaded(&mut self) {
        if self.opening.is_some() && self.opening == self.latest {
            self.phase = LoadPhase::Loaded;
        }
    }
    /// `PLAYBACK_RESTART` : le numéro à annoncer prêt, une seule fois par chargement.
    fn on_first_frame(&mut self) -> Option<u64> {
        if self.phase != LoadPhase::Loaded {
            return None;
        }
        self.phase = LoadPhase::Announced;
        self.latest
    }
}

// ---------- Reprise après un arrêt inattendu ----------

/// Ce qu'il faut rejouer sur un mpv neuf : derniers réglages, propriétés suivies, média et position.
#[derive(Debug, Default)]
struct ResumeState {
    settings: Vec<(&'static str, Setting)>,
    observed: Vec<(&'static str, protocol::PropKind)>,
    /// Adresse et position de départ demandées par la page.
    media: Option<(String, Option<f64>)>,
    position: Option<f64>,
}

impl ResumeState {
    fn remember(&mut self, call: &PlayerCall) {
        match call {
            PlayerCall::Set(name, value) => {
                self.settings.retain(|(known, _)| known != name);
                self.settings.push((name, value.clone()));
            }
            PlayerCall::Observe(name, kind) => {
                if !self.observed.iter().any(|(known, _)| known == name) {
                    self.observed.push((name, *kind));
                }
            }
            PlayerCall::Command(MediaCommand::Load { url, start }) => {
                self.media = Some((url.clone(), *start));
                self.position = None;
            }
            PlayerCall::Command(MediaCommand::Stop) => self.forget_media(),
            PlayerCall::Command(_) | PlayerCall::GpuProcessing(_) | PlayerCall::Frame { .. } => {}
        }
    }
    fn forget_media(&mut self) {
        self.media = None;
        self.position = None;
    }
    fn update_position(&mut self, seconds: f64) {
        if self.media.is_some() && seconds.is_finite() && seconds >= 0.0 {
            self.position = Some(seconds);
        }
    }
    fn replay(&self) -> Vec<PlayerCall> {
        let settings = self
            .settings
            .iter()
            .map(|(name, value)| PlayerCall::Set(name, value.clone()));
        let observed = self
            .observed
            .iter()
            .map(|(name, kind)| PlayerCall::Observe(name, *kind));
        let media = self.media.iter().map(|(url, requested)| {
            let start = match self.position {
                Some(s) if s >= MIN_RESUME_SECONDS => Some((s * 1000.0).round() / 1000.0),
                _ => *requested,
            };
            PlayerCall::Command(MediaCommand::Load {
                url: url.clone(),
                start,
            })
        });
        settings.chain(observed).chain(media).collect()
    }
}

// ---------- Contexte partagé par les instances successives de mpv ----------

#[derive(Clone)]
struct Context {
    in_rx: Receiver<String>,
    web_tx: Sender<String>,
    loads: Arc<Mutex<LoadTracker>>,
    resume: Arc<Mutex<ResumeState>>,
    died: Sender<String>,
    surface: Arc<dyn VideoSurface>,
    /// Appelé quand le budget de relance est épuisé (boîte d'erreur côté coque).
    on_lost: Arc<dyn Fn() + Send + Sync>,
    shutdown: Arc<AtomicBool>,
}

fn send(ctx: &Context, signal: Value) {
    ctx.web_tx
        .send(RPCResponse::response_message(Some(signal)))
        .ok();
}

fn signal_death(ctx: &Context, stop: &AtomicBool, cause: &str) {
    if !stop.load(Ordering::SeqCst) {
        let _ = ctx.died.send(cause.to_owned());
    }
}

fn spawn_guarded(
    name: &'static str,
    ctx: &Context,
    stop: &Arc<AtomicBool>,
    body: impl FnOnce() + Send + 'static,
) -> Result<JoinHandle<()>, String> {
    let ctx = ctx.clone();
    let stop = Arc::clone(stop);
    thread::Builder::new()
        .name(name.into())
        .spawn(move || {
            if let Err(payload) = catch_unwind(AssertUnwindSafe(body)) {
                report_error(
                    &format!("lecteur: fil {name} arrêté par une panique"),
                    &panic_message(payload.as_ref()),
                );
                signal_death(&ctx, &stop, name);
            }
        })
        .map_err(|e| format!("fil {name} non démarré: {e}"))
}

fn create_mpv(surface: &dyn VideoSurface) -> Result<Mpv, libmpv2::Error> {
    Mpv::with_initializer(|init| {
        init.set_property("title", "Laststream")?;
        init.set_property("audio-client-name", "Laststream")?;
        init.set_property("terminal", "yes")?;
        // Journal de mpv : muet par défaut ; LASTSTREAM_MPV_LOG=v (ou debug, info…) l'active sur la sortie d'erreur.
        let level = std::env::var("LASTSTREAM_MPV_LOG")
            .ok()
            .filter(|l| {
                [
                    "fatal", "error", "warn", "info", "status", "v", "debug", "trace",
                ]
                .contains(&l.as_str())
            })
            .map(|l| format!("all={l}"))
            .unwrap_or_else(|| {
                if cfg!(debug_assertions) {
                    "all=no,cplayer=debug".into()
                } else {
                    "all=no".into()
                }
            });
        init.set_property("msg-level", level.as_str())?;
        init.set_property("quiet", "yes")?;
        init.set_property(
            "stream-lavf-o",
            "reconnect=1,reconnect_streamed=1,reconnect_on_network_error=1,reconnect_on_http_error=%23%408,429,500,502,503,504,reconnect_delay_max=15",
        )?;
        // `network-timeout` 30 s (LAST-187) ; RTSP par lavf (UDP puis TCP, Freebox, LAST-505).
        for (name, value) in [
            ("network-timeout", "30"),
            ("rtsp-transport", "lavf"),
            ("keep-open", "no"),
        ] {
            if let Err(error) = init.set_property(name, value) {
                eprintln!("mpv: cannot set {name}={value}: {error:?}");
            }
        }
        for (name, value) in surface.mpv_options() {
            if let Err(error) = init.set_property(name, value.as_str()) {
                eprintln!("mpv: cannot set {name}={value}: {error:?}");
            }
        }
        for (name, value) in BUFFER_OPTIONS {
            if let Err(error) = init.set_property(name, value) {
                eprintln!("mpv: cannot set {name}={value}: {error:?}");
            }
        }
        Ok(())
    })
}

/// Une instance de mpv et ses fils.
struct Generation {
    stop: Arc<AtomicBool>,
    mpv: Arc<Mpv>,
    threads: Vec<(&'static str, JoinHandle<()>)>,
    surface: Arc<dyn VideoSurface>,
}

impl Generation {
    fn start(ctx: &Context, preamble: Vec<PlayerCall>) -> Result<Self, String> {
        let mpv = create_mpv(ctx.surface.as_ref())
            .map_err(|e| format!("mpv: création impossible: {e}"))?;
        let mpv = Arc::new(mpv);
        // macOS : le calque OpenGL se branche sur ce mpv (API de rendu) ; Windows : rien à faire (wid).
        ctx.surface.attach(&mpv);
        let mut generation = Generation {
            stop: Arc::new(AtomicBool::new(false)),
            mpv,
            threads: Vec::new(),
            surface: Arc::clone(&ctx.surface),
        };
        match generation.spawn_threads(ctx, preamble) {
            Ok(()) => Ok(generation),
            Err(error) => {
                generation.stop();
                Err(error)
            }
        }
    }

    fn spawn_threads(&mut self, ctx: &Context, preamble: Vec<PlayerCall>) -> Result<(), String> {
        let event_client = self
            .mpv
            .create_client(None)
            .map_err(|e| format!("mpv: client d'événements impossible: {e}"))?;
        let subtitle_client = self
            .mpv
            .create_client(None)
            .map_err(|e| format!("mpv: client de sous-titres impossible: {e}"))?;
        let (observe_tx, observe_rx) = flume::unbounded();
        let (c, s) = (ctx.clone(), Arc::clone(&self.stop));
        let handle = spawn_guarded("mpv-events", ctx, &self.stop, move || {
            run_event_loop(event_client, observe_rx, c, s)
        })?;
        self.threads.push(("mpv-events", handle));
        let (m, c, s) = (Arc::clone(&self.mpv), ctx.clone(), Arc::clone(&self.stop));
        let handle = spawn_guarded("mpv-messages", ctx, &self.stop, move || {
            run_message_loop(m, subtitle_client, c, s, observe_tx, preamble)
        })?;
        self.threads.push(("mpv-messages", handle));
        Ok(())
    }

    fn stop(self) {
        self.stop.store(true, Ordering::SeqCst);
        // Le rendu (macOS) est débranché avant la destruction de mpv.
        self.surface.detach();
        let _ = self.mpv.command("quit", &[]);
        let deadline = Instant::now() + GENERATION_STOP_TIMEOUT;
        for (name, handle) in self.threads {
            if !join_with_timeout(handle, deadline.saturating_duration_since(Instant::now())) {
                report_error(&format!("lecteur: fil {name}"), &"toujours actif à l'arrêt");
            }
        }
    }
}

fn supervise(ctx: Context, first: Generation, died: Receiver<String>) {
    let mut policy = RestartPolicy::new(MAX_RESTARTS, RESTART_WINDOW, RESTART_BASE_DELAY);
    let mut current = Some(first);
    while !ctx.shutdown.load(Ordering::SeqCst) {
        let cause = match died.recv_timeout(THREAD_POLL) {
            Ok(cause) => cause,
            Err(flume::RecvTimeoutError::Timeout) => continue,
            Err(flume::RecvTimeoutError::Disconnected) => break,
        };
        report_error("lecteur: arrêt inattendu de mpv", &cause);
        if let Some(generation) = current.take() {
            generation.stop();
        }
        while died.try_recv().is_ok() {}
        match restart(&ctx, &mut policy) {
            Some(generation) => current = Some(generation),
            None if ctx.shutdown.load(Ordering::SeqCst) => break,
            None => {
                report_error("lecteur", &"relances épuisées, mpv reste arrêté");
                send(&ctx, protocol::playback_ended(mpv_end_file_reason::Error));
                (ctx.on_lost)();
                break;
            }
        }
    }
    if let Some(generation) = current {
        generation.stop();
    }
}

fn restart(ctx: &Context, policy: &mut RestartPolicy) -> Option<Generation> {
    loop {
        if ctx.shutdown.load(Ordering::SeqCst) {
            return None;
        }
        let delay = policy.on_failure(Instant::now())?;
        thread::sleep(delay);
        let preamble = lock(&ctx.resume, "reprise du lecteur").replay();
        lock(&ctx.loads, "état du lecteur").forget();
        match Generation::start(ctx, preamble) {
            Ok(generation) => return Some(generation),
            Err(error) => report_error("lecteur: relance de mpv échouée", &error),
        }
    }
}

/// Fil des événements : propriétés suivies, fin de lecture, étapes du chargement, position pour la reprise.
fn run_event_loop(
    client: Mpv,
    to_observe: Receiver<(&'static str, Format)>,
    ctx: Context,
    stop: Arc<AtomicBool>,
) {
    let _ = client.disable_deprecated_events();
    let _ = client.observe_property("time-pos", Format::Double, POSITION_OBSERVER_ID);
    // La position n'est fiable qu'une fois le fichier ouvert.
    let mut file_open = false;
    while !stop.load(Ordering::SeqCst) {
        for (name, format) in to_observe.drain() {
            if let Err(error) = client.observe_property(name, format, 0) {
                eprintln!("lecteur: propriété {name} non observée: {error:?}");
            }
        }
        let event = match client.wait_event(0.1) {
            None => continue,
            Some(Err(error)) => {
                eprintln!("lecteur: événement mpv en erreur: {error:?}");
                continue;
            }
            Some(Ok(event)) => event,
        };
        let signal = match event {
            Event::PropertyChange {
                reply_userdata: POSITION_OBSERVER_ID,
                change,
                ..
            } => {
                if let (true, PropertyData::Double(seconds)) = (file_open, change) {
                    lock(&ctx.resume, "reprise du lecteur").update_position(seconds);
                }
                None
            }
            Event::PropertyChange { name, change, .. } => protocol::property_changed(name, change)
                .map_err(|error| report_error("lecteur: valeur illisible", &error))
                .ok(),
            Event::StartFile => {
                file_open = false;
                lock(&ctx.loads, "état du lecteur").on_start_file();
                None
            }
            Event::FileLoaded => {
                file_open = true;
                lock(&ctx.loads, "état du lecteur").on_file_loaded();
                None
            }
            Event::PlaybackRestart => lock(&ctx.loads, "état du lecteur")
                .on_first_frame()
                .map(|load_id| protocol::video_ready(load_id, true)),
            Event::EndFile(reason) => {
                // Fin normale ou en erreur : rien à reprendre si mpv tombe ensuite.
                if matches!(
                    reason,
                    mpv_end_file_reason::Eof | mpv_end_file_reason::Error
                ) {
                    lock(&ctx.resume, "reprise du lecteur").forget_media();
                }
                Some(protocol::playback_ended(reason))
            }
            Event::Shutdown => {
                signal_death(&ctx, &stop, "mpv s'est arrêté");
                return;
            }
            _ => None,
        };
        if let Some(signal) = signal {
            send(&ctx, signal);
        }
    }
}

/// `Some(n)` quand un nombre JSON est entier et tient dans un int64.
fn integral_value(value: f64) -> Option<i64> {
    (value.is_finite() && value.fract() == 0.0 && value.abs() < 9.0e15).then_some(value as i64)
}

/// Exécute les appels de la page sur le client principal ; les sous-titres partent vers leur propre fil.
struct CallRunner<'a> {
    mpv: &'a Mpv,
    ctx: &'a Context,
    to_observe: &'a Sender<(&'static str, Format)>,
    subtitles: &'a Sender<SubtitleOrder>,
}

impl CallRunner<'_> {
    fn run(&self, call: PlayerCall) {
        match call {
            PlayerCall::Observe(name, kind) => {
                self.to_observe.send((name, kind.mpv_format())).ok();
            }
            PlayerCall::Set(name, value) => self.set(name, value),
            PlayerCall::Command(command) if command.is_subtitle() => {
                self.subtitles
                    .send(SubtitleOrder::Run(command.to_mpv_args()))
                    .ok();
            }
            PlayerCall::Command(command) => self.change_media(command),
            // Traitement GPU NVIDIA : jamais proposé par cette coque.
            PlayerCall::GpuProcessing(_) => {}
            PlayerCall::Frame { id, max_width } => {
                let frame = screenshot_raw(self.mpv).and_then(|node| {
                    let view = node.view()?;
                    protocol::frame_to_rgba(&view.as_frame(), max_width)
                });
                send(self.ctx, protocol::frame_grabbed(id, frame));
            }
        }
    }

    fn set(&self, name: &str, value: Setting) {
        // La surface vidéo impose sa sortie quand la page ne doit pas la changer (macOS : rendu libmpv).
        if name == "vo" && !self.ctx.surface.page_may_set_vo() {
            return;
        }
        // Profil d'image (LAST-1726) : la coque choisit les shaders, la page ne donne qu'un nom de profil.
        if name == protocol::PICTURE {
            if let Setting::Text(profile) = value {
                for (option, setting) in picture::mpv_settings(&profile) {
                    if let Err(error) = self.mpv.set_property(option, setting.as_str()) {
                        eprintln!("lecteur: {option} non réglé: {error:#}");
                    }
                }
            }
            return;
        }
        let result =
            match value {
                Setting::Flag(flag) => self.mpv.set_property(name, flag),
                // Une propriété entière (aid, sid…) refuse un double : second essai en int64.
                Setting::Number(number) => self.mpv.set_property(name, number).or_else(|error| {
                    match integral_value(number) {
                        Some(integer) => self.mpv.set_property(name, integer),
                        None => Err(error),
                    }
                }),
                Setting::Text(text) if name == "vo" => {
                    self.mpv.set_property(name, with_gpu_next_fallback(text))
                }
                Setting::Text(text) => self.mpv.set_property(name, text),
            };
        if let Err(error) = result {
            eprintln!("lecteur: {name} non réglé: {error:#}");
        }
    }

    /// `stop` ou `loadfile` : les sous-titres en cours sont abandonnés avant que le média change.
    fn change_media(&self, command: MediaCommand) {
        let (released, wait_release) = flume::bounded(1);
        let held = self.subtitles.send(SubtitleOrder::Hold(released)).is_ok()
            && wait_release.recv().is_ok();
        if !held {
            eprintln!("lecteur: chargeur de sous-titres arrêté avant le changement de média");
        }
        if let Some(opens_file) = command.loads_media() {
            let load_id = lock(&self.ctx.loads, "état du lecteur").issue(opens_file);
            send(self.ctx, protocol::video_ready(load_id, false));
        }
        let args = command.to_mpv_args();
        let words: Vec<&str> = args.iter().map(String::as_str).collect();
        if let Some((name, rest)) = words.split_first() {
            let mut result = self.mpv.command(name, rest);
            // libmpv antérieur à 0.38 : `loadfile <url> replace <options>`, sans l'index -1.
            if result.is_err() && rest.len() == 4 && rest[2] == "-1" {
                result = self.mpv.command(name, &[rest[0], rest[1], rest[3]]);
            }
            if let Err(error) = result {
                eprintln!("lecteur: {name} a échoué: {error:#}");
            }
        }
        self.subtitles.send(SubtitleOrder::Release).ok();
    }
}

/// Résultat de `screenshot-raw video` (image sans sous-titres ni OSD), libéré par mpv à la fin de son usage.
struct ScreenshotNode(sys::mpv_node);

impl Drop for ScreenshotNode {
    fn drop(&mut self) {
        unsafe { sys::mpv_free_node_contents(&mut self.0) };
    }
}

/// Champs de l'image dans la table renvoyée par mpv (`w`, `h`, `stride`, `format`, `data`).
struct ScreenshotView<'a> {
    width: i64,
    height: i64,
    stride: i64,
    format: String,
    data: &'a [u8],
}

impl ScreenshotNode {
    fn view(&self) -> Option<ScreenshotView<'_>> {
        if self.0.format != sys::mpv_format_MPV_FORMAT_NODE_MAP {
            return None;
        }
        let (mut width, mut height, mut stride) = (0, 0, 0);
        let mut format = String::new();
        let mut data: &[u8] = &[];
        // SAFETY : table remplie par mpv ; clés et valeurs valides tant que le nœud n'est pas libéré (Drop).
        unsafe {
            let list = &*self.0.u.list;
            for i in 0..list.num.max(0) as usize {
                let key = std::ffi::CStr::from_ptr(*list.keys.add(i)).to_string_lossy();
                let value = &*list.values.add(i);
                match (key.as_ref(), value.format) {
                    ("w", sys::mpv_format_MPV_FORMAT_INT64) => width = value.u.int64,
                    ("h", sys::mpv_format_MPV_FORMAT_INT64) => height = value.u.int64,
                    ("stride", sys::mpv_format_MPV_FORMAT_INT64) => stride = value.u.int64,
                    ("format", sys::mpv_format_MPV_FORMAT_STRING) => {
                        format = std::ffi::CStr::from_ptr(value.u.string)
                            .to_string_lossy()
                            .into_owned()
                    }
                    ("data", sys::mpv_format_MPV_FORMAT_BYTE_ARRAY) => {
                        let ba = &*value.u.ba;
                        if !ba.data.is_null() {
                            data = std::slice::from_raw_parts(ba.data as *const u8, ba.size);
                        }
                    }
                    _ => {}
                }
            }
        }
        Some(ScreenshotView {
            width,
            height,
            stride,
            format,
            data,
        })
    }
}

impl ScreenshotView<'_> {
    fn as_frame(&self) -> protocol::RawFrame<'_> {
        protocol::RawFrame {
            width: self.width.max(0) as usize,
            height: self.height.max(0) as usize,
            stride: self.stride.max(0) as usize,
            format: &self.format,
            data: self.data,
        }
    }
}

/// Copie de l'image affichée, convertie aussitôt par l'appelant : rien n'est gardé.
fn screenshot_raw(mpv: &Mpv) -> Option<ScreenshotNode> {
    let command = std::ffi::CString::new("screenshot-raw").ok()?;
    let mode = std::ffi::CString::new("video").ok()?;
    let mut argv = [command.as_ptr(), mode.as_ptr(), std::ptr::null()];
    // SAFETY : arguments terminés par NULL ; le nœud n'est lu que si mpv a répondu sans erreur.
    let node = unsafe {
        let mut node: sys::mpv_node = std::mem::zeroed();
        if sys::mpv_command_ret(mpv.ctx.as_ptr(), argv.as_mut_ptr(), &mut node) < 0 {
            return None;
        }
        ScreenshotNode(node)
    };
    Some(node)
}

/// Fil des appels : d'abord le préambule (reprise), puis les messages de la page, dans l'ordre.
fn run_message_loop(
    mpv: Arc<Mpv>,
    mut subtitle_client: Mpv,
    ctx: Context,
    stop: Arc<AtomicBool>,
    to_observe: Sender<(&'static str, Format)>,
    preamble: Vec<PlayerCall>,
) {
    let (subtitles, orders) = flume::unbounded();
    let loader = thread::Builder::new()
        .name("subtitle-loader".into())
        .spawn(move || {
            let outcome = catch_unwind(AssertUnwindSafe(|| {
                run_subtitle_loader(&mut subtitle_client, orders)
            }));
            if let Err(payload) = outcome {
                report_error(
                    "lecteur: fil des sous-titres arrêté par une panique",
                    &panic_message(payload.as_ref()),
                );
            }
        })
        .map_err(|error| report_error("lecteur: fil des sous-titres non démarré", &error))
        .ok();

    let runner = CallRunner {
        mpv: &mpv,
        ctx: &ctx,
        to_observe: &to_observe,
        subtitles: &subtitles,
    };
    preamble.into_iter().for_each(|call| runner.run(call));
    while !stop.load(Ordering::SeqCst) {
        let raw = match ctx.in_rx.recv_timeout(THREAD_POLL) {
            Ok(raw) => raw,
            Err(flume::RecvTimeoutError::Timeout) => continue,
            Err(flume::RecvTimeoutError::Disconnected) => break,
        };
        match PlayerCall::parse(&raw) {
            Ok(call) => {
                lock(&ctx.resume, "reprise du lecteur").remember(&call);
                runner.run(call);
            }
            Err(error) => eprintln!("lecteur: appel ignoré ({error}): {raw}"),
        }
    }
    drop(subtitles);
    if let Some(loader) = loader {
        if !join_with_timeout(loader, GENERATION_STOP_TIMEOUT) {
            report_error("lecteur: fil des sous-titres", &"toujours actif à l'arrêt");
        }
    }
}

/// `vo` demandé par la page : toujours `gpu-next` puis `gpu` en repli (comme la coque Windows).
fn with_gpu_next_fallback(vo: String) -> String {
    let mut outputs: Vec<&str> = vo
        .split(',')
        .map(str::trim)
        .filter(|o| !o.is_empty())
        .collect();
    for required in ["gpu-next", "gpu"] {
        if !outputs.contains(&required) {
            outputs.push(required);
        }
    }
    format!("{},", outputs.join(","))
}

// ---------- Moteur exposé à la coque ----------

pub struct MpvPlayer {
    in_tx: Sender<String>,
    web_tx: Sender<String>,
    shutdown: Arc<AtomicBool>,
}

impl MpvPlayer {
    pub fn start(
        web_tx: Sender<String>,
        surface: Arc<dyn VideoSurface>,
        on_lost: Arc<dyn Fn() + Send + Sync>,
    ) -> Result<Arc<Self>, String> {
        let (in_tx, in_rx) = flume::unbounded();
        let (died_tx, died_rx) = flume::unbounded();
        let shutdown = Arc::new(AtomicBool::new(false));
        let ctx = Context {
            in_rx,
            web_tx: web_tx.clone(),
            loads: Arc::new(Mutex::new(LoadTracker::default())),
            resume: Arc::new(Mutex::new(ResumeState::default())),
            died: died_tx,
            surface,
            on_lost,
            shutdown: Arc::clone(&shutdown),
        };
        let first = Generation::start(&ctx, Vec::new())?;
        thread::Builder::new()
            .name("mpv-supervisor".into())
            .spawn(move || supervise(ctx, first, died_rx))
            .map_err(|e| e.to_string())?;
        Ok(Arc::new(MpvPlayer {
            in_tx,
            web_tx,
            shutdown,
        }))
    }
}

impl Player for MpvPlayer {
    fn send(&self, args_json: String) {
        self.in_tx.send(args_json).ok();
    }
    fn backends_json(&self) -> String {
        "[\"mpv\"]".into()
    }
    fn send_capabilities(&self) {
        self.web_tx
            .send(RPCResponse::response_message(
                Some(protocol::capabilities()),
            ))
            .ok();
    }
    fn set_backend(&self, _params: Option<&Value>) {
        // Seul mpv existe ici : toute demande est acquittée par le moteur réellement actif.
        self.web_tx
            .send(RPCResponse::response_message(Some(
                protocol::active_backend(),
            )))
            .ok();
    }
    fn shutdown(&self) {
        self.shutdown.store(true, Ordering::SeqCst);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn integral_numbers_fall_back_to_int64() {
        assert_eq!(integral_value(2.0), Some(2));
        assert_eq!(integral_value(1.5), None);
        assert_eq!(integral_value(f64::NAN), None);
    }

    #[test]
    fn vo_always_keeps_gpu_next_and_gpu() {
        assert_eq!(with_gpu_next_fallback("gpu".into()), "gpu,gpu-next,");
        assert_eq!(
            with_gpu_next_fallback("gpu-next,gpu,".into()),
            "gpu-next,gpu,"
        );
        assert_eq!(
            with_gpu_next_fallback("direct3d".into()),
            "direct3d,gpu-next,gpu,"
        );
    }

    #[test]
    fn resume_replays_settings_observations_then_media_at_position() {
        let mut resume = ResumeState::default();
        for raw in [
            r#"["mpv-set-prop",["volume",80]]"#,
            r#"["mpv-set-prop",["volume",50]]"#,
            r#"["mpv-observe-prop","time-pos"]"#,
            r#"["mpv-command",["loadfile","https://x.y/a.mkv"]]"#,
        ] {
            resume.remember(&PlayerCall::parse(raw).unwrap());
        }
        resume.update_position(42.5);
        let replay = resume.replay();
        assert_eq!(replay.len(), 3);
        assert_eq!(replay[0], PlayerCall::Set("volume", Setting::Number(50.0)));
        assert_eq!(
            replay[2],
            PlayerCall::Command(MediaCommand::Load {
                url: "https://x.y/a.mkv".into(),
                start: Some(42.5)
            })
        );
        resume.remember(&PlayerCall::parse(r#"["mpv-command",["stop"]]"#).unwrap());
        assert_eq!(resume.replay().len(), 2);
    }

    #[test]
    fn resume_keeps_requested_start_until_playback_moves() {
        let mut resume = ResumeState::default();
        let load = r#"["mpv-command",["loadfile","https://x.y/a.mkv","replace","-1","start=+90"]]"#;
        resume.remember(&PlayerCall::parse(load).unwrap());
        assert_eq!(
            resume.replay(),
            vec![PlayerCall::Command(MediaCommand::Load {
                url: "https://x.y/a.mkv".into(),
                start: Some(90.0)
            })]
        );
    }

    #[test]
    fn first_frame_is_announced_once_per_load() {
        let mut loads = LoadTracker::default();
        let id = loads.issue(true);
        loads.on_start_file();
        assert_eq!(loads.on_first_frame(), None, "pas avant FILE_LOADED");
        loads.on_file_loaded();
        assert_eq!(loads.on_first_frame(), Some(id));
        assert_eq!(loads.on_first_frame(), None, "une seule fois");
    }

    #[test]
    fn superseded_load_is_never_announced() {
        let mut loads = LoadTracker::default();
        loads.issue(true);
        let second = loads.issue(true);
        loads.on_start_file();
        loads.on_file_loaded();
        assert_eq!(
            loads.on_first_frame(),
            None,
            "le premier chargement est dépassé"
        );
        loads.on_start_file();
        loads.on_file_loaded();
        assert_eq!(loads.on_first_frame(), Some(second));
        loads.forget();
        assert_eq!(
            loads.issue(false),
            second + 1,
            "la numérotation continue après une relance"
        );
    }
}
