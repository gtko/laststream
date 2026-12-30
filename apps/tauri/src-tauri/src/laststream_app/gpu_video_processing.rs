pub fn gpu_video_processing_supported() -> bool {
    false
}

#[cfg_attr(not(windows), allow(dead_code))]
const INTEGRATED_DEDICATED_MEMORY_MAX: u64 = 512 * 1024 * 1024;

#[cfg_attr(not(windows), allow(dead_code))]
fn looks_integrated(dedicated_video_memory: u64) -> bool {
    dedicated_video_memory <= INTEGRATED_DEDICATED_MEMORY_MAX
}

#[cfg(windows)]
pub fn unified_memory_architecture() -> bool {
    dxgi::primary_adapter_dedicated_memory().is_some_and(looks_integrated)
}

#[cfg(not(windows))]
pub fn unified_memory_architecture() -> bool {
    false
}

#[cfg(windows)]
mod dxgi {
    use std::ptr;

    use winapi::shared::dxgi::{
        CreateDXGIFactory1, IDXGIAdapter1, IDXGIFactory1, DXGI_ADAPTER_DESC1,
        DXGI_ADAPTER_FLAG_SOFTWARE,
    };
    use winapi::shared::winerror::SUCCEEDED;
    use winapi::Interface;

    pub fn primary_adapter_dedicated_memory() -> Option<u64> {
        unsafe {
            let mut factory: *mut IDXGIFactory1 = ptr::null_mut();
            let created =
                CreateDXGIFactory1(&IDXGIFactory1::uuidof(), &mut factory as *mut _ as *mut _);
            if !SUCCEEDED(created) || factory.is_null() {
                return None;
            }
            let mut result = None;
            let mut index = 0;
            loop {
                let mut adapter: *mut IDXGIAdapter1 = ptr::null_mut();
                if !SUCCEEDED((*factory).EnumAdapters1(index, &mut adapter)) || adapter.is_null() {
                    break;
                }
                let mut desc: DXGI_ADAPTER_DESC1 = std::mem::zeroed();
                let described = SUCCEEDED((*adapter).GetDesc1(&mut desc));
                (*adapter).Release();
                if described && desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE == 0 {
                    result = Some(desc.DedicatedVideoMemory as u64);
                    break;
                }
                index += 1;
            }
            (*factory).Release();
            result
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn small_dedicated_memory_means_integrated_gpu() {
        assert!(looks_integrated(0));
        assert!(looks_integrated(128 * 1024 * 1024));
        assert!(looks_integrated(512 * 1024 * 1024));
        assert!(!looks_integrated(2 * 1024 * 1024 * 1024));
    }

    #[test]
    fn nvidia_processing_is_never_offered() {
        assert!(!gpu_video_processing_supported());
    }
}
