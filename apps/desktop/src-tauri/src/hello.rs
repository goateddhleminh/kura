use crate::crypto::{
    decrypt_envelope, encrypt_envelope, random_bytes_32, AeadAlgorithm, EncryptedEnvelope,
    SecretKey32, AAD_QUICK_UNLOCK,
};
use crate::db::DbState;
use crate::secrets::{SecretBackend, SecretStore};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};
use zeroize::Zeroizing;

pub const DEFAULT_QUICK_UNLOCK_MAX_DAYS: u32 = 7;
pub const MAX_QUICK_UNLOCK_FAILURES: u32 = 3;

pub fn now_epoch_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| i64::try_from(d.as_secs()).unwrap_or(i64::MAX))
        .unwrap_or(0)
}

pub trait HelloVerifier: Send + Sync {
    fn is_available(&self) -> bool;
    fn request_verification(&self, message: &str) -> Result<bool, String>;
}

pub struct WindowsHelloVerifier;

impl HelloVerifier for WindowsHelloVerifier {
    #[cfg(windows)]
    fn is_available(&self) -> bool {
        use windows::Security::Credentials::UI::{
            UserConsentVerifier, UserConsentVerifierAvailability,
        };
        let Ok(op) = UserConsentVerifier::CheckAvailabilityAsync() else {
            return false;
        };
        let Ok(avail) = op.get() else {
            return false;
        };
        avail == UserConsentVerifierAvailability::Available
    }

    #[cfg(not(windows))]
    fn is_available(&self) -> bool {
        false
    }

    #[cfg(windows)]
    fn request_verification(&self, message: &str) -> Result<bool, String> {
        use windows::core::HSTRING;
        use windows::Security::Credentials::UI::{
            UserConsentVerificationResult, UserConsentVerifier,
        };

        let prompt = HSTRING::from(message);
        let op = UserConsentVerifier::RequestVerificationAsync(&prompt)
            .map_err(|e| format!("Windows Hello prompt failed: {e}"))?;
        let res = op
            .get()
            .map_err(|e| format!("Windows Hello verification failed: {e}"))?;
        Ok(res == UserConsentVerificationResult::Verified)
    }

    #[cfg(not(windows))]
    fn request_verification(&self, _message: &str) -> Result<bool, String> {
        Err("Windows Hello is only supported on Windows".to_string())
    }
}

pub struct HelloState {
    /// Enforces "require master password after app restart":
    /// always false on cold launch until user unlocks with Master Password or Recovery Key.
    pub master_unlocked_in_current_process: AtomicBool,
}

impl Default for HelloState {
    fn default() -> Self {
        Self {
            master_unlocked_in_current_process: AtomicBool::new(false),
        }
    }
}

impl HelloState {
    pub fn mark_master_unlocked(&self, db: &DbState, now_secs: i64) -> Result<(), String> {
        self.master_unlocked_in_current_process
            .store(true, Ordering::SeqCst);
        db.record_master_unlock_timestamp(now_secs)
    }

    pub fn is_master_unlocked_in_process(&self) -> bool {
        self.master_unlocked_in_current_process
            .load(Ordering::SeqCst)
    }

    pub fn is_quick_unlock_allowed_now(&self, db: &DbState, now_secs: i64) -> Result<bool, String> {
        if !self.is_master_unlocked_in_process() {
            return Ok(false);
        }
        let meta = db.load_quick_unlock_meta()?;
        if !meta.enabled || meta.wrapped_vault_key_json.is_none() {
            return Ok(false);
        }
        if meta.failures >= MAX_QUICK_UNLOCK_FAILURES {
            return Ok(false);
        }
        if meta.max_days == 0
            || meta.last_master_unlock_at <= 0
            || now_secs < meta.last_master_unlock_at
        {
            return Ok(false);
        }
        let max_age_secs = i64::from(meta.max_days).saturating_mul(86_400);
        Ok((now_secs - meta.last_master_unlock_at) <= max_age_secs)
    }

