use std::sync::Arc;

use libmpv2::Mpv;
use tauri::{Runtime, WebviewWindow};

pub trait VideoSurface: Send + Sync {
    fn mpv_options(&self) -> Vec<(&'static str, String)>;
    fn attach(&self, _mpv: &Arc<Mpv>) {}
    fn detach(&self) {}
    fn page_may_set_vo(&self) -> bool {
        true
    }
    fn resized(&self, _width: u32, _height: u32) {}
    fn scale_changed(&self, _scale: f64) {}
}

pub fn create<R: Runtime>(window: &WebviewWindow<R>) -> Arc<dyn VideoSurface> {
    platform::create(window)
}

#[cfg(windows)]
mod platform {
    use super::*;
    use std::sync::atomic::{AtomicIsize, Ordering};
    use winapi::shared::windef::HWND;
    use winapi::um::winuser::{
        CreateWindowExW, SetWindowPos, HWND_BOTTOM, SS_BLACKRECT, SWP_NOACTIVATE, SWP_NOMOVE,
        SWP_NOSIZE, WS_CHILD, WS_CLIPCHILDREN, WS_VISIBLE,
    };

    pub struct WindowsSurface {
        child: AtomicIsize,
    }

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn create<R: Runtime>(window: &WebviewWindow<R>) -> Arc<dyn VideoSurface> {
        let surface = Arc::new(WindowsSurface {
            child: AtomicIsize::new(0),
        });
        let Ok(parent) = window.hwnd() else {
            return surface;
        };
        let parent = parent.0 as isize;
        let size = window.inner_size().unwrap_or_default();
        let (tx, rx) = std::sync::mpsc::channel();
        let _ = window.run_on_main_thread(move || {
            let class = wide("STATIC");
            let title = wide("Laststream video");
            let child = unsafe {
                CreateWindowExW(
                    0,
                    class.as_ptr(),
                    title.as_ptr(),
                    WS_CHILD | WS_VISIBLE | WS_CLIPCHILDREN | SS_BLACKRECT,
                    0,
                    0,
                    size.width as i32,
                    size.height as i32,
                    parent as HWND,
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                )
            };
            if !child.is_null() {
                unsafe {
                    SetWindowPos(
                        child,
                        HWND_BOTTOM,
                        0,
                        0,
                        0,
                        0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                    )
                };
            }
            let _ = tx.send(child as isize);
        });
        if let Ok(child) = rx.recv_timeout(std::time::Duration::from_secs(2)) {
            surface.child.store(child, Ordering::SeqCst);
        }
        surface
    }

    impl VideoSurface for WindowsSurface {
        fn mpv_options(&self) -> Vec<(&'static str, String)> {
            let mut options = vec![
                ("vo", "gpu-next,gpu,".to_string()),
                ("hwdec", "auto".to_string()),
                ("gpu-context", "d3d11".to_string()),
                ("d3d11-output-format", "auto".to_string()),
                ("d3d11-output-csp", "auto".to_string()),
                ("target-colorspace-hint", "auto".to_string()),
                ("target-colorspace-hint-mode", "target".to_string()),
                ("tone-mapping", "bt.2390".to_string()),
                ("dither-depth", "auto".to_string()),
            ];
            let child = self.child.load(Ordering::SeqCst);
            if child != 0 {
                options.push(("wid", child.to_string()));
            }
            if crate::laststream_app::gpu_video_processing::unified_memory_architecture() {
                options.push(("profile", "fast".to_string()));
            } else {
                options.extend([
                    ("deband", "yes".to_string()),
                    ("scale", "spline36".to_string()),
                    ("cscale", "spline36".to_string()),
                ]);
            }
            options
        }

        fn resized(&self, width: u32, height: u32) {
            let child = self.child.load(Ordering::SeqCst);
            if child != 0 {
                unsafe {
                    SetWindowPos(
                        child as HWND,
                        HWND_BOTTOM,
                        0,
                        0,
                        width as i32,
                        height as i32,
                        SWP_NOACTIVATE,
                    )
                };
            }
        }
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use super::*;
    use std::ffi::c_void;
    use std::sync::atomic::{AtomicPtr, Ordering};

