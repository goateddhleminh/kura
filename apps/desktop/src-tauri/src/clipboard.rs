use crate::crypto::sha256_hex;

#[cfg(windows)]
const CF_UNICODETEXT: u32 = 13;

pub fn encode_utf16_nul(text: &str) -> Vec<u16> {
    let mut out: Vec<u16> = text.encode_utf16().collect();
    out.push(0);
    out
}

pub fn decode_utf16_nul(slice: &[u16]) -> String {
    let end = slice.iter().position(|&c| c == 0).unwrap_or(slice.len());
    String::from_utf16_lossy(&slice[..end])
}

#[cfg(windows)]
pub fn write_clipboard_text(text: &str) -> Result<(), String> {
    use windows::Win32::Foundation::{GlobalFree, HANDLE, HGLOBAL, HWND};
    use windows::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData,
    };
    use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};

    let utf16 = encode_utf16_nul(text);
    let byte_len = utf16.len() * std::mem::size_of::<u16>();

    unsafe {
        OpenClipboard(HWND::default()).map_err(|e| format!("OpenClipboard failed: {e}"))?;
        let res = (|| -> Result<(), String> {
            EmptyClipboard().map_err(|e| format!("EmptyClipboard failed: {e}"))?;
            let hmem: HGLOBAL = GlobalAlloc(GMEM_MOVEABLE, byte_len)
                .map_err(|e| format!("GlobalAlloc failed: {e}"))?;
            let ptr = GlobalLock(hmem) as *mut u16;
            if ptr.is_null() {
                let _ = GlobalFree(hmem);
                return Err("GlobalLock failed".to_string());
            }
            std::ptr::copy_nonoverlapping(utf16.as_ptr(), ptr, utf16.len());
            let _ = GlobalUnlock(hmem);
            if SetClipboardData(CF_UNICODETEXT, HANDLE(hmem.0)).is_err() {
                let _ = GlobalFree(hmem);
                return Err("SetClipboardData failed".to_string());
            }
            Ok(())
        })();
        let _ = CloseClipboard();
        res
    }
}

#[cfg(not(windows))]
pub fn write_clipboard_text(_text: &str) -> Result<(), String> {
    Ok(())
}

#[cfg(windows)]
pub fn read_clipboard_text() -> Result<Option<String>, String> {
    use windows::Win32::Foundation::{HGLOBAL, HWND};
    use windows::Win32::System::DataExchange::{CloseClipboard, GetClipboardData, OpenClipboard};
    use windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};

    unsafe {
        if OpenClipboard(HWND::default()).is_err() {
            return Ok(None);
        }
        let res = (|| -> Result<Option<String>, String> {
            let Ok(handle) = GetClipboardData(CF_UNICODETEXT) else {
                return Ok(None);
            };
            if handle.is_invalid() {
                return Ok(None);
            }
            let hglobal = HGLOBAL(handle.0);
            let byte_size = GlobalSize(hglobal);
            if byte_size < 2 {
                return Ok(Some(String::new()));
            }
            let ptr = GlobalLock(hglobal) as *const u16;
            if ptr.is_null() {
                return Ok(None);
            }
            let u16_len = byte_size / 2;
            let slice = std::slice::from_raw_parts(ptr, u16_len);
            let text = decode_utf16_nul(slice);
            let _ = GlobalUnlock(hglobal);
            Ok(Some(text))
        })();
        let _ = CloseClipboard();
        res
    }
}

#[cfg(not(windows))]
pub fn read_clipboard_text() -> Result<Option<String>, String> {
    Ok(None)
}

pub fn copy_secret_and_digest(text: &str) -> Result<String, String> {
    write_clipboard_text(text)?;
    Ok(sha256_hex(text))
}

pub fn clear_clipboard_if_digest_matches(expected_digest: &str) -> Result<bool, String> {
    let current = read_clipboard_text()?;
    if let Some(text) = current {
        if sha256_hex(&text) == expected_digest {
            write_clipboard_text("")?;
            return Ok(true);
        }
        return Ok(false);
    }
    Ok(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utf16_roundtrip_handles_unicode_and_vietnamese() {
        let sample = "Mật khẩu ngân hàng 🔐 123!";
        let encoded = encode_utf16_nul(sample);
        assert_eq!(*encoded.last().unwrap(), 0);
        assert_eq!(decode_utf16_nul(&encoded), sample);
    }
}