    pub fn enable_quick_unlock<B: SecretBackend>(
        &self,
        db: &DbState,
        secrets: &SecretStore<B>,
        vault_key: &[u8],
        now_secs: i64,
    ) -> Result<(), String> {
        let vk = SecretKey32::from_slice(vault_key)?;
        let quick_key = random_bytes_32();
        let envelope = encrypt_envelope(
            vk.as_bytes(),
            quick_key.as_bytes(),
            AAD_QUICK_UNLOCK,
            AeadAlgorithm::XChaCha20Poly1305,
        )?;
        let envelope_json = serde_json::to_string(&envelope)
            .map_err(|e| format!("Failed to serialize quick-unlock envelope: {e}"))?;

        secrets.save_quick_unlock_key(quick_key.as_bytes())?;
        db.update_quick_unlock_meta(
            true,
            Some(&envelope_json),
            now_secs,
            0,
            DEFAULT_QUICK_UNLOCK_MAX_DAYS,
        )?;
        self.master_unlocked_in_current_process
            .store(true, Ordering::SeqCst);
        Ok(())
    }

    pub fn disable_quick_unlock<B: SecretBackend>(
        &self,
        db: &DbState,
        secrets: &SecretStore<B>,
    ) -> Result<(), String> {
        secrets.clear_quick_unlock_key()?;
        let meta = db.load_quick_unlock_meta()?;
        if db.load_account_meta()?.is_some() {
            db.update_quick_unlock_meta(false, None, meta.last_master_unlock_at, 0, meta.max_days)?;
        }
        Ok(())
    }

