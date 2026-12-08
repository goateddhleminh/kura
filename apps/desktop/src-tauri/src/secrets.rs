use crate::crypto::{from_base64_url, to_base64_url};
use zeroize::Zeroizing;

pub const KEYRING_SERVICE: &str = "VaultKey";
pub const ENTRY_REFRESH_TOKEN: &str = "refresh_token";
pub const ENTRY_QUICK_UNLOCK_KEY: &str = "quick_unlock_key";

const DPAPI_PREFIX: &str = "vkdpapi1:";
const DPAPI_ENTROPY: &[u8] = b"VaultKey-Windows-DPAPI-v1";

pub trait SecretBackend: Send + Sync {
    fn set_secret(&self, account: &str, value: &str) -> Result<(), String>;
    fn get_secret(&self, account: &str) -> Result<Option<String>, String>;
    fn delete_secret(&self, account: &str) -> Result<(), String>;
}

pub struct WindowsKeyringBackend;

impl SecretBackend for WindowsKeyringBackend {
    fn set_secret(&self, account: &str, value: &str) -> Result<(), String> {
        let entry = keyring::Entry::new(KEYRING_SERVICE, account)
            .map_err(|e| format!("Keyring entry error: {e}"))?;
        entry
            .set_password(value)
            .map_err(|e| format!("Keyring set_password failed: {e}"))
    }

    fn get_secret(&self, account: &str) -> Result<Option<String>, String> {
        let entry = keyring::Entry::new(KEYRING_SERVICE, account)
            .map_err(|e| format!("Keyring entry error: {e}"))?;
        match entry.get_password() {
            Ok(v) => Ok(Some(v)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(format!("Keyring get_password failed: {e}")),
        }
    }

    fn delete_secret(&self, account: &str) -> Result<(), String> {
        let entry = keyring::Entry::new(KEYRING_SERVICE, account)
            .map_err(|e| format!("Keyring entry error: {e}"))?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(format!("Keyring delete_credential failed: {e}")),
        }
    }
}

#[cfg(windows)]
pub fn dpapi_protect(plaintext: &[u8]) -> Result<Vec<u8>, String> {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{
        CryptProtectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let in_blob = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(plaintext.len()).map_err(|_| "Input too large for DPAPI")?,
        pbData: plaintext.as_ptr() as *mut u8,
    };
    let entropy_blob = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(DPAPI_ENTROPY.len()).map_err(|_| "Entropy too large")?,
        pbData: DPAPI_ENTROPY.as_ptr() as *mut u8,
    };
    let mut out_blob = CRYPT_INTEGER_BLOB::default();

    unsafe {
        CryptProtectData(
            &in_blob,
            None,
            Some(&entropy_blob),
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
        .map_err(|e| format!("CryptProtectData failed: {e}"))?;

        let slice = std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize);
        let result = slice.to_vec();
        let _ = LocalFree(HLOCAL(out_blob.pbData as *mut core::ffi::c_void));
        Ok(result)
    }
}

#[cfg(not(windows))]
pub fn dpapi_protect(plaintext: &[u8]) -> Result<Vec<u8>, String> {
    Ok(plaintext.to_vec())
}

#[cfg(windows)]
pub fn dpapi_unprotect(ciphertext: &[u8]) -> Result<Zeroizing<Vec<u8>>, String> {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{
        CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };
    use zeroize::Zeroize;

    let in_blob = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(ciphertext.len()).map_err(|_| "Ciphertext too large for DPAPI")?,
        pbData: ciphertext.as_ptr() as *mut u8,
    };
    let entropy_blob = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(DPAPI_ENTROPY.len()).map_err(|_| "Entropy too large")?,
        pbData: DPAPI_ENTROPY.as_ptr() as *mut u8,
    };
    let mut out_blob = CRYPT_INTEGER_BLOB::default();

    unsafe {
        CryptUnprotectData(
            &in_blob,
            None,
            Some(&entropy_blob),
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
        .map_err(|e| format!("CryptUnprotectData failed: {e}"))?;

        let slice = std::slice::from_raw_parts_mut(out_blob.pbData, out_blob.cbData as usize);
        let result = Zeroizing::new(slice.to_vec());
        slice.zeroize();
        let _ = LocalFree(HLOCAL(out_blob.pbData as *mut core::ffi::c_void));
        Ok(result)
    }
}

#[cfg(not(windows))]
pub fn dpapi_unprotect(ciphertext: &[u8]) -> Result<Zeroizing<Vec<u8>>, String> {
    Ok(Zeroizing::new(ciphertext.to_vec()))
}

pub fn seal_bytes_to_string(plaintext: &[u8]) -> Result<String, String> {
    let sealed = dpapi_protect(plaintext)?;
    Ok(format!("{DPAPI_PREFIX}{}", to_base64_url(&sealed)))
}

