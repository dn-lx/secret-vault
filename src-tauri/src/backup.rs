//! Password-protected backup that can be restored on any PC.
//! Layout: "KVBK1" | iterations (u32 LE) | salt (16) | iv (16) | AES-256-CBC ciphertext | HMAC-SHA256 (32).
//! Keys come from PBKDF2-SHA256; the HMAC covers everything before it.

use crate::vault::VaultData;
use aes::cipher::{block_padding::Pkcs7, BlockDecryptMut, BlockEncryptMut, KeyIvInit};
use hmac::{Hmac, Mac};
use sha2::Sha256;
use zeroize::Zeroizing;

pub const MIN_PASSWORD_LENGTH: usize = 10;
const MAGIC: &[u8] = b"KVBK1";
const ITERATIONS: u32 = 600_000;
const MAX_ITERATIONS: u32 = 5_000_000;
const HEADER: usize = 5 + 4 + 16 + 16;
const MAC: usize = 32;

type HmacSha256 = Hmac<Sha256>;

fn hmac(key: &[u8]) -> HmacSha256 {
    <HmacSha256 as Mac>::new_from_slice(key).expect("HMAC accepts any key length")
}

fn derive_keys(password: &str, salt: &[u8], iterations: u32) -> (Zeroizing<[u8; 32]>, Zeroizing<[u8; 32]>) {
    let mut master = Zeroizing::new([0u8; 32]);
    pbkdf2::pbkdf2_hmac::<Sha256>(password.as_bytes(), salt, iterations, &mut *master);
    let part = |label: &[u8]| {
        let mut mac = hmac(&*master);
        mac.update(label);
        Zeroizing::new(<[u8; 32]>::from(mac.finalize().into_bytes()))
    };
    (part(b"encrypt"), part(b"authenticate"))
}

pub fn create(data: &VaultData, password: &str) -> Result<Vec<u8>, String> {
    if password.chars().count() < MIN_PASSWORD_LENGTH {
        return Err(format!("The backup password needs at least {MIN_PASSWORD_LENGTH} characters."));
    }
    let mut random = [0u8; 32];
    getrandom::getrandom(&mut random).map_err(|e| e.to_string())?;
    let (salt, iv) = random.split_at(16);
    let (enc_key, mac_key) = derive_keys(password, salt, ITERATIONS);

    let plain = Zeroizing::new(data.to_json()?);
    let cipher = cbc::Encryptor::<aes::Aes256>::new_from_slices(&*enc_key, iv)
        .map_err(|e| e.to_string())?
        .encrypt_padded_vec_mut::<Pkcs7>(&plain);

    let mut file = Vec::with_capacity(HEADER + cipher.len() + MAC);
    file.extend_from_slice(MAGIC);
    file.extend_from_slice(&ITERATIONS.to_le_bytes());
    file.extend_from_slice(salt);
    file.extend_from_slice(iv);
    file.extend_from_slice(&cipher);
    let mut mac = hmac(&*mac_key);
    mac.update(&file);
    file.extend_from_slice(&mac.finalize().into_bytes());
    Ok(file)
}

pub fn open(file: &[u8], password: &str) -> Result<VaultData, String> {
    if file.len() < HEADER + 16 + MAC || !file.starts_with(MAGIC) {
        return Err("This is not a Secret Vault backup file.".into());
    }
    let iterations = u32::from_le_bytes(file[5..9].try_into().expect("four bytes"));
    if iterations == 0 || iterations > MAX_ITERATIONS {
        return Err("The backup file is damaged.".into());
    }
    let (salt, iv) = (&file[9..25], &file[25..41]);
    let (enc_key, mac_key) = derive_keys(password, salt, iterations);

    let (signed, tag) = file.split_at(file.len() - MAC);
    let mut mac = hmac(&*mac_key);
    mac.update(signed);
    mac.verify_slice(tag).map_err(|_| "Wrong password, or the backup file is damaged.".to_string())?;

    let plain = Zeroizing::new(
        cbc::Decryptor::<aes::Aes256>::new_from_slices(&*enc_key, iv)
            .map_err(|e| e.to_string())?
            .decrypt_padded_vec_mut::<Pkcs7>(&signed[HEADER..])
            .map_err(|_| "The backup file is damaged.".to_string())?,
    );
    VaultData::from_json(&plain)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault::Entry;

    const PASSWORD: &str = "made-up backup password";

    fn sample() -> VaultData {
        let mut data = VaultData::empty();
        data.entries.push(Entry { id: "1".into(), name: "A".into(), secret: "fake-secret-VALUE".into(), ..Entry::default() });
        data
    }

    #[test]
    fn round_trip_and_nothing_readable() {
        let file = create(&sample(), PASSWORD).unwrap();
        assert!(!file.windows(11).any(|w| w == b"fake-secret"));
        assert_eq!(open(&file, PASSWORD).unwrap().entries, sample().entries);
    }

    #[test]
    fn rejects_wrong_password_tampering_and_other_files() {
        let file = create(&sample(), PASSWORD).unwrap();
        assert!(open(&file, "not the password").is_err());
        for at in [10, 30, file.len() - 40, file.len() - 1] {
            let mut copy = file.clone();
            copy[at] ^= 1;
            assert!(open(&copy, PASSWORD).is_err(), "tampered byte {at} accepted");
        }
        assert!(open(&file[..40], PASSWORD).is_err());
        assert!(open(&[b'x'; 200], PASSWORD).is_err());
        assert!(create(&sample(), "short").is_err());
    }

    #[test]
    fn two_backups_differ() {
        assert_ne!(create(&sample(), PASSWORD).unwrap(), create(&sample(), PASSWORD).unwrap());
    }

    #[test]
    fn opens_a_backup_made_by_the_earlier_app() {
        let file = include_bytes!("../../tests/fixtures/key-vault-1.0.kvbackup");
        let data = open(file, PASSWORD).unwrap();
        assert_eq!(data.entries.len(), 2);
        assert!(data.entries.iter().any(|e| e.name == "Legacy API key" && e.secret == "sk-test-FAKE-legacy"));
    }
}
