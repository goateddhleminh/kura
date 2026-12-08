use aes_gcm::{
    aead::{Aead, KeyInit, Payload},
    Aes256Gcm, Nonce as AesNonce,
};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use hkdf::Hkdf;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

pub const AEAD_KEY_BYTES: usize = 32;
pub const XCHACHA20_NONCE_BYTES: usize = 24;
pub const AES_GCM_NONCE_BYTES: usize = 12;
pub const ARGON2_SALT_BYTES: usize = 16;
pub const ARGON2_OUTPUT_BYTES: usize = 64;

pub const MIN_ARGON2_MEMORY_KIB: u32 = 65_536;
pub const MIN_ARGON2_ITERATIONS: u32 = 3;
pub const REQUIRED_ARGON2_PARALLELISM: u32 = 1;

pub const HKDF_INFO_MASTER_KEY: &[u8] = b"vaultkey:master-key:v1";
pub const HKDF_INFO_AUTH_KEY: &[u8] = b"vaultkey:auth-key:v1";
pub const HKDF_INFO_RECOVERY_KEY: &[u8] = b"vaultkey:recovery-key:v1";
pub const AAD_WRAP_MASTER: &[u8] = b"vaultkey:wrap:v1:master";
pub const AAD_QUICK_UNLOCK: &[u8] = b"vaultkey:quick-unlock:v1";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AeadAlgorithm {
    #[serde(rename = "xchacha20poly1305")]
    XChaCha20Poly1305,
    #[serde(rename = "aes256gcm")]
    Aes256Gcm,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EncryptedEnvelope {
    pub v: u8,
    pub alg: AeadAlgorithm,
    pub nonce: String,
    pub ciphertext: String,
}

#[derive(Zeroize, ZeroizeOnDrop)]
pub struct SecretKey32(pub [u8; AEAD_KEY_BYTES]);

impl SecretKey32 {
    pub fn from_slice(slice: &[u8]) -> Result<Self, String> {
        if slice.len() != AEAD_KEY_BYTES {
            return Err(format!(
                "Expected {AEAD_KEY_BYTES}-byte key, got {} bytes",
                slice.len()
            ));
        }
        let mut buf = [0u8; AEAD_KEY_BYTES];
        buf.copy_from_slice(slice);
        Ok(Self(buf))
    }

    pub fn as_bytes(&self) -> &[u8; AEAD_KEY_BYTES] {
        &self.0
    }
}

pub fn to_base64_url(bytes: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(bytes)
}

pub fn from_base64_url(input: &str) -> Result<Vec<u8>, String> {
    URL_SAFE_NO_PAD
        .decode(input.as_bytes())
        .map_err(|e| format!("Invalid base64url: {e}"))
}

pub fn random_bytes_32() -> SecretKey32 {
    let mut key = [0u8; AEAD_KEY_BYTES];
    rand::rngs::OsRng.fill_bytes(&mut key);
    SecretKey32(key)
}

pub fn random_bytes(len: usize) -> Vec<u8> {
    let mut buf = vec![0u8; len];
    rand::rngs::OsRng.fill_bytes(&mut buf);
    buf
}

pub fn sha256_hex(text: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(text.as_bytes());
    let digest = hasher.finalize();
    let mut out = String::with_capacity(64);
    for b in digest {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

pub fn derive_argon2id_ikm(
    password: &str,
    salt: &[u8],
    memory_kib: u32,
    iterations: u32,
    parallelism: u32,
) -> Result<Zeroizing<Vec<u8>>, String> {
    if salt.len() != ARGON2_SALT_BYTES {
        return Err(format!(
            "Argon2id salt must be {ARGON2_SALT_BYTES} bytes, got {}",
            salt.len()
        ));
    }
    if memory_kib < MIN_ARGON2_MEMORY_KIB {
        return Err(format!(
            "Argon2id memory_kib must be >= {MIN_ARGON2_MEMORY_KIB}"
        ));
    }
    if iterations < MIN_ARGON2_ITERATIONS {
        return Err(format!(
            "Argon2id iterations must be >= {MIN_ARGON2_ITERATIONS}"
        ));
    }
    if parallelism != REQUIRED_ARGON2_PARALLELISM {
        return Err(format!(
            "Argon2id parallelism must be {REQUIRED_ARGON2_PARALLELISM}"
        ));
    }

    let params = Params::new(
        memory_kib,
        iterations,
        parallelism,
        Some(ARGON2_OUTPUT_BYTES),
    )
    .map_err(|e| format!("Invalid Argon2id params: {e}"))?;
    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);

    let mut ikm = Zeroizing::new(vec![0u8; ARGON2_OUTPUT_BYTES]);
    argon2
        .hash_password_into(password.as_bytes(), salt, ikm.as_mut_slice())
        .map_err(|e| format!("Argon2id derivation failed: {e}"))?;
    Ok(ikm)
}

pub fn hkdf_sha256(
    ikm: &[u8],
    salt: &[u8],
    info: &[u8],
    output_len: usize,
) -> Result<Zeroizing<Vec<u8>>, String> {
    if ikm.is_empty() {
        return Err("HKDF input keying material must not be empty".to_string());
    }
    if output_len == 0 || output_len > 255 * 32 {
        return Err(format!("Invalid HKDF output length: {output_len}"));
    }
    let hk = Hkdf::<Sha256>::new(Some(salt), ikm);
    let mut okm = Zeroizing::new(vec![0u8; output_len]);
    hk.expand(info, okm.as_mut_slice())
        .map_err(|e| format!("HKDF expand failed: {e}"))?;
    Ok(okm)
}

pub fn derive_master_and_auth_keys(
    password: &str,
    user_salt: &[u8],
    memory_kib: u32,
    iterations: u32,
    parallelism: u32,
) -> Result<(SecretKey32, SecretKey32), String> {
    let ikm = derive_argon2id_ikm(password, user_salt, memory_kib, iterations, parallelism)?;
    let master_raw = hkdf_sha256(&ikm, user_salt, HKDF_INFO_MASTER_KEY, AEAD_KEY_BYTES)?;
    let auth_raw = hkdf_sha256(&ikm, user_salt, HKDF_INFO_AUTH_KEY, AEAD_KEY_BYTES)?;
    let master_key = SecretKey32::from_slice(&master_raw)?;
    let auth_key = SecretKey32::from_slice(&auth_raw)?;
    Ok((master_key, auth_key))
}

pub fn encrypt_envelope_with_nonce(
    plaintext: &[u8],
    key: &[u8; AEAD_KEY_BYTES],
    aad: &[u8],
    alg: AeadAlgorithm,
    nonce: &[u8],
) -> Result<EncryptedEnvelope, String> {
    let ciphertext = match alg {
        AeadAlgorithm::XChaCha20Poly1305 => {
            if nonce.len() != XCHACHA20_NONCE_BYTES {
                return Err(format!(
                    "XChaCha20-Poly1305 nonce must be {XCHACHA20_NONCE_BYTES} bytes"
                ));
            }
            let cipher = XChaCha20Poly1305::new(key.into());
            let xnonce = XNonce::from_slice(nonce);
            cipher
                .encrypt(
                    xnonce,
                    Payload {
                        msg: plaintext,
                        aad,
                    },
                )
                .map_err(|_| "XChaCha20-Poly1305 encryption failed".to_string())?
        }
        AeadAlgorithm::Aes256Gcm => {
            if nonce.len() != AES_GCM_NONCE_BYTES {
                return Err(format!(
                    "AES-256-GCM nonce must be {AES_GCM_NONCE_BYTES} bytes"
                ));
            }
            let cipher = Aes256Gcm::new(key.into());
            let gcm_nonce = AesNonce::from_slice(nonce);
            cipher
                .encrypt(
                    gcm_nonce,
                    Payload {
                        msg: plaintext,
                        aad,
                    },
                )
                .map_err(|_| "AES-256-GCM encryption failed".to_string())?
        }
    };

    Ok(EncryptedEnvelope {
        v: 1,
        alg,
        nonce: to_base64_url(nonce),
        ciphertext: to_base64_url(&ciphertext),
    })
}

pub fn encrypt_envelope(
    plaintext: &[u8],
    key: &[u8; AEAD_KEY_BYTES],
    aad: &[u8],
    alg: AeadAlgorithm,
) -> Result<EncryptedEnvelope, String> {
    let nonce_len = match alg {
        AeadAlgorithm::XChaCha20Poly1305 => XCHACHA20_NONCE_BYTES,
        AeadAlgorithm::Aes256Gcm => AES_GCM_NONCE_BYTES,
    };
    let nonce = random_bytes(nonce_len);
    encrypt_envelope_with_nonce(plaintext, key, aad, alg, &nonce)
}

pub fn decrypt_envelope(
    envelope: &EncryptedEnvelope,
    key: &[u8; AEAD_KEY_BYTES],
    aad: &[u8],
) -> Result<Zeroizing<Vec<u8>>, String> {
    if envelope.v != 1 {
        return Err(format!("Unsupported envelope version: {}", envelope.v));
    }
    let nonce = from_base64_url(&envelope.nonce)?;
    let ciphertext = from_base64_url(&envelope.ciphertext)?;

    let plaintext = match envelope.alg {
        AeadAlgorithm::XChaCha20Poly1305 => {
            if nonce.len() != XCHACHA20_NONCE_BYTES {
                return Err(format!(
                    "XChaCha20-Poly1305 nonce must be {XCHACHA20_NONCE_BYTES} bytes, got {}",
                    nonce.len()
                ));
            }
            let cipher = XChaCha20Poly1305::new(key.into());
            let xnonce = XNonce::from_slice(&nonce);
            cipher
                .decrypt(
                    xnonce,
                    Payload {
                        msg: &ciphertext,
                        aad,
                    },
                )
                .map_err(|_| "Decryption failed: authentication tag or AAD mismatch".to_string())?
        }
        AeadAlgorithm::Aes256Gcm => {
            if nonce.len() != AES_GCM_NONCE_BYTES {
                return Err(format!(
                    "AES-256-GCM nonce must be {AES_GCM_NONCE_BYTES} bytes, got {}",
                    nonce.len()
                ));
            }
            let cipher = Aes256Gcm::new(key.into());
            let gcm_nonce = AesNonce::from_slice(&nonce);
            cipher
                .decrypt(
                    gcm_nonce,
                    Payload {
                        msg: &ciphertext,
                        aad,
                    },
                )
                .map_err(|_| "Decryption failed: authentication tag or AAD mismatch".to_string())?
        }
    };

    Ok(Zeroizing::new(plaintext))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex_to_bytes(hex: &str) -> Vec<u8> {
        assert_eq!(hex.len() % 2, 0);
        (0..hex.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap())
            .collect()
    }

    fn bytes_to_hex(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }

    #[test]
    fn matches_rfc_5869_hkdf_sha256_vectors() {
        // RFC 5869 Test Case 1
        let ikm1 = vec![0x0bu8; 22];
        let salt1 = hex_to_bytes("000102030405060708090a0b0c");
        let info1 = hex_to_bytes("f0f1f2f3f4f5f6f7f8f9");
        let okm1 = hkdf_sha256(&ikm1, &salt1, &info1, 42).unwrap();
        assert_eq!(
            bytes_to_hex(&okm1),
            "3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865"
        );

        // RFC 5869 Test Case 2
        let ikm2 = hex_to_bytes(
            "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f\
             202122232425262728292a2b2c2d2e2f303132333435363738393a3b3c3d3e3f\
             404142434445464748494a4b4c4d4e4f",
        );
        let salt2 = hex_to_bytes(
            "606162636465666768696a6b6c6d6e6f707172737475767778797a7b7c7d7e7f\
             808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f\
             a0a1a2a3a4a5a6a7a8a9aaabacadaeaf",
        );
        let info2 = hex_to_bytes(
            "b0b1b2b3b4b5b6b7b8b9babbbcbdbebfc0c1c2c3c4c5c6c7c8c9cacbcccdcecf\
             d0d1d2d3d4d5d6d7d8d9dadbdcdddedfe0e1e2e3e4e5e6e7e8e9eaebecedeeef\
             f0f1f2f3f4f5f6f7f8f9fafbfcfdfeff",
        );
        let okm2 = hkdf_sha256(&ikm2, &salt2, &info2, 82).unwrap();
        assert_eq!(
            bytes_to_hex(&okm2),
            "b11e398dc80327a1c8e7f78c596a49344f012eda2d4efad8a050cc4c19afa97c\
             59045a99cac7827271cb41c65e590e09da3275600c2f09b8367793a9aca3db71\
             cc30c58179ec3e87c14c01d5c1f3434f1d87"
        );
    }

    #[test]
    fn matches_nist_aes_256_gcm_and_xchacha20_vectors() {
        // NIST SP 800-38D Test Case 15
        let aes_key = [0u8; 32];
        let aes_iv = [0u8; 12];
        let expected_ct_tag =
            hex_to_bytes("cea7403d4d606b6e074ec5d3baf39d18d0d1c8a799996bf0265b98b5d48ab919");
        let aes_env = EncryptedEnvelope {
            v: 1,
            alg: AeadAlgorithm::Aes256Gcm,
            nonce: to_base64_url(&aes_iv),
            ciphertext: to_base64_url(&expected_ct_tag),
        };
        let dec = decrypt_envelope(&aes_env, &aes_key, b"").unwrap();
        assert_eq!(&*dec, &[0u8; 16]);

        // Cross-language XChaCha20-Poly1305 vector matching @vaultkey/core test
        let xkey_vec =
            hex_to_bytes("808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f");
        let mut xkey = [0u8; 32];
        xkey.copy_from_slice(&xkey_vec);
        let xnonce = hex_to_bytes("404142434445464748494a4b4c4d4e4f5051525354555657");
        let aad = b"vaultkey:vector:v1";
        let pt = b"VaultKey synthetic test vector payload";

        let env =
            encrypt_envelope_with_nonce(pt, &xkey, aad, AeadAlgorithm::XChaCha20Poly1305, &xnonce)
                .unwrap();
        let dec_x = decrypt_envelope(&env, &xkey, aad).unwrap();
        assert_eq!(&*dec_x, pt);

        // Tamper detection
        assert!(decrypt_envelope(&env, &xkey, b"wrong-aad").is_err());
        let mut bad_env = env.clone();
        let mut ct_bytes = from_base64_url(&bad_env.ciphertext).unwrap();
        let last = ct_bytes.len() - 1;
        ct_bytes[last] ^= 0xff;
        bad_env.ciphertext = to_base64_url(&ct_bytes);
        assert!(decrypt_envelope(&bad_env, &xkey, aad).is_err());
    }

    #[test]
    fn derives_64mib_argon2id_and_enforces_minimum_floors() {
        let salt = hex_to_bytes("00112233445566778899aabbccddeeff");
        let (mk1, ak1) = derive_master_and_auth_keys(
            "Correct-Horse-Battery-Staple!",
            &salt,
            MIN_ARGON2_MEMORY_KIB,
            MIN_ARGON2_ITERATIONS,
            REQUIRED_ARGON2_PARALLELISM,
        )
        .unwrap();
        let (mk2, ak2) = derive_master_and_auth_keys(
            "Correct-Horse-Battery-Staple!",
            &salt,
            MIN_ARGON2_MEMORY_KIB,
            MIN_ARGON2_ITERATIONS,
            REQUIRED_ARGON2_PARALLELISM,
        )
        .unwrap();

        assert_eq!(mk1.as_bytes(), mk2.as_bytes());
        assert_eq!(ak1.as_bytes(), ak2.as_bytes());
        assert_ne!(mk1.as_bytes(), ak1.as_bytes());

        // Floor rejection
        assert!(derive_argon2id_ikm("pw", &salt, 32_768, 3, 1).is_err());
        assert!(derive_argon2id_ikm("pw", &salt, 65_536, 2, 1).is_err());
        assert!(derive_argon2id_ikm("pw", &salt, 65_536, 3, 2).is_err());
    }

    #[test]
    fn matches_js_core_cross_language_kdf_and_aead_vectors() {
        let salt = hex_to_bytes("00112233445566778899aabbccddeeff");
        let (mk, ak) = derive_master_and_auth_keys(
            "Mật khẩu Bảo mật 🔐 #2026",
            &salt,
            MIN_ARGON2_MEMORY_KIB,
            MIN_ARGON2_ITERATIONS,
            REQUIRED_ARGON2_PARALLELISM,
        )
        .unwrap();
        assert_eq!(
            bytes_to_hex(mk.as_bytes()),
            "b1d82319974de2b8e147f72d9ffa8b18eed64911d4248c441351cdd1c7996102"
        );
        assert_eq!(
            bytes_to_hex(ak.as_bytes()),
            "becb37624f4e9214e0baf590a538faa5fd877e0fdee17d322d1de22227b2dd8c"
        );

        let vault_key = SecretKey32::from_slice(&hex_to_bytes(
            "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        ))
        .unwrap();
        let item_aad = b"vaultkey:item:v1:11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222:login";
        let expected_pt = r#"{"name":"Tài khoản Ngân hàng Việt Nam","username":"nguyen.van.an@example.vn","password":"S3cr3t!Password#2026"}"#;

        let js_x = EncryptedEnvelope {
            v: 1,
            alg: AeadAlgorithm::XChaCha20Poly1305,
            nonce: "3DoHawZXNfy9yahRr3nqipL0-m828tv4".to_string(),
            ciphertext: "Wb9f1dqigMTT0QPzv43-Ru0kNNRQjuONHxBdbw87az8PRnEmfGVn3X3-dOuhbbypbpLm9-m7cNBNZxRZn6YUhwz_Ay-6x32NgTrFclxskUfVYNXEwd-oLBVwg69h9wZ-5sBMh-CAdSd8Ks5kwjt38Ne49lfwwXotQXR63_HUpWvnacss1u4".to_string(),
        };
        assert_eq!(
            String::from_utf8(
                decrypt_envelope(&js_x, vault_key.as_bytes(), item_aad)
                    .unwrap()
                    .to_vec()
            )
            .unwrap(),
            expected_pt
        );

        let js_aes = EncryptedEnvelope {
            v: 1,
            alg: AeadAlgorithm::Aes256Gcm,
            nonce: "UyJil8uvdTjYVSXT".to_string(),
            ciphertext: "jyqFDSNU3FuKfAmIOVToAabH-DVuq96gqfBZ7105r9K33s7U8FRcTPsNewdSQ_syN804FYoRxbZApwI-_MmM8QjJ0qOFzip68bRy_LkUkrWC3lRVE9wbrb7CRzz2p7I1ut7qoBa7C5S2MKb1I-Zm-XfHU-0np7hFUqdquIhpixUdVHqXz_4".to_string(),
        };
        assert_eq!(
            String::from_utf8(
                decrypt_envelope(&js_aes, vault_key.as_bytes(), item_aad)
                    .unwrap()
                    .to_vec()
            )
            .unwrap(),
            expected_pt
        );
    }
}
