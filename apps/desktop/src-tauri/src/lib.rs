pub mod clipboard;
pub mod crypto;
pub mod db;
pub mod favicon;
pub mod hello;
pub mod secrets;
pub mod session;
pub mod window_sec;

use crate::db::{
    CachedAccountMetaRecord, DbState, EncryptedCachedEntity, EncryptedPendingMutation,
};
use crate::hello::{now_epoch_secs, HelloState, HelloVerifier, WindowsHelloVerifier};
use crate::secrets::{SecretStore, WindowsKeyringBackend};
use crate::window_sec::WindowSecurityState;
use tauri::{AppHandle, Manager, State, WebviewWindow};
use zeroize::Zeroizing;

#[tauri::command]
fn db_save_account_meta(
    db: State<'_, DbState>,
    meta: CachedAccountMetaRecord,
) -> Result<(), String> {
    db.save_account_meta(&meta)
}

#[tauri::command]
fn db_load_account_meta(db: State<'_, DbState>) -> Result<Option<CachedAccountMetaRecord>, String> {
    db.load_account_meta()
}

#[tauri::command]
fn db_save_entities(
    db: State<'_, DbState>,
    entities: Vec<EncryptedCachedEntity>,
) -> Result<(), String> {
    db.save_entities(&entities)
}

#[tauri::command]
fn db_load_entities(
    db: State<'_, DbState>,
    vault_id: String,
) -> Result<Vec<EncryptedCachedEntity>, String> {
    db.load_entities(&vault_id)
}

#[tauri::command]
fn db_delete_entity(
    db: State<'_, DbState>,
    vault_id: String,
    entity_kind: String,
    id: String,
) -> Result<(), String> {
    db.delete_entity(&vault_id, &entity_kind, &id)
}

#[tauri::command]
fn db_save_pending_mutation(
    db: State<'_, DbState>,
    mutation: EncryptedPendingMutation,
) -> Result<(), String> {
    db.save_pending_mutation(&mutation)
}

#[tauri::command]
fn db_load_pending_mutations(
    db: State<'_, DbState>,
    vault_id: String,
) -> Result<Vec<EncryptedPendingMutation>, String> {
    db.load_pending_mutations(&vault_id)
}

#[tauri::command]
fn db_remove_pending_mutation(db: State<'_, DbState>, mutation_id: String) -> Result<(), String> {
    db.remove_pending_mutation(&mutation_id)
}

#[tauri::command]
fn db_replace_pending_mutations(
    db: State<'_, DbState>,
    vault_id: String,
    mutations: Vec<EncryptedPendingMutation>,
) -> Result<(), String> {
    db.replace_pending_mutations(&vault_id, &mutations)
}

#[tauri::command]
fn db_save_setting(db: State<'_, DbState>, key: String, value_json: String) -> Result<(), String> {
    db.save_setting(&key, &value_json)
}

#[tauri::command]
fn db_load_setting(db: State<'_, DbState>, key: String) -> Result<Option<String>, String> {
    db.load_setting(&key)
}

#[tauri::command]
fn db_clear_vault_data(db: State<'_, DbState>) -> Result<(), String> {
    db.clear_vault_data()
}

#[tauri::command]
fn db_clear_all(
    db: State<'_, DbState>,
    secrets: State<'_, SecretStore<WindowsKeyringBackend>>,
    hello: State<'_, HelloState>,
) -> Result<(), String> {
    let _ = secrets.clear_refresh_token();
    let _ = hello.disable_quick_unlock(&db, &secrets);
    db.clear_all()
}

#[tauri::command]
fn secret_save_refresh_token(
    secrets: State<'_, SecretStore<WindowsKeyringBackend>>,
    token: String,
) -> Result<(), String> {
    secrets.save_refresh_token(&token)
}

#[tauri::command]
fn secret_load_refresh_token(
    secrets: State<'_, SecretStore<WindowsKeyringBackend>>,
) -> Result<Option<String>, String> {
    secrets.load_refresh_token()
}