    extern "C" {
        fn ls_mpv_view_create(ns_window: *mut c_void) -> *mut c_void;
        fn ls_mpv_view_attach(view: *mut c_void, mpv: *mut c_void);
        fn ls_mpv_view_detach(view: *mut c_void);
        fn ls_mpv_view_set_scale(view: *mut c_void, scale: f64);
    }

    pub struct MacSurface {
        view: AtomicPtr<c_void>,
    }

    pub fn create<R: Runtime>(window: &WebviewWindow<R>) -> Arc<dyn VideoSurface> {
        let view = match window.ns_window() {
            Ok(ns_window) => unsafe { ls_mpv_view_create(ns_window) },
            Err(_) => std::ptr::null_mut(),
        };
        Arc::new(MacSurface {
            view: AtomicPtr::new(view),
        })
    }

    impl VideoSurface for MacSurface {
        fn mpv_options(&self) -> Vec<(&'static str, String)> {
            vec![
                ("vo", "libmpv".to_string()),
                ("hwdec", "auto-safe".to_string()),
            ]
        }
        fn attach(&self, mpv: &Arc<Mpv>) {
            let view = self.view.load(Ordering::SeqCst);
            if !view.is_null() {
                unsafe { ls_mpv_view_attach(view, mpv.ctx.as_ptr() as *mut c_void) };
            }
        }
        fn detach(&self) {
            let view = self.view.load(Ordering::SeqCst);
            if !view.is_null() {
                unsafe { ls_mpv_view_detach(view) };
            }
        }
        fn page_may_set_vo(&self) -> bool {
            false
        }
        fn scale_changed(&self, scale: f64) {
            let view = self.view.load(Ordering::SeqCst);
            if !view.is_null() {
                unsafe { ls_mpv_view_set_scale(view, scale) };
            }
        }
    }
}

#[cfg(target_os = "linux")]
mod platform {
    use super::*;
    use gtk::prelude::*;
    use std::cell::RefCell;
    use std::ffi::{c_char, c_void, CString};
    use std::sync::OnceLock;
    use std::time::Duration;

    use libmpv2_sys as sys;

    struct GlState {
        area: gtk::GLArea,
        mpv: *mut sys::mpv_handle,
        render: *mut sys::mpv_render_context,
    }

    thread_local! {
        static STATE: RefCell<Option<GlState>> = const { RefCell::new(None) };
    }

    fn on_main(f: impl FnOnce() + Send + 'static) {
        let context = glib::MainContext::default();
        if context.is_owner() {
            f();
            return;
        }
        let (tx, rx) = std::sync::mpsc::channel();
        context.invoke(move || {
            f();
            let _ = tx.send(());
        });
        let _ = rx.recv_timeout(Duration::from_secs(2));
    }

    type ProcLoader = unsafe extern "C" fn(*const c_char) -> *mut c_void;

    fn loader() -> Option<ProcLoader> {
        static LOADER: OnceLock<Option<usize>> = OnceLock::new();
        let address = *LOADER.get_or_init(|| {
            let wayland =
                gdk::Display::default().is_some_and(|d| d.type_().name().contains("Wayland"));
            let (lib, symbol) = if wayland {
                ("libEGL.so.1", "eglGetProcAddress")
            } else {
                ("libGL.so.1", "glXGetProcAddressARB")
            };
            let lib = CString::new(lib).ok()?;
            let symbol = CString::new(symbol).ok()?;
            unsafe {
                let handle = libc::dlopen(lib.as_ptr(), libc::RTLD_LAZY | libc::RTLD_GLOBAL);
                if handle.is_null() {
                    return None;
                }
                let f = libc::dlsym(handle, symbol.as_ptr());
                (!f.is_null()).then_some(f as usize)
            }
        });
        address.map(|a| unsafe { std::mem::transmute::<usize, ProcLoader>(a) })
    }

    unsafe extern "C" fn get_proc_address(_ctx: *mut c_void, name: *const c_char) -> *mut c_void {
        match loader() {
            Some(load) => unsafe { load(name) },
            None => std::ptr::null_mut(),
        }
    }

