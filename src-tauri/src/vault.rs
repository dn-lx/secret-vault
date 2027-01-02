//! The vault: a list of entries stored as one DPAPI-encrypted file.
//! The file format is shared with the earlier "Key Vault" app, so its data carries over.

use crate::win;
use serde::{Deserialize, Deserializer, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const MAGIC: &[u8] = b"KVLT1\n";
const CURRENT_VERSION: u32 = 1;
pub const FILE_NAME: &str = "vault.dat";
/// .NET ticks (100 ns since year 1) at the Unix epoch.
const TICKS_AT_UNIX_EPOCH: i64 = 621_355_968_000_000_000;

pub const PASSWORD: &str = "password";
/// Stored value for entries in the "Secrets" area (API keys, tokens, ...).
pub const SECRET: &str = "apikey";

fn null_as_default<'de, D, T>(d: D) -> Result<T, D::Error>
where
    D: Deserializer<'de>,
    T: Default + Deserialize<'de>,
{
    Ok(Option::<T>::deserialize(d)?.unwrap_or_default())
}

#[derive(Clone, Default, Serialize, Deserialize, PartialEq, Debug)]
#[serde(rename_all = "PascalCase", default)]
pub struct Entry {
    #[serde(deserialize_with = "null_as_default")]
    pub id: String,
    #[serde(deserialize_with = "null_as_default")]
    pub name: String,
    #[serde(rename = "Type", deserialize_with = "null_as_default")]
    pub kind: String,
    #[serde(deserialize_with = "null_as_default")]
    pub username: String,
    #[serde(deserialize_with = "null_as_default")]
    pub url: String,
    /// Further addresses. The first one stays in `url`, so version 1.0 can still read the file.
    #[serde(deserialize_with = "null_as_default", skip_serializing_if = "Vec::is_empty")]
    pub more_urls: Vec<String>,
    #[serde(deserialize_with = "null_as_default")]
    pub secret: String,
    #[serde(deserialize_with = "null_as_default")]
    pub notes: String,
    /// Time of the last change in .NET ticks; used to merge backups.
    pub updated: i64,
}

impl Entry {
    /// All addresses of the entry, the main one first.
    pub fn urls(&self) -> Vec<String> {
        std::iter::once(&self.url).chain(&self.more_urls).filter(|u| !u.is_empty()).cloned().collect()
    }

    /// Trims the addresses and drops empty and repeated ones.
    pub fn set_urls(&mut self, urls: Vec<String>) {
        let mut kept: Vec<String> = Vec::new();
        for url in urls {
            let url = url.trim();
            if !url.is_empty() && !kept.iter().any(|k| k == url) {
                kept.push(url.to_string());
            }
        }
        let mut kept = kept.into_iter();
        self.url = kept.next().unwrap_or_default();
        self.more_urls = kept.collect();
    }
}

#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(rename_all = "PascalCase")]
pub struct VaultData {
    pub version: u32,
    #[serde(default)]
    pub require_windows_hello: bool,
    #[serde(default, deserialize_with = "null_as_default")]
    pub entries: Vec<Entry>,
}

impl VaultData {
    pub fn empty() -> Self {
        VaultData { version: CURRENT_VERSION, require_windows_hello: false, entries: Vec::new() }
    }

    pub fn to_json(&self) -> Result<Vec<u8>, String> {
        serde_json::to_vec(self).map_err(|e| e.to_string())
    }

    pub fn from_json(json: &[u8]) -> Result<Self, String> {
        let data: VaultData =
            serde_json::from_slice(json).map_err(|_| "The vault contents are damaged.".to_string())?;
        if data.version > CURRENT_VERSION {
            return Err("This vault was written by a newer version of Secret Vault. Please update the app.".into());
        }
        Ok(data)
    }
}

pub fn now_ticks() -> i64 {
    let since = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();
    TICKS_AT_UNIX_EPOCH + (since.as_nanos() / 100) as i64
}

pub fn new_id() -> Result<String, String> {
    let mut bytes = [0u8; 16];
    getrandom::getrandom(&mut bytes).map_err(|e| e.to_string())?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

fn normalize(mut e: Entry) -> Result<Entry, String> {
    e.name = e.name.trim().to_string();
    if e.name.is_empty() {
        return Err("Please give the entry a name.".into());
    }
    if e.kind != PASSWORD {
        e.kind = SECRET.to_string();
    }
    e.username = e.username.trim().to_string();
    let urls = std::iter::once(std::mem::take(&mut e.url)).chain(std::mem::take(&mut e.more_urls)).collect();
    e.set_urls(urls);
    Ok(e)
}

#[derive(Serialize, Debug, Default, PartialEq)]
pub struct MergeResult {
    pub added: usize,
    pub updated: usize,
    pub unchanged: usize,
}

/// The open vault. Every change is saved immediately; a failed save leaves memory unchanged.
pub struct Vault {
    path: PathBuf,
    data: VaultData,
}

impl Vault {
    /// A missing file is an empty vault. An unreadable file is an error, so it is never overwritten.
    pub fn open(dir: &Path) -> Result<Vault, String> {
        let path = dir.join(FILE_NAME);
        let data = match fs::read(&path) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => VaultData::empty(),
            Err(e) => return Err(format!("Could not read {}: {e}", path.display())),
            Ok(file) => {
                let cipher = file.strip_prefix(MAGIC).ok_or_else(|| {
                    format!("The vault file is damaged or is not a vault file:\n{}", path.display())
                })?;
                let plain = zeroize::Zeroizing::new(win::dpapi_unprotect(cipher).map_err(|_| {
                    format!(
                        "Windows could not decrypt the vault. It can only be opened by the Windows account and PC that created it, or the file is damaged:\n{}",
                        path.display()
                    )
                })?);
                VaultData::from_json(&plain)?
            }
        };
        Ok(Vault { path, data })
    }

    /// Copies the vault of the earlier "Key Vault" app if this app has none yet. The original stays.
    pub fn import_legacy(dir: &Path, legacy_dir: &Path) -> Result<bool, String> {
        let target = dir.join(FILE_NAME);
        let source = legacy_dir.join(FILE_NAME);
        if target.exists() || !source.exists() {
            return Ok(false);
        }
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        fs::copy(source, target).map_err(|e| e.to_string())?;
        Ok(true)
    }

    pub fn data(&self) -> &VaultData {
        &self.data
    }

    pub fn find(&self, id: &str) -> Result<&Entry, String> {
        self.data.entries.iter().find(|e| e.id == id).ok_or_else(|| "That entry no longer exists.".into())
    }

    /// Adds the entry if its id is empty, otherwise replaces the entry with that id. Returns the id.
    pub fn save_entry(&mut self, entry: Entry) -> Result<String, String> {
        let mut entry = normalize(entry)?;
        entry.updated = now_ticks();
        let is_new = entry.id.is_empty();
        if is_new {
            entry.id = new_id()?;
        }
        let id = entry.id.clone();
        self.commit(|data| {
            if is_new {
                data.entries.push(entry);
            } else {
                let slot = data
                    .entries
                    .iter_mut()
                    .find(|e| e.id == entry.id)
                    .ok_or_else(|| "That entry no longer exists.".to_string())?;
                *slot = entry;
            }
            Ok(())
        })?;
        Ok(id)
    }

    pub fn delete(&mut self, id: &str) -> Result<(), String> {
        self.commit(|data| {
            data.entries.retain(|e| e.id != id);
            Ok(())
        })
    }

    pub fn set_require_hello(&mut self, value: bool) -> Result<(), String> {
        self.commit(|data| {
            data.require_windows_hello = value;
            Ok(())
        })
    }

    /// Adds missing entries; where both sides have an entry, the newer one wins. Nothing is deleted.
    pub fn merge(&mut self, incoming: Vec<Entry>) -> Result<MergeResult, String> {
        let mut result = MergeResult::default();
        self.commit(|data| {
            for source in incoming {
                let mut entry = normalize(source)?;
                if entry.id.is_empty() {
                    entry.id = new_id()?;
                }
                match data.entries.iter_mut().find(|e| e.id == entry.id) {
                    None => {
                        data.entries.push(entry);
                        result.added += 1;
                    }
                    Some(existing) if entry.updated > existing.updated => {
                        *existing = entry;
                        result.updated += 1;
                    }
                    Some(_) => result.unchanged += 1,
                }
            }
            Ok(())
        })?;
        Ok(result)
    }

    fn commit(&mut self, change: impl FnOnce(&mut VaultData) -> Result<(), String>) -> Result<(), String> {
        let mut copy = self.data.clone();
        change(&mut copy)?;
        self.write(&copy)?;
        self.data = copy;
        Ok(())
    }

    /// Writes to a temporary file first; the previous version is kept as vault.dat.bak.
    fn write(&self, data: &VaultData) -> Result<(), String> {
        let fail = |e: std::io::Error| format!("Could not save the vault: {e}");
        let plain = zeroize::Zeroizing::new(data.to_json()?);
        let cipher = win::dpapi_protect(&plain)?;
        if let Some(dir) = self.path.parent() {
            fs::create_dir_all(dir).map_err(fail)?;
        }
        let temp = self.path.with_extension("dat.tmp");
        let mut file = fs::File::create(&temp).map_err(fail)?;
        file.write_all(MAGIC).map_err(fail)?;
        file.write_all(&cipher).map_err(fail)?;
        file.sync_all().map_err(fail)?;
        drop(file);
        if self.path.exists() {
            fs::copy(&self.path, self.path.with_extension("dat.bak")).map_err(fail)?;
        }
        fs::rename(&temp, &self.path).map_err(fail)
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;

    pub struct TempDir(pub PathBuf);
    impl TempDir {
        pub fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("secret-vault-test-{}", new_id().unwrap()));
            fs::create_dir_all(&dir).unwrap();
            TempDir(dir)
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    // All values in the tests are made up.
    fn entry(name: &str, secret: &str) -> Entry {
        Entry { name: name.into(), secret: secret.into(), ..Entry::default() }
    }

    fn contains(haystack: &[u8], needle: &str) -> bool {
        haystack.windows(needle.len()).any(|w| w == needle.as_bytes())
    }

    #[test]
    fn dpapi_round_trip() {
        let plain = b"fake-secret-VALUE-1234567890";
        let cipher = win::dpapi_protect(plain).unwrap();
        assert!(!contains(&cipher, "fake-secret"));
        assert_eq!(win::dpapi_unprotect(&cipher).unwrap(), plain);
    }

    #[test]
    fn missing_file_is_an_empty_vault_and_is_not_created() {
        let dir = TempDir::new();
        assert!(Vault::open(&dir.0).unwrap().data().entries.is_empty());
        assert!(!dir.0.join(FILE_NAME).exists());
    }

    #[test]
    fn entries_survive_reopening() {
        let dir = TempDir::new();
        let mut vault = Vault::open(&dir.0).unwrap();
        let id = vault
            .save_entry(Entry {
                name: "  Demo  ".into(),
                kind: PASSWORD.into(),
                username: "tester".into(),
                url: "https://example.test".into(),
                secret: "päss\"wörd'\n🔑".into(),
                notes: "line1\nline2".into(),
                ..Entry::default()
            })
            .unwrap();
        let reopened = Vault::open(&dir.0).unwrap();
        let e = reopened.find(&id).unwrap();
        assert_eq!(e.name, "Demo");
        assert_eq!(e.secret, "päss\"wörd'\n🔑");
        assert_eq!(e.url, "https://example.test");
        assert_eq!(e.notes, "line1\nline2");
    }

    #[test]
    fn several_websites_are_kept_in_order_without_blanks_or_repeats() {
        let dir = TempDir::new();
        let mut vault = Vault::open(&dir.0).unwrap();
        let mut e = entry("Shop", "1");
        e.url = "  ".into();
        e.more_urls = vec![" https://a.test ".into(), "".into(), "https://b.test".into(), "https://a.test".into()];
        let id = vault.save_entry(e).unwrap();
        let reopened = Vault::open(&dir.0).unwrap();
        let saved = reopened.find(&id).unwrap();
        assert_eq!(saved.url, "https://a.test");
        assert_eq!(saved.urls(), ["https://a.test", "https://b.test"]);
    }

    #[test]
    fn one_website_is_stored_as_in_version_1_0() {
        let mut data = VaultData::empty();
        data.entries.push(Entry { url: "https://a.test".into(), ..entry("A", "1") });
        let json = String::from_utf8(data.to_json().unwrap()).unwrap();
        assert!(json.contains(r#""Url":"https://a.test""#));
        assert!(!json.contains("MoreUrls"));
    }

    #[test]
    fn nothing_readable_is_written_to_disk() {
        let dir = TempDir::new();
        let mut vault = Vault::open(&dir.0).unwrap();
        vault.save_entry(entry("VisibleName", "fake-secret-VALUE")).unwrap();
        vault.save_entry(entry("Second", "another-fake")).unwrap();
        for file in fs::read_dir(&dir.0).unwrap() {
            let bytes = fs::read(file.unwrap().path()).unwrap();
            assert!(!contains(&bytes, "VisibleName"));
            assert!(!contains(&bytes, "fake-secret-VALUE"));
        }
        assert!(dir.0.join("vault.dat.bak").exists());
        assert!(!dir.0.join("vault.dat.tmp").exists());
    }

    #[test]
    fn update_and_delete() {
        let dir = TempDir::new();
        let mut vault = Vault::open(&dir.0).unwrap();
        let a = vault.save_entry(entry("A", "1")).unwrap();
        vault.save_entry(entry("B", "2")).unwrap();
        let mut changed = vault.find(&a).unwrap().clone();
        changed.secret = "changed".into();
        vault.save_entry(changed).unwrap();
        assert_eq!(Vault::open(&dir.0).unwrap().find(&a).unwrap().secret, "changed");
        vault.delete(&a).unwrap();
        let reopened = Vault::open(&dir.0).unwrap();
        assert_eq!(reopened.data().entries.len(), 1);
        assert_eq!(reopened.data().entries[0].name, "B");
    }

    #[test]
    fn an_entry_without_a_name_is_rejected() {
        let dir = TempDir::new();
        let mut vault = Vault::open(&dir.0).unwrap();
        assert!(vault.save_entry(entry("   ", "x")).is_err());
        assert!(vault.data().entries.is_empty());
    }

    #[test]
    fn hello_setting_is_saved() {
        let dir = TempDir::new();
        Vault::open(&dir.0).unwrap().set_require_hello(true).unwrap();
        assert!(Vault::open(&dir.0).unwrap().data().require_windows_hello);
    }

    #[test]
    fn a_damaged_file_is_reported_and_left_untouched() {
        let dir = TempDir::new();
        Vault::open(&dir.0).unwrap().save_entry(entry("A", "1")).unwrap();
        let path = dir.0.join(FILE_NAME);
        let mut bytes = fs::read(&path).unwrap();
        let at = bytes.len() - 5;
        bytes[at] ^= 0xFF;
        fs::write(&path, &bytes).unwrap();
        assert!(Vault::open(&dir.0).is_err());
        assert_eq!(fs::read(&path).unwrap(), bytes);
        fs::write(&path, "garbage").unwrap();
        assert!(Vault::open(&dir.0).is_err());
    }

    #[test]
    fn merge_adds_missing_and_keeps_newer() {
        let dir = TempDir::new();
        let mut vault = Vault::open(&dir.0).unwrap();
        let a = vault.save_entry(entry("A", "current")).unwrap();
        let mut older = vault.find(&a).unwrap().clone();
        older.secret = "older".into();
        older.updated -= 1000;
        assert_eq!(vault.merge(vec![older.clone()]).unwrap().unchanged, 1);
        assert_eq!(vault.find(&a).unwrap().secret, "current");
        older.secret = "newer".into();
        older.updated += 1_000_000;
        assert_eq!(vault.merge(vec![older]).unwrap().updated, 1);
        assert_eq!(vault.find(&a).unwrap().secret, "newer");
        let mut other = entry("B", "2");
        other.id = "ffff".into();
        assert_eq!(vault.merge(vec![other]).unwrap().added, 1);
    }

    #[test]
    fn reads_json_written_by_the_earlier_app() {
        // Shape produced by .NET's DataContractJsonSerializer: no Url, escaped slashes.
        let json = br#"{"Entries":[{"Id":"1","Name":"Old","Notes":"a\/b","Secret":"s","Type":"apikey","Updated":638000000000000000,"Username":""}],"RequireWindowsHello":false,"Version":1}"#;
        let data = VaultData::from_json(json).unwrap();
        assert_eq!(data.entries[0].notes, "a/b");
        assert_eq!(data.entries[0].url, "");
    }

    #[test]
    fn imports_the_earlier_apps_vault_once_without_touching_it() {
        let old = TempDir::new();
        let new = TempDir::new();
        let target = new.0.join("sub");
        assert!(!Vault::import_legacy(&target, &old.0).unwrap());
        Vault::open(&old.0).unwrap().save_entry(entry("Carried over", "1")).unwrap();
        assert!(Vault::import_legacy(&target, &old.0).unwrap());
        assert_eq!(Vault::open(&target).unwrap().data().entries[0].name, "Carried over");
        assert!(old.0.join(FILE_NAME).exists());
        assert!(!Vault::import_legacy(&target, &old.0).unwrap());
    }
}