#[tauri::command]
fn secret_clear_refresh_token(
    secrets: State<'_, SecretStore<WindowsKeyringBackend>>,
) -> Result<(), String> {
    secrets.clear_refresh_token()
}

#[tauri::command]
fn hello_is_available() -> bool {
    WindowsHelloVerifier.is_available()
}

#[tauri::command]
fn hello_is_enabled(db: State<'_, DbState>) -> Result<bool, String> {
    Ok(db.load_quick_unlock_meta()?.enabled)
}

#[tauri::command]
fn hello_requires_master_password(
    db: State<'_, DbState>,
    hello: State<'_, HelloState>,
) -> Result<bool, String> {
    let allowed = hello.is_quick_unlock_allowed_now(&db, now_epoch_secs())?;
    Ok(!allowed)
}

#[tauri::command]
fn hello_mark_master_unlocked(
    db: State<'_, DbState>,
    hello: State<'_, HelloState>,
) -> Result<(), String> {
    hello.mark_master_unlocked(&db, now_epoch_secs())
}

#[tauri::command]
fn hello_enable_quick_unlock(
    db: State<'_, DbState>,
    secrets: State<'_, SecretStore<WindowsKeyringBackend>>,
    hello: State<'_, HelloState>,
    vault_key: Vec<u8>,
) -> Result<(), String> {
    let vk = Zeroizing::new(vault_key);
    hello.enable_quick_unlock(&db, &secrets, &vk, now_epoch_secs())
}

#[tauri::command]
fn hello_disable_quick_unlock(
    db: State<'_, DbState>,
    secrets: State<'_, SecretStore<WindowsKeyringBackend>>,
    hello: State<'_, HelloState>,
) -> Result<(), String> {
    hello.disable_quick_unlock(&db, &secrets)
}

#[tauri::command]
fn hello_quick_unlock(
    db: State<'_, DbState>,
    secrets: State<'_, SecretStore<WindowsKeyringBackend>>,
    hello: State<'_, HelloState>,
    prompt: Option<String>,
) -> Result<Vec<u8>, String> {
    let prompt_text = prompt.unwrap_or_else(|| "Unlock your VaultKey vault".to_string());
    let vk = hello.quick_unlock(
        &db,
        &secrets,
        &WindowsHelloVerifier,
        &prompt_text,
        now_epoch_secs(),
    )?;
    Ok(vk.to_vec())
}

#[tauri::command]
fn window_set_screen_capture_protection(
    window: WebviewWindow,
    win_sec: State<'_, WindowSecurityState>,
    enabled: bool,
) -> Result<(), String> {
    win_sec.set_enabled(&window, enabled)
}

#[tauri::command]
fn window_get_screen_capture_protection(win_sec: State<'_, WindowSecurityState>) -> bool {
    win_sec.is_enabled()
}

#[tauri::command]
fn window_minimize(window: WebviewWindow) -> Result<(), String> {
    window.minimize().map_err(|e| e.to_string())
}

#[tauri::command]
fn window_toggle_maximize(window: WebviewWindow) -> Result<(), String> {
    if window.is_maximized().unwrap_or(false) {
        window.unmaximize().map_err(|e| e.to_string())
    } else {
        window.maximize().map_err(|e| e.to_string())
    }
}

#[tauri::command]
fn window_close(window: WebviewWindow) -> Result<(), String> {
    window.close().map_err(|e| e.to_string())
}

#[tauri::command]
fn window_start_dragging(window: WebviewWindow) -> Result<(), String> {
    window.start_dragging().map_err(|e| e.to_string())
}

#[tauri::command]
fn favicon_load_all(
    db: State<'_, DbState>,
) -> Result<std::collections::HashMap<String, String>, String> {
    favicon::load_all_cached_favicons(&db)
}

#[tauri::command]
async fn favicon_fetch_permanent(
    db: State<'_, DbState>,
    domain: String,
) -> Result<Option<String>, String> {
    favicon::fetch_and_persist_favicon(&db, &domain).await
}