    fn gl_function(name: &str) -> *mut c_void {
        let name = CString::new(name).expect("nom de fonction GL");
        unsafe { get_proc_address(std::ptr::null_mut(), name.as_ptr()) }
    }

    unsafe extern "C" fn on_update(_ctx: *mut c_void) {
        glib::idle_add_once(|| {
            STATE.with(|state| {
                if let Ok(state) = state.try_borrow() {
                    if let Some(state) = state.as_ref() {
                        state.area.queue_render();
                    }
                }
            })
        });
    }

    fn free_render(state: &mut GlState) {
        if !state.render.is_null() {
            state.area.make_current();
            unsafe {
                sys::mpv_render_context_set_update_callback(
                    state.render,
                    None,
                    std::ptr::null_mut(),
                );
                sys::mpv_render_context_free(state.render);
            }
            state.render = std::ptr::null_mut();
        }
    }

    fn ensure_render(state: &mut GlState) {
        if !state.render.is_null() || state.mpv.is_null() || !state.area.is_realized() {
            return;
        }
        state.area.make_current();
        if state.area.error().is_some() {
            eprintln!("mpv: contexte OpenGL de la zone indisponible");
            return;
        }

        let mut gl = sys::mpv_opengl_init_params {
            get_proc_address: Some(get_proc_address),
            get_proc_address_ctx: std::ptr::null_mut(),
        };
        let mut params = [
            sys::mpv_render_param {
                type_: sys::mpv_render_param_type_MPV_RENDER_PARAM_API_TYPE,
                data: sys::MPV_RENDER_API_TYPE_OPENGL.as_ptr() as *mut c_void,
            },
            sys::mpv_render_param {
                type_: sys::mpv_render_param_type_MPV_RENDER_PARAM_OPENGL_INIT_PARAMS,
                data: &mut gl as *mut _ as *mut c_void,
            },
            sys::mpv_render_param {
                type_: 0,
                data: std::ptr::null_mut(),
            },
        ];
        let mut ctx = std::ptr::null_mut();
        if unsafe { sys::mpv_render_context_create(&mut ctx, state.mpv, params.as_mut_ptr()) } >= 0
        {
            state.render = ctx;
            unsafe {
                sys::mpv_render_context_set_update_callback(
                    ctx,
                    Some(on_update),
                    std::ptr::null_mut(),
                )
            };
        } else {
            eprintln!("mpv: contexte de rendu OpenGL impossible");
        }
    }

    fn render(area: &gtk::GLArea) {
        STATE.with(|state| {
            let mut state = state.borrow_mut();
            let Some(state) = state.as_mut() else { return };
            ensure_render(state);
            let scale = area.scale_factor();
            let (w, h) = (
                area.allocated_width() * scale,
                area.allocated_height() * scale,
            );
            let get_integer = gl_function("glGetIntegerv");
            if state.render.is_null() || get_integer.is_null() {
                let clear_color = gl_function("glClearColor");
                let clear = gl_function("glClear");
                if !clear_color.is_null() && !clear.is_null() {
                    unsafe {
                        std::mem::transmute::<*mut c_void, extern "C" fn(f32, f32, f32, f32)>(
                            clear_color,
                        )(0.0, 0.0, 0.0, 1.0);
                        std::mem::transmute::<*mut c_void, extern "C" fn(u32)>(clear)(0x4000);
                    }
                }
                return;
            }
            let mut fbo: i32 = 0;
            unsafe {
                std::mem::transmute::<*mut c_void, extern "C" fn(u32, *mut i32)>(get_integer)(
                    0x8CA6, &mut fbo,
                )
            };
            let mut target = sys::mpv_opengl_fbo {
                fbo,
                w,
                h,
                internal_format: 0,
            };
            let mut flip: i32 = 1;
            let mut params = [
                sys::mpv_render_param {
                    type_: sys::mpv_render_param_type_MPV_RENDER_PARAM_OPENGL_FBO,
                    data: &mut target as *mut _ as *mut c_void,
                },
                sys::mpv_render_param {
                    type_: sys::mpv_render_param_type_MPV_RENDER_PARAM_FLIP_Y,
                    data: &mut flip as *mut _ as *mut c_void,
                },
                sys::mpv_render_param {
                    type_: 0,
                    data: std::ptr::null_mut(),
                },
            ];
            unsafe {
                sys::mpv_render_context_update(state.render);
                sys::mpv_render_context_render(state.render, params.as_mut_ptr());
            }
            let (mask, clear_color, clear) = (
                gl_function("glColorMask"),
                gl_function("glClearColor"),
                gl_function("glClear"),
            );
            if !mask.is_null() && !clear_color.is_null() && !clear.is_null() {
                unsafe {
                    let mask =
                        std::mem::transmute::<*mut c_void, extern "C" fn(u8, u8, u8, u8)>(mask);
                    mask(0, 0, 0, 1);
                    std::mem::transmute::<*mut c_void, extern "C" fn(f32, f32, f32, f32)>(
                        clear_color,
                    )(0.0, 0.0, 0.0, 1.0);
                    std::mem::transmute::<*mut c_void, extern "C" fn(u32)>(clear)(0x4000);
                    mask(1, 1, 1, 1);
                }
            }
        });
    }