    pub fn quick_unlock<B: SecretBackend, V: HelloVerifier>(
        &self,
        db: &DbState,
        secrets: &SecretStore<B>,
        verifier: &V,
        prompt: &str,
        now_secs: i64,
    ) -> Result<Zeroizing<Vec<u8>>, String> {
        if !self.is_quick_unlock_allowed_now(db, now_secs)? {
            return Err(
                "Master password required (cold start, expired window, or failure limit reached)"
                    .to_string(),
            );
        }

        let meta = db.load_quick_unlock_meta()?;
        let wrapped_json = meta
            .wrapped_vault_key_json
            .ok_or_else(|| "Quick unlock key is not configured".to_string())?;
        let envelope: EncryptedEnvelope = serde_json::from_str(&wrapped_json)
            .map_err(|e| format!("Corrupt quick-unlock envelope: {e}"))?;

        let verified = match verifier.request_verification(prompt) {
            Ok(v) => v,
            Err(err) => {
                let next_failures = meta.failures.saturating_add(1);
                let _ = db.set_quick_unlock_failures(next_failures);
                return Err(err);
            }
        };

        if !verified {
            let next_failures = meta.failures.saturating_add(1);
            db.set_quick_unlock_failures(next_failures)?;
            return Err("Windows Hello verification did not succeed".to_string());
        }

        let quick_key_bytes = secrets
            .load_quick_unlock_key()?
            .ok_or_else(|| "QuickUnlockKey missing from Windows Credential Manager".to_string())?;
        let quick_key = SecretKey32::from_slice(&quick_key_bytes)?;
        let vault_key = decrypt_envelope(&envelope, quick_key.as_bytes(), AAD_QUICK_UNLOCK)?;

        db.set_quick_unlock_failures(0)?;
        Ok(vault_key)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::CachedAccountMetaRecord;
    use crate::secrets::tests::InMemorySecretBackend;
    use std::sync::atomic::AtomicBool;

    struct MockHelloVerifier {
        available: bool,
        should_verify: AtomicBool,
    }

    impl HelloVerifier for MockHelloVerifier {
        fn is_available(&self) -> bool {
            self.available
        }

        fn request_verification(&self, _message: &str) -> Result<bool, String> {
            Ok(self.should_verify.load(Ordering::SeqCst))
        }
    }

    fn seed_account(db: &DbState) {
        db.save_account_meta(&CachedAccountMetaRecord {
            user_id: "11111111-1111-4111-8111-111111111111".to_string(),
            email: "alice@example.com".to_string(),
            locale: "en".to_string(),
            personal_vault_id: "22222222-2222-4222-8222-222222222222".to_string(),
            keys: serde_json::json!({"salt":"s"}),
            vault: None,
            updated_at: "2026-12-07T00:00:00Z".to_string(),
        })
        .unwrap();
    }

    #[test]
    fn enforces_cold_restart_n_day_expiry_and_three_failure_limit() {
        let db = DbState::open_in_memory().unwrap();
        seed_account(&db);
        let secrets = SecretStore::new(InMemorySecretBackend::default());
        let verifier = MockHelloVerifier {
            available: true,
            should_verify: AtomicBool::new(true),
        };
        let hello = HelloState::default();
        let t0 = 1_765_000_000i64;
        let vault_key = random_bytes_32();

        // 1. Cold launch requires master password initially
        assert!(!hello.is_quick_unlock_allowed_now(&db, t0).unwrap());

        // 2. Enable quick unlock after master unlock
        hello
            .enable_quick_unlock(&db, &secrets, vault_key.as_bytes(), t0)
            .unwrap();
        assert!(hello.is_quick_unlock_allowed_now(&db, t0 + 60).unwrap());

        // 3. Quick unlock within same process & within 7 days succeeds and returns exact VaultKey
        let unwrapped = hello
            .quick_unlock(&db, &secrets, &verifier, "Unlock VaultKey", t0 + 3600)
            .unwrap();
        assert_eq!(&*unwrapped, vault_key.as_bytes());

        // 4. Cold restart (fresh HelloState with master_unlocked_in_current_process = false) MUST require Master Password!
        let restarted_hello = HelloState::default();
        assert!(!restarted_hello
            .is_quick_unlock_allowed_now(&db, t0 + 120)
            .unwrap());
        assert!(restarted_hello
            .quick_unlock(&db, &secrets, &verifier, "Unlock VaultKey", t0 + 120)
            .is_err());

        // 5. After master password unlock in restarted process, quick unlock works again
        restarted_hello.mark_master_unlocked(&db, t0 + 120).unwrap();
        assert!(restarted_hello
            .is_quick_unlock_allowed_now(&db, t0 + 240)
            .unwrap());

        // 6. After > 7 days without master unlock, quick unlock is rejected
        let after_8_days = t0 + 120 + (8 * 86_400);
        assert!(!restarted_hello
            .is_quick_unlock_allowed_now(&db, after_8_days)
            .unwrap());
        assert!(restarted_hello
            .quick_unlock(&db, &secrets, &verifier, "Unlock VaultKey", after_8_days)
            .is_err());

        // 7. 3 consecutive Windows Hello failures disable quick unlock until master unlock
        restarted_hello
            .mark_master_unlocked(&db, t0 + 1000)
            .unwrap();
        verifier.should_verify.store(false, Ordering::SeqCst);
        for _ in 0..MAX_QUICK_UNLOCK_FAILURES {
            assert!(restarted_hello
                .quick_unlock(&db, &secrets, &verifier, "Unlock", t0 + 1010)
                .is_err());
        }
        // Even if verifier starts succeeding again, 3 failures blocks quick unlock!
        verifier.should_verify.store(true, Ordering::SeqCst);
        assert!(!restarted_hello
            .is_quick_unlock_allowed_now(&db, t0 + 1020)
            .unwrap());
        assert!(restarted_hello
            .quick_unlock(&db, &secrets, &verifier, "Unlock", t0 + 1020)
            .is_err());

        // Master unlock resets failure count
        restarted_hello
            .mark_master_unlocked(&db, t0 + 1030)
            .unwrap();
        assert!(restarted_hello
            .is_quick_unlock_allowed_now(&db, t0 + 1031)
            .unwrap());

        // Disable cleans up both SQLite and Credential Manager secret
        restarted_hello.disable_quick_unlock(&db, &secrets).unwrap();
        assert!(!db.load_quick_unlock_meta().unwrap().enabled);
        assert!(secrets.load_quick_unlock_key().unwrap().is_none());
    }

    #[test]
    fn rejects_quick_unlock_when_max_days_is_zero() {
        let db = DbState::open_in_memory().unwrap();
        seed_account(&db);
        let secrets = SecretStore::new(InMemorySecretBackend::default());
        let hello = HelloState::default();
        let t0 = 1_765_000_000i64;
        let vault_key = random_bytes_32();

        hello
            .enable_quick_unlock(&db, &secrets, vault_key.as_bytes(), t0)
            .unwrap();
        let meta = db.load_quick_unlock_meta().unwrap();
        db.update_quick_unlock_meta(true, meta.wrapped_vault_key_json.as_deref(), t0, 0, 0)
            .unwrap();

        assert!(
            !hello.is_quick_unlock_allowed_now(&db, t0 + 60).unwrap(),
            "quick_unlock_max_days = 0 must disallow quick unlock rather than clamping to 1 day"
        );
    }
}