pub fn unseal_bytes_from_string(encoded: &str) -> Result<Zeroizing<Vec<u8>>, String> {
    let b64 = encoded
        .strip_prefix(DPAPI_PREFIX)
        .ok_or_else(|| "Invalid DPAPI-sealed secret prefix".to_string())?;
    let raw = from_base64_url(b64)?;
    dpapi_unprotect(&raw)
}

pub struct SecretStore<B: SecretBackend = WindowsKeyringBackend> {
    backend: B,
}

impl Default for SecretStore<WindowsKeyringBackend> {
    fn default() -> Self {
        Self::new(WindowsKeyringBackend)
    }
}

impl<B: SecretBackend> SecretStore<B> {
    pub fn new(backend: B) -> Self {
        Self { backend }
    }

    pub fn save_sealed_secret(&self, account: &str, plaintext: &[u8]) -> Result<(), String> {
        let sealed = seal_bytes_to_string(plaintext)?;
        self.backend.set_secret(account, &sealed)
    }

    pub fn load_sealed_secret(&self, account: &str) -> Result<Option<Zeroizing<Vec<u8>>>, String> {
        match self.backend.get_secret(account)? {
            None => Ok(None),
            Some(encoded) => unseal_bytes_from_string(&encoded).map(Some),
        }
    }

    pub fn delete_secret(&self, account: &str) -> Result<(), String> {
        self.backend.delete_secret(account)
    }

    pub fn save_refresh_token(&self, token: &str) -> Result<(), String> {
        self.save_sealed_secret(ENTRY_REFRESH_TOKEN, token.as_bytes())
    }

    pub fn load_refresh_token(&self) -> Result<Option<String>, String> {
        match self.load_sealed_secret(ENTRY_REFRESH_TOKEN)? {
            None => Ok(None),
            Some(bytes) => String::from_utf8(bytes.to_vec())
                .map(Some)
                .map_err(|_| "Refresh token is not valid UTF-8".to_string()),
        }
    }

    pub fn clear_refresh_token(&self) -> Result<(), String> {
        self.delete_secret(ENTRY_REFRESH_TOKEN)
    }

    pub fn save_quick_unlock_key(&self, key: &[u8]) -> Result<(), String> {
        self.save_sealed_secret(ENTRY_QUICK_UNLOCK_KEY, key)
    }

    pub fn load_quick_unlock_key(&self) -> Result<Option<Zeroizing<Vec<u8>>>, String> {
        self.load_sealed_secret(ENTRY_QUICK_UNLOCK_KEY)
    }

    pub fn clear_quick_unlock_key(&self) -> Result<(), String> {
        self.delete_secret(ENTRY_QUICK_UNLOCK_KEY)
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::sync::Mutex;

    #[derive(Default)]
    pub struct InMemorySecretBackend {
        pub map: Mutex<HashMap<String, String>>,
    }

    impl SecretBackend for InMemorySecretBackend {
        fn set_secret(&self, account: &str, value: &str) -> Result<(), String> {
            self.map
                .lock()
                .unwrap()
                .insert(account.to_string(), value.to_string());
            Ok(())
        }

        fn get_secret(&self, account: &str) -> Result<Option<String>, String> {
            Ok(self.map.lock().unwrap().get(account).cloned())
        }

        fn delete_secret(&self, account: &str) -> Result<(), String> {
            self.map.lock().unwrap().remove(account);
            Ok(())
        }
    }

    #[test]
    fn dpapi_seals_and_unseals_secrets_round_trip() {
        let store = SecretStore::new(InMemorySecretBackend::default());
        let token = "rt_synthetic_device_bound_refresh_token_12345";

        store.save_refresh_token(token).unwrap();

        // Underlying stored value must be DPAPI-sealed, never plaintext
        let raw_stored = store
            .backend
            .get_secret(ENTRY_REFRESH_TOKEN)
            .unwrap()
            .unwrap();
        assert!(raw_stored.starts_with(DPAPI_PREFIX));
        assert!(!raw_stored.contains(token));

        let loaded = store.load_refresh_token().unwrap().unwrap();
        assert_eq!(loaded, token);

        // Tampering with DPAPI ciphertext fails unsealing
        let b64_part = raw_stored.strip_prefix(DPAPI_PREFIX).unwrap();
        let mut raw_bytes = from_base64_url(b64_part).unwrap();
        let mid = raw_bytes.len() / 2;
        raw_bytes[mid] ^= 0xff;
        let tampered = format!("{DPAPI_PREFIX}{}", to_base64_url(&raw_bytes));
        store
            .backend
            .set_secret(ENTRY_REFRESH_TOKEN, &tampered)
            .unwrap();
        assert!(store.load_refresh_token().is_err());

        store.clear_refresh_token().unwrap();
        assert!(store.load_refresh_token().unwrap().is_none());
    }
}
