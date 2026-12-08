use tauri::{AppHandle, Emitter};

pub const EVENT_SYSTEM_LOCK: &str = "vault://system-lock";

#[cfg(windows)]
pub fn start_session_monitor(app_handle: AppHandle) {
    use std::sync::OnceLock;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::System::RemoteDesktop::{
        WTSRegisterSessionNotification, WTSUnRegisterSessionNotification, NOTIFY_FOR_THIS_SESSION,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DispatchMessageW, GetMessageW, RegisterClassExW,
        TranslateMessage, HMENU, MSG, PBT_APMSUSPEND, WM_DESTROY, WM_POWERBROADCAST,
        WM_WTSSESSION_CHANGE, WNDCLASSEXW, WS_OVERLAPPED, WTS_SESSION_LOCK,
    };

    static APP_HANDLE_CELL: OnceLock<AppHandle> = OnceLock::new();
    let _ = APP_HANDLE_CELL.set(app_handle);

    unsafe extern "system" fn wnd_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        match msg {
            WM_WTSSESSION_CHANGE => {
                if wparam.0 as u32 == WTS_SESSION_LOCK {
                    if let Some(app) = APP_HANDLE_CELL.get() {
                        let _ = app.emit(EVENT_SYSTEM_LOCK, "session_lock");
                    }
                }
                LRESULT(0)
            }
            WM_POWERBROADCAST => {
                if wparam.0 as u32 == PBT_APMSUSPEND {
                    if let Some(app) = APP_HANDLE_CELL.get() {
                        let _ = app.emit(EVENT_SYSTEM_LOCK, "power_suspend");
                    }
                }
                LRESULT(0)
            }
            WM_DESTROY => {
                let _ = WTSUnRegisterSessionNotification(hwnd);
                LRESULT(0)
            }
            _ => DefWindowProcW(hwnd, msg, wparam, lparam),
        }
    }

    std::thread::Builder::new()
        .name("vk-session-monitor".to_string())
        .spawn(move || unsafe {
            let class_name: Vec<u16> = "VaultKeySessionMonitor\0".encode_utf16().collect();
            let hinstance = match GetModuleHandleW(None) {
                Ok(h) => h,
                Err(_) => return,
            };

            let wc = WNDCLASSEXW {
                cbSize: u32::try_from(std::mem::size_of::<WNDCLASSEXW>()).unwrap_or(0),
                lpfnWndProc: Some(wnd_proc),
                hInstance: hinstance.into(),
                lpszClassName: PCWSTR(class_name.as_ptr()),
                ..Default::default()
            };
            let atom = RegisterClassExW(&wc);
            if atom == 0 {
                return;
            }

            // Hidden top-level window receives both WM_WTSSESSION_CHANGE and WM_POWERBROADCAST
            let hwnd = match CreateWindowExW(
                Default::default(),
                PCWSTR(class_name.as_ptr()),
                PCWSTR(class_name.as_ptr()),
                WS_OVERLAPPED,
                0,
                0,
                0,
                0,
                HWND::default(),
                HMENU::default(),
                hinstance,
                None,
            ) {
                Ok(h) => h,
                Err(_) => return,
            };

            let _ = WTSRegisterSessionNotification(hwnd, NOTIFY_FOR_THIS_SESSION);

            let mut msg = MSG::default();
            while GetMessageW(&mut msg, HWND::default(), 0, 0).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        })
        .ok();
}

#[cfg(not(windows))]
pub fn start_session_monitor(_app_handle: AppHandle) {}
