use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::Mutex;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedAccountMetaRecord {
    pub user_id: String,
    pub email: String,
    pub locale: String,
    pub personal_vault_id: String,
    pub keys: serde_json::Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vault: Option<serde_json::Value>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EncryptedCachedEntity {
    pub id: String,
    pub vault_id: String,
    pub entity_kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub item_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent_id: Option<String>,
    pub encrypted_blob: String,
    pub nonce: String,
    pub revision: i64,
    pub sync_seq: i64,
    pub deleted_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EncryptedPendingMutation {
    pub mutation_id: String,
    pub vault_id: String,
    pub entity_kind: String,
    pub entity_id: String,
    pub op: String,
    pub base_revision: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub permanent: Option<bool>,
    pub encrypted_payload: Option<serde_json::Value>,
    pub queued_at: String,
}

#[derive(Debug, Clone)]
pub struct QuickUnlockMeta {
    pub enabled: bool,
    pub wrapped_vault_key_json: Option<String>,
    pub last_master_unlock_at: i64,
    pub failures: u32,
    pub max_days: u32,
}

impl Default for QuickUnlockMeta {
    fn default() -> Self {
        Self {
            enabled: false,
            wrapped_vault_key_json: None,
            last_master_unlock_at: 0,
            failures: 0,
            max_days: 7,
        }
    }
}

pub struct DbState {
    conn: Mutex<Connection>,
}

impl DbState {
    pub fn open(path: &Path) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create DB directory: {e}"))?;
        }
        let conn = Connection::open(path).map_err(|e| format!("Failed to open SQLite DB: {e}"))?;
        Self::from_connection(conn)
    }

    pub fn open_in_memory() -> Result<Self, String> {
        let conn = Connection::open_in_memory()
            .map_err(|e| format!("Failed to open in-memory SQLite DB: {e}"))?;
        Self::from_connection(conn)
    }

    fn from_connection(conn: Connection) -> Result<Self, String> {
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS cached_auth_meta (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                email TEXT NOT NULL,
                locale TEXT NOT NULL,
                personal_vault_id TEXT NOT NULL,
                keys_json TEXT NOT NULL,
                vault_json TEXT,
                updated_at TEXT NOT NULL,
                quick_unlock_wrapped_key TEXT,
                quick_unlock_enabled INTEGER NOT NULL DEFAULT 0,
                last_master_unlock_at INTEGER NOT NULL DEFAULT 0,
                quick_unlock_failures INTEGER NOT NULL DEFAULT 0,
                quick_unlock_max_days INTEGER NOT NULL DEFAULT 7
            );

            CREATE TABLE IF NOT EXISTS cached_entities (
                pk TEXT PRIMARY KEY,
                id TEXT NOT NULL,
                vault_id TEXT NOT NULL,
                entity_kind TEXT NOT NULL,
                item_type TEXT,
                folder_id TEXT,
                parent_id TEXT,
                encrypted_blob TEXT NOT NULL,
                nonce TEXT NOT NULL,
                revision INTEGER NOT NULL,
                sync_seq INTEGER NOT NULL,
                deleted_at TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_cached_entities_vault ON cached_entities (vault_id);

            CREATE TABLE IF NOT EXISTS pending_mutations (
                mutation_id TEXT PRIMARY KEY,
                vault_id TEXT NOT NULL,
                entity_kind TEXT NOT NULL,
                entity_id TEXT NOT NULL,
                op TEXT NOT NULL,
                base_revision INTEGER NOT NULL,
                permanent INTEGER NOT NULL DEFAULT 0,
                encrypted_payload_json TEXT,
                queued_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_pending_mutations_vault ON pending_mutations (vault_id, queued_at);

            CREATE TABLE IF NOT EXISTS local_settings (
                key TEXT PRIMARY KEY,
                value_json TEXT NOT NULL
            );
            ",
        )
        .map_err(|e| format!("Failed to initialize SQLite schema: {e}"))?;

        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    fn entity_pk(vault_id: &str, entity_kind: &str, id: &str) -> String {
        format!("{vault_id}:{entity_kind}:{id}")
    }

    pub fn save_account_meta(&self, meta: &CachedAccountMetaRecord) -> Result<(), String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "DB lock poisoned".to_string())?;
        let keys_json = serde_json::to_string(&meta.keys)
            .map_err(|e| format!("Failed to serialize keys: {e}"))?;
        let vault_json = meta
            .vault
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(|e| format!("Failed to serialize vault: {e}"))?;

        conn.execute(
            "
            INSERT INTO cached_auth_meta (
                id, user_id, email, locale, personal_vault_id, keys_json, vault_json, updated_at
            ) VALUES ('current', ?1, ?2, ?3, ?4, ?5, ?6, ?7)
            ON CONFLICT(id) DO UPDATE SET
                user_id = excluded.user_id,
                email = excluded.email,
                locale = excluded.locale,
                personal_vault_id = excluded.personal_vault_id,
                keys_json = excluded.keys_json,
                vault_json = excluded.vault_json,
                updated_at = excluded.updated_at
            ",
            params![
                meta.user_id,
                meta.email,
                meta.locale,
                meta.personal_vault_id,
                keys_json,
                vault_json,
                meta.updated_at,
            ],
        )
        .map_err(|e| format!("Failed to save account meta: {e}"))?;
        Ok(())
    }

    pub fn load_account_meta(&self) -> Result<Option<CachedAccountMetaRecord>, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "DB lock poisoned".to_string())?;
        let row = conn
            .query_row(
                "SELECT user_id, email, locale, personal_vault_id, keys_json, vault_json, updated_at
                 FROM cached_auth_meta WHERE id = 'current'",
                [],
                |r| {
                    let keys_json: String = r.get(4)?;
                    let vault_json: Option<String> = r.get(5)?;
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        keys_json,
                        vault_json,
                        r.get::<_, String>(6)?,
                    ))
                },
            )
            .optional()
            .map_err(|e| format!("Failed to load account meta: {e}"))?;

        match row {
            None => Ok(None),
            Some((
                user_id,
                email,
                locale,
                personal_vault_id,
                keys_json,
                vault_json,
                updated_at,
            )) => {
                let keys: serde_json::Value = serde_json::from_str(&keys_json)
                    .map_err(|e| format!("Corrupt keys_json in cache: {e}"))?;
                let vault = vault_json
                    .map(|s| serde_json::from_str(&s))
                    .transpose()
                    .map_err(|e| format!("Corrupt vault_json in cache: {e}"))?;
                Ok(Some(CachedAccountMetaRecord {
                    user_id,
                    email,
                    locale,
                    personal_vault_id,
                    keys,
                    vault,
                    updated_at,
                }))
            }
        }
    }

    pub fn save_entities(&self, entities: &[EncryptedCachedEntity]) -> Result<(), String> {
        if entities.is_empty() {
            return Ok(());
        }
        let mut conn = self
            .conn
            .lock()
            .map_err(|_| "DB lock poisoned".to_string())?;
        let tx = conn
            .transaction()
            .map_err(|e| format!("Failed to start entity tx: {e}"))?;
        {
            let mut stmt = tx
                .prepare(
                    "
                    INSERT INTO cached_entities (
                        pk, id, vault_id, entity_kind, item_type, folder_id, parent_id,
                        encrypted_blob, nonce, revision, sync_seq, deleted_at
                    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
                    ON CONFLICT(pk) DO UPDATE SET
                        item_type = excluded.item_type,
                        folder_id = excluded.folder_id,
                        parent_id = excluded.parent_id,
                        encrypted_blob = excluded.encrypted_blob,
                        nonce = excluded.nonce,
                        revision = excluded.revision,
                        sync_seq = excluded.sync_seq,
                        deleted_at = excluded.deleted_at
                    ",
                )
                .map_err(|e| format!("Failed to prepare entity insert: {e}"))?;

            for ent in entities {
                let pk = Self::entity_pk(&ent.vault_id, &ent.entity_kind, &ent.id);
                stmt.execute(params![
                    pk,
                    ent.id,
                    ent.vault_id,
                    ent.entity_kind,
                    ent.item_type,
                    ent.folder_id,
                    ent.parent_id,
                    ent.encrypted_blob,
                    ent.nonce,
                    ent.revision,
                    ent.sync_seq,
                    ent.deleted_at,
                ])
                .map_err(|e| format!("Failed to save entity: {e}"))?;
            }
        }
        tx.commit()
            .map_err(|e| format!("Failed to commit entity tx: {e}"))?;
        Ok(())
    }

    pub fn load_entities(&self, vault_id: &str) -> Result<Vec<EncryptedCachedEntity>, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "DB lock poisoned".to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, vault_id, entity_kind, item_type, folder_id, parent_id,
                        encrypted_blob, nonce, revision, sync_seq, deleted_at
                 FROM cached_entities WHERE vault_id = ?1",
            )
            .map_err(|e| format!("Failed to prepare load_entities: {e}"))?;

        let rows = stmt
            .query_map(params![vault_id], |r| {
                Ok(EncryptedCachedEntity {
                    id: r.get(0)?,
                    vault_id: r.get(1)?,
                    entity_kind: r.get(2)?,
                    item_type: r.get(3)?,
                    folder_id: r.get(4)?,
                    parent_id: r.get(5)?,
                    encrypted_blob: r.get(6)?,
                    nonce: r.get(7)?,
                    revision: r.get(8)?,
                    sync_seq: r.get(9)?,
                    deleted_at: r.get(10)?,
                })
            })
            .map_err(|e| format!("Failed to query entities: {e}"))?;

        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| format!("Failed to read entity row: {e}"))?);
        }
        Ok(out)
    }

    pub fn delete_entity(&self, vault_id: &str, entity_kind: &str, id: &str) -> Result<(), String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "DB lock poisoned".to_string())?;
        let pk = Self::entity_pk(vault_id, entity_kind, id);
        conn.execute("DELETE FROM cached_entities WHERE pk = ?1", params![pk])
            .map_err(|e| format!("Failed to delete entity: {e}"))?;
        Ok(())
    }

    pub fn save_pending_mutation(&self, mut_rec: &EncryptedPendingMutation) -> Result<(), String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "DB lock poisoned".to_string())?;
        let payload_json = mut_rec
            .encrypted_payload
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(|e| format!("Failed to serialize encrypted_payload: {e}"))?;

        conn.execute(
            "
            INSERT INTO pending_mutations (
                mutation_id, vault_id, entity_kind, entity_id, op,
                base_revision, permanent, encrypted_payload_json, queued_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
            ON CONFLICT(mutation_id) DO UPDATE SET
                op = excluded.op,
                base_revision = excluded.base_revision,
                permanent = excluded.permanent,
                encrypted_payload_json = excluded.encrypted_payload_json,
                queued_at = excluded.queued_at
            ",
            params![
                mut_rec.mutation_id,
                mut_rec.vault_id,
                mut_rec.entity_kind,
                mut_rec.entity_id,
                mut_rec.op,
                mut_rec.base_revision,
                if mut_rec.permanent.unwrap_or(false) {
                    1i64
                } else {
                    0i64
                },
                payload_json,
                mut_rec.queued_at,
            ],
        )
        .map_err(|e| format!("Failed to save pending mutation: {e}"))?;
        Ok(())
    }

    pub fn load_pending_mutations(
        &self,
        vault_id: &str,
    ) -> Result<Vec<EncryptedPendingMutation>, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "DB lock poisoned".to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT mutation_id, vault_id, entity_kind, entity_id, op,
                        base_revision, permanent, encrypted_payload_json, queued_at
                 FROM pending_mutations
                 WHERE vault_id = ?1
                 ORDER BY queued_at ASC",
            )
            .map_err(|e| format!("Failed to prepare load_pending_mutations: {e}"))?;

        let rows = stmt
            .query_map(params![vault_id], |r| {
                let permanent_int: i64 = r.get(6)?;
                let payload_str: Option<String> = r.get(7)?;
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, i64>(5)?,
                    permanent_int != 0,
                    payload_str,
                    r.get::<_, String>(8)?,
                ))
            })
            .map_err(|e| format!("Failed to query pending mutations: {e}"))?;

        let mut out = Vec::new();
        for row in rows {
            let (
                mutation_id,
                vault_id,
                entity_kind,
                entity_id,
                op,
                base_revision,
                permanent,
                payload_str,
                queued_at,
            ) = row.map_err(|e| format!("Failed to read pending mutation row: {e}"))?;

            let encrypted_payload = payload_str
                .map(|s| serde_json::from_str(&s))
                .transpose()
                .map_err(|e| format!("Corrupt encrypted_payload_json: {e}"))?;

            out.push(EncryptedPendingMutation {
                mutation_id,
                vault_id,
                entity_kind,
                entity_id,
                op,
                base_revision,
                permanent: if permanent { Some(true) } else { None },
                encrypted_payload,
                queued_at,
            });
        }
        Ok(out)
    }

    pub fn remove_pending_mutation(&self, mutation_id: &str) -> Result<(), String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "DB lock poisoned".to_string())?;
        conn.execute(
            "DELETE FROM pending_mutations WHERE mutation_id = ?1",
            params![mutation_id],
        )
        .map_err(|e| format!("Failed to remove pending mutation: {e}"))?;
        Ok(())
    }

    pub fn replace_pending_mutations(
        &self,
        vault_id: &str,
        mutations: &[EncryptedPendingMutation],
    ) -> Result<(), String> {
        let mut conn = self
            .conn
            .lock()
            .map_err(|_| "DB lock poisoned".to_string())?;
        let tx = conn
            .transaction()
            .map_err(|e| format!("Failed to start pending_mutations tx: {e}"))?;
        tx.execute(
            "DELETE FROM pending_mutations WHERE vault_id = ?1",
            params![vault_id],
        )
        .map_err(|e| format!("Failed to clear pending mutations: {e}"))?;

        {
            let mut stmt = tx
                .prepare(
                    "
                    INSERT INTO pending_mutations (
                        mutation_id, vault_id, entity_kind, entity_id, op,
                        base_revision, permanent, encrypted_payload_json, queued_at
                    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                    ",
                )
                .map_err(|e| format!("Failed to prepare pending mutation insert: {e}"))?;

            for mut_rec in mutations {
                let payload_json = mut_rec
                    .encrypted_payload
                    .as_ref()
                    .map(serde_json::to_string)
                    .transpose()
                    .map_err(|e| format!("Failed to serialize encrypted_payload: {e}"))?;

                stmt.execute(params![
                    mut_rec.mutation_id,
                    mut_rec.vault_id,
                    mut_rec.entity_kind,
                    mut_rec.entity_id,
                    mut_rec.op,
                    mut_rec.base_revision,
                    if mut_rec.permanent.unwrap_or(false) {
                        1i64
                    } else {
                        0i64
                    },
                    payload_json,
                    mut_rec.queued_at,
                ])
                .map_err(|e| format!("Failed to insert pending mutation: {e}"))?;
            }
        }
        tx.commit()
            .map_err(|e| format!("Failed to commit pending_mutations tx: {e}"))?;
        Ok(())
    }

    pub fn save_setting(&self, key: &str, value_json: &str) -> Result<(), String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "DB lock poisoned".to_string())?;
        conn.execute(
            "INSERT INTO local_settings (key, value_json) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
            params![key, value_json],
        )
        .map_err(|e| format!("Failed to save setting: {e}"))?;
        Ok(())
    }

    pub fn load_setting(&self, key: &str) -> Result<Option<String>, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "DB lock poisoned".to_string())?;
        conn.query_row(
            "SELECT value_json FROM local_settings WHERE key = ?1",
            params![key],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| format!("Failed to load setting: {e}"))
    }

    pub fn load_settings_with_prefix(&self, prefix: &str) -> Result<Vec<(String, String)>, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "DB lock poisoned".to_string())?;
        let pattern = format!("{prefix}%");
        let mut stmt = conn
            .prepare("SELECT key, value_json FROM local_settings WHERE key LIKE ?1")
            .map_err(|e| format!("Failed to prepare prefix query: {e}"))?;
        let rows = stmt
            .query_map(params![pattern], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })
            .map_err(|e| format!("Failed to query settings by prefix: {e}"))?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| format!("Row decode failed: {e}"))?);
        }
        Ok(out)
    }

    pub fn clear_vault_data(&self) -> Result<(), String> {
        let mut conn = self
            .conn
            .lock()
            .map_err(|_| "DB lock poisoned".to_string())?;
        let tx = conn
            .transaction()
            .map_err(|e| format!("Failed to start clear_vault_data tx: {e}"))?;
        tx.execute("DELETE FROM cached_entities", [])
            .map_err(|e| format!("Failed to clear cached_entities: {e}"))?;
        tx.execute("DELETE FROM pending_mutations", [])
            .map_err(|e| format!("Failed to clear pending_mutations: {e}"))?;
        tx.commit()
            .map_err(|e| format!("Failed to commit clear_vault_data: {e}"))?;
        Ok(())
    }

    pub fn clear_all(&self) -> Result<(), String> {
        let mut conn = self
            .conn
            .lock()
            .map_err(|_| "DB lock poisoned".to_string())?;
        let tx = conn
            .transaction()
            .map_err(|e| format!("Failed to start clear_all tx: {e}"))?;
        tx.execute("DELETE FROM cached_auth_meta", [])
            .map_err(|e| format!("Failed to clear cached_auth_meta: {e}"))?;
        tx.execute("DELETE FROM cached_entities", [])
            .map_err(|e| format!("Failed to clear cached_entities: {e}"))?;
        tx.execute("DELETE FROM pending_mutations", [])
            .map_err(|e| format!("Failed to clear pending_mutations: {e}"))?;
        tx.execute("DELETE FROM local_settings", [])
            .map_err(|e| format!("Failed to clear local_settings: {e}"))?;
        tx.commit()
            .map_err(|e| format!("Failed to commit clear_all: {e}"))?;
        Ok(())
    }

    pub fn load_quick_unlock_meta(&self) -> Result<QuickUnlockMeta, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "DB lock poisoned".to_string())?;
        let row = conn
            .query_row(
                "SELECT quick_unlock_enabled, quick_unlock_wrapped_key, last_master_unlock_at,
                        quick_unlock_failures, quick_unlock_max_days
                 FROM cached_auth_meta WHERE id = 'current'",
                [],
                |r| {
                    Ok(QuickUnlockMeta {
                        enabled: r.get::<_, i64>(0)? != 0,
                        wrapped_vault_key_json: r.get(1)?,
                        last_master_unlock_at: r.get(2)?,
                        failures: r.get::<_, u32>(3)?,
                        max_days: r.get::<_, u32>(4)?,
                    })
                },
            )
            .optional()
            .map_err(|e| format!("Failed to load quick unlock meta: {e}"))?;

        Ok(row.unwrap_or_default())
    }

    pub fn update_quick_unlock_meta(
        &self,
        enabled: bool,
        wrapped_vault_key_json: Option<&str>,
        last_master_unlock_at: i64,
        failures: u32,
        max_days: u32,
    ) -> Result<(), String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "DB lock poisoned".to_string())?;
        let updated = conn
            .execute(
                "UPDATE cached_auth_meta
                 SET quick_unlock_enabled = ?1,
                     quick_unlock_wrapped_key = ?2,
                     last_master_unlock_at = ?3,
                     quick_unlock_failures = ?4,
                     quick_unlock_max_days = ?5
                 WHERE id = 'current'",
                params![
                    if enabled { 1i64 } else { 0i64 },
                    wrapped_vault_key_json,
                    last_master_unlock_at,
                    failures,
                    max_days,
                ],
            )
            .map_err(|e| format!("Failed to update quick unlock meta: {e}"))?;

        if updated == 0 {
            return Err("No cached account metadata exists to configure quick unlock".to_string());
        }
        Ok(())
    }

    pub fn record_master_unlock_timestamp(&self, now_secs: i64) -> Result<(), String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "DB lock poisoned".to_string())?;
        conn.execute(
            "UPDATE cached_auth_meta
             SET last_master_unlock_at = ?1,
                 quick_unlock_failures = 0
             WHERE id = 'current'",
            params![now_secs],
        )
        .map_err(|e| format!("Failed to record master unlock timestamp: {e}"))?;
        Ok(())
    }

    pub fn set_quick_unlock_failures(&self, failures: u32) -> Result<(), String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "DB lock poisoned".to_string())?;
        conn.execute(
            "UPDATE cached_auth_meta
             SET quick_unlock_failures = ?1
             WHERE id = 'current'",
            params![failures],
        )
        .map_err(|e| format!("Failed to update quick unlock failures: {e}"))?;
        Ok(())
    }

    #[cfg(test)]
    pub fn list_tables(&self) -> Result<Vec<String>, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "DB lock poisoned".to_string())?;
        let mut stmt = conn
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
            .map_err(|e| format!("Failed to list tables: {e}"))?;
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(|e| format!("Failed to read table names: {e}"))?;
        Ok(rows.filter_map(Result::ok).collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::crypto::{encrypt_envelope, random_bytes_32, AeadAlgorithm};

    #[test]
    fn creates_required_four_tables_and_crud_ciphertext_only() {
        let db = DbState::open_in_memory().unwrap();
        let tables = db.list_tables().unwrap();
        for required in [
            "cached_auth_meta",
            "cached_entities",
            "pending_mutations",
            "local_settings",
        ] {
            assert!(
                tables.contains(&required.to_string()),
                "Missing table {required}"
            );
        }

        let meta = CachedAccountMetaRecord {
            user_id: "11111111-1111-4111-8111-111111111111".to_string(),
            email: "alice@example.com".to_string(),
            locale: "en".to_string(),
            personal_vault_id: "22222222-2222-4222-8222-222222222222".to_string(),
            keys: serde_json::json!({ "salt": "abc", "kdfMemoryKiB": 65536 }),
            vault: None,
            updated_at: "2026-12-07T00:00:00Z".to_string(),
        };
        db.save_account_meta(&meta).unwrap();
        let loaded_meta = db.load_account_meta().unwrap().unwrap();
        assert_eq!(loaded_meta.email, "alice@example.com");

        // Encrypt a secret payload so zero plaintext is stored in SQLite
        let vault_key = random_bytes_32();
        let plaintext_secret = r#"{"name":"Sensitive Bank","password":"TopSecretPassword#99"}"#;
        let env = encrypt_envelope(
            plaintext_secret.as_bytes(),
            vault_key.as_bytes(),
            b"vaultkey:item:v1:22222222-2222-4222-8222-222222222222:33333333-3333-4333-8333-333333333333:login",
            AeadAlgorithm::XChaCha20Poly1305,
        )
        .unwrap();

        let entity = EncryptedCachedEntity {
            id: "33333333-3333-4333-8333-333333333333".to_string(),
            vault_id: meta.personal_vault_id.clone(),
            entity_kind: "item".to_string(),
            item_type: Some("login".to_string()),
            folder_id: None,
            parent_id: None,
            encrypted_blob: format!("v1:{}", env.ciphertext),
            nonce: format!("xchacha20poly1305:{}", env.nonce),
            revision: 1,
            sync_seq: 5,
            deleted_at: None,
        };
        db.save_entities(&[entity.clone()]).unwrap();
        let entities = db.load_entities(&meta.personal_vault_id).unwrap();
        assert_eq!(entities.len(), 1);
        assert!(!entities[0].encrypted_blob.contains("Sensitive Bank"));
        assert!(!entities[0].encrypted_blob.contains("TopSecretPassword#99"));

        let mut_env = serde_json::to_value(&env).unwrap();
        let mut_rec = EncryptedPendingMutation {
            mutation_id: "44444444-4444-4444-8444-444444444444".to_string(),
            vault_id: meta.personal_vault_id.clone(),
            entity_kind: "item".to_string(),
            entity_id: entity.id.clone(),
            op: "update".to_string(),
            base_revision: 1,
            permanent: None,
            encrypted_payload: Some(mut_env),
            queued_at: "2026-12-07T00:01:00Z".to_string(),
        };
        db.save_pending_mutation(&mut_rec).unwrap();
        let pending = db.load_pending_mutations(&meta.personal_vault_id).unwrap();
        assert_eq!(pending.len(), 1);

        db.save_setting("user_settings", r#"{"autoLockMinutes":5}"#)
            .unwrap();
        assert_eq!(
            db.load_setting("user_settings").unwrap().as_deref(),
            Some(r#"{"autoLockMinutes":5}"#)
        );

        db.delete_entity(&meta.personal_vault_id, "item", &entity.id)
            .unwrap();
        assert!(db
            .load_entities(&meta.personal_vault_id)
            .unwrap()
            .is_empty());

        db.clear_all().unwrap();
        assert!(db.load_account_meta().unwrap().is_none());
    }

    #[test]
    fn pending_mutations_preserves_fifo_order_on_identical_queued_at() {
        let db = DbState::open_in_memory().unwrap();
        let vault_id = "22222222-2222-4222-8222-222222222222";
        for (mid, op) in [
            ("z-mut-1", "create"),
            ("m-mut-2", "update"),
            ("a-mut-3", "delete"),
        ] {
            db.save_pending_mutation(&EncryptedPendingMutation {
                mutation_id: mid.to_string(),
                vault_id: vault_id.to_string(),
                entity_kind: "item".to_string(),
                entity_id: "33333333-3333-4333-8333-333333333333".to_string(),
                op: op.to_string(),
                base_revision: 1,
                permanent: None,
                encrypted_payload: None,
                queued_at: "2026-12-07T12:00:00.000Z".to_string(),
            })
            .unwrap();
        }
        let loaded = db.load_pending_mutations(vault_id).unwrap();
        let order: Vec<&str> = loaded.iter().map(|m| m.mutation_id.as_str()).collect();
        assert_eq!(order, vec!["z-mut-1", "m-mut-2", "a-mut-3"]);
    }
}