    pub struct LinuxSurface;

    pub fn create<R: Runtime>(window: &WebviewWindow<R>) -> Arc<dyn VideoSurface> {
        let window = window.clone();
        on_main(move || {
            let Ok(vbox) = window.default_vbox() else {
                return;
            };
            let overlay = gtk::Overlay::new();
            let area = gtk::GLArea::new();
            area.set_auto_render(false);
            area.set_has_alpha(false);
            area.connect_realize(|_| {
                STATE.with(|state| {
                    if let Ok(mut state) = state.try_borrow_mut() {
                        if let Some(state) = state.as_mut() {
                            ensure_render(state);
                        }
                    }
                })
            });
            area.connect_render(|area, _| {
                render(area);
                glib::Propagation::Stop
            });
            overlay.add(&area);
            for child in vbox.children() {
                vbox.remove(&child);
                overlay.add_overlay(&child);
            }
            vbox.pack_start(&overlay, true, true, 0);
            overlay.show_all();
            STATE.with(|state| {
                *state.borrow_mut() = Some(GlState {
                    area,
                    mpv: std::ptr::null_mut(),
                    render: std::ptr::null_mut(),
                })
            });
        });
        Arc::new(LinuxSurface)
    }

    impl VideoSurface for LinuxSurface {
        fn mpv_options(&self) -> Vec<(&'static str, String)> {
            vec![
                ("vo", "libmpv".to_string()),
                ("hwdec", "auto-safe".to_string()),
            ]
        }
        fn attach(&self, mpv: &Arc<Mpv>) {
            let handle = mpv.ctx.as_ptr() as usize;
            on_main(move || {
                STATE.with(|state| {
                    if let Some(state) = state.borrow_mut().as_mut() {
                        free_render(state);
                        state.mpv = handle as *mut sys::mpv_handle;
                        ensure_render(state);
                        state.area.queue_render();
                    }
                })
            });
        }
        fn detach(&self) {
            on_main(|| {
                STATE.with(|state| {
                    if let Some(state) = state.borrow_mut().as_mut() {
                        free_render(state);
                        state.mpv = std::ptr::null_mut();
                        state.area.queue_render();
                    }
                })
            });
        }
        fn page_may_set_vo(&self) -> bool {
            false
        }
    }
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
mod platform {
    use super::*;

    pub struct DetachedSurface;

    pub fn create<R: Runtime>(_window: &WebviewWindow<R>) -> Arc<dyn VideoSurface> {
        Arc::new(DetachedSurface)
    }

    impl VideoSurface for DetachedSurface {
        fn mpv_options(&self) -> Vec<(&'static str, String)> {
            vec![
                ("hwdec", "auto-safe".to_string()),
                ("force-window", "no".to_string()),
            ]
        }
    }
}