#[tauri::command]
fn clipboard_copy_secret(text: String) -> Result<String, String> {
    clipboard::copy_secret_and_digest(&text)
}

#[tauri::command]
fn clipboard_clear_if_unchanged(expected_digest: String) -> Result<bool, String> {
    clipboard::clear_clipboard_if_digest_matches(&expected_digest)
}

#[tauri::command]
fn get_device_info() -> serde_json::Value {
    let hostname = std::env::var("COMPUTERNAME").unwrap_or_else(|_| "Windows Desktop".to_string());
    serde_json::json!({
        "deviceName": format!("VaultKey Desktop ({hostname})"),
        "platformName": std::env::consts::OS,
    })
}

fn portable_data_dir_from_exe_dir(exe_dir: &std::path::Path) -> Option<std::path::PathBuf> {
    if exe_dir.join(".portable").exists() {
        Some(exe_dir.join("data"))
    } else {
        None
    }
}

fn active_portable_data_dir() -> Option<std::path::PathBuf> {
    std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().and_then(portable_data_dir_from_exe_dir))
}

fn configure_portable_webview_env() {
    if let Some(portable_data) = active_portable_data_dir() {
        if std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").is_none() {
            let webview_dir = portable_data.join("webview2");
            let _ = std::fs::create_dir_all(&webview_dir);
            std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", &webview_dir);
        }
    }
}

fn setup_app(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let data_dir = match active_portable_data_dir() {
        Some(dir) => {
            std::fs::create_dir_all(&dir)?;
            dir
        }
        None => app.path().app_local_data_dir()?,
    };
    let db_path = data_dir.join("vaultkey-cache.db");
    let db_state = DbState::open(&db_path).map_err(|e| format!("DB init failed: {e}"))?;

    app.manage(db_state);
    app.manage(SecretStore::default());
    app.manage(HelloState::default());
    app.manage(WindowSecurityState::default());

    // Devtools strictly disabled in release builds
    #[cfg(debug_assertions)]
    {
        if let Some(win) = app.get_webview_window("main") {
            let _ = win;
        }
    }

    session::start_session_monitor(app.clone());
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    configure_portable_webview_env();

    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| setup_app(app.handle()))
        .invoke_handler(tauri::generate_handler![
            db_save_account_meta,
            db_load_account_meta,
            db_save_entities,
            db_load_entities,
            db_delete_entity,
            db_save_pending_mutation,
            db_load_pending_mutations,
            db_remove_pending_mutation,
            db_replace_pending_mutations,
            db_save_setting,
            db_load_setting,
            db_clear_vault_data,
            db_clear_all,
            secret_save_refresh_token,
            secret_load_refresh_token,
            secret_clear_refresh_token,
            hello_is_available,
            hello_is_enabled,
            hello_requires_master_password,
            hello_mark_master_unlocked,
            hello_enable_quick_unlock,
            hello_disable_quick_unlock,
            hello_quick_unlock,
            window_set_screen_capture_protection,
            window_get_screen_capture_protection,
            window_minimize,
            window_toggle_maximize,
            window_close,
            window_start_dragging,
            favicon_load_all,
            favicon_fetch_permanent,
            clipboard_copy_secret,
            clipboard_clear_if_unchanged,
            get_device_info,
        ])
        .run(tauri::generate_context!())
        .expect("error while running VaultKey Desktop");
}

#[cfg(test)]
mod portable_tests {
    use super::portable_data_dir_from_exe_dir;

    #[test]
    fn resolves_portable_data_dir_only_when_marker_exists() {
        let base = std::env::temp_dir().join(format!(
            "vaultkey-portable-test-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).expect("create temp test dir");

        assert!(portable_data_dir_from_exe_dir(&base).is_none());

        std::fs::write(base.join(".portable"), b"portable\n").expect("write marker");
        assert_eq!(
            portable_data_dir_from_exe_dir(&base),
            Some(base.join("data"))
        );

        let _ = std::fs::remove_dir_all(&base);
    }
}
