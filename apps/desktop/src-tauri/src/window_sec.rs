use std::sync::atomic::{AtomicBool, Ordering};
use tauri::WebviewWindow;

pub struct WindowSecurityState {
    pub capture_protected: AtomicBool,
}

impl Default for WindowSecurityState {
    fn default() -> Self {
        Self {
            capture_protected: AtomicBool::new(false),
        }
    }
}

#[cfg(windows)]
pub fn apply_capture_protection(window: &WebviewWindow, enabled: bool) -> Result<(), String> {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE, WDA_NONE,
    };

    let handle = window
        .window_handle()
        .map_err(|e| format!("Failed to get window handle: {e}"))?;
    let hwnd = match handle.as_raw() {
        RawWindowHandle::Win32(win32) => HWND(win32.hwnd.get() as *mut core::ffi::c_void),
        _ => return Err("Unsupported non-Win32 window handle".to_string()),
    };

    let affinity = if enabled {
        WDA_EXCLUDEFROMCAPTURE
    } else {
        WDA_NONE
    };

    unsafe {
        SetWindowDisplayAffinity(hwnd, affinity)
            .map_err(|e| format!("SetWindowDisplayAffinity failed: {e}"))?;
    }
    Ok(())
}

#[cfg(not(windows))]
pub fn apply_capture_protection(_window: &WebviewWindow, _enabled: bool) -> Result<(), String> {
    Ok(())
}

impl WindowSecurityState {
    pub fn set_enabled(&self, window: &WebviewWindow, enabled: bool) -> Result<(), String> {
        apply_capture_protection(window, enabled)?;
        self.capture_protected.store(enabled, Ordering::SeqCst);
        Ok(())
    }

    pub fn is_enabled(&self) -> bool {
        self.capture_protected.load(Ordering::SeqCst)
    }
}
