// No console window in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod backup;
mod envfile;
mod vault;
mod watch;
mod win;

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use vault::{Entry, MergeResult, Vault};

const CLIPBOARD_SECONDS: u64 = 30;
const CLIPBOARD_TICK: Duration = Duration::from_millis(300);
const MAX_BACKUP_BYTES: u64 = 50 * 1024 * 1024;

struct Inner {
    vault: Option<Vault>,
    load_error: Option<String>,
    imported: bool,
    locked: bool,
    /// Counts secret copies, so only the latest one is watched.
    copy_number: u64,
    copied: Option<[u8; 32]>,
    /// Backup file chosen for restore. The page never supplies file paths itself.
    restore_from: Option<PathBuf>,
}

struct Shared {
    inner: Mutex<Inner>,
    data_dir: PathBuf,
}

impl Shared {
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

impl Inner {
    /// Every command that touches entries goes through here, so a locked app reveals nothing.
    fn open_vault(&mut self) -> Result<&mut Vault, String> {
        if self.locked {
            return Err("Secret Vault is locked.".into());
        }
        self.vault.as_mut().ok_or_else(|| "The vault is not open.".into())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Status {
    locked: bool,
    hello_enabled: bool,
    hello_available: bool,
    imported: bool,
    load_error: Option<String>,
    version: String,
    data_dir: String,
}

/// What the page gets in lists: everything except the secret itself.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Summary {
    id: String,
    kind: &'static str,
    name: String,
    username: String,
    urls: Vec<String>,
    notes: String,
    variable: String,
    has_secret: bool,
    /// Milliseconds since 1970.
    updated: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EntryInput {
    #[serde(default)]
    id: String,
    kind: String,
    name: String,
    #[serde(default)]
    username: String,
    #[serde(default)]
    urls: Vec<String>,
    secret: String,
    #[serde(default)]
    notes: String,
}

fn handle_of(window: &WebviewWindow) -> Result<isize, String> {
    Ok(window.hwnd().map_err(|e| e.to_string())?.0 as isize)
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|e| e.to_string())
}

/// The folder as it really is, for display only. In the Store version Windows redirects
/// %APPDATA% to the package's private folder; the vault file shows where it ended up.
fn shown_path(data_dir: &Path) -> String {
    let real = std::fs::canonicalize(data_dir.join(vault::FILE_NAME))
        .ok()
        .and_then(|file| file.parent().map(Path::to_path_buf))
        .or_else(|| std::fs::canonicalize(data_dir).ok());
    plain_path(&real.as_deref().unwrap_or(data_dir).display().to_string())
}

/// Without the \\?\ prefix that canonical paths carry.
fn plain_path(path: &str) -> String {
    match path.strip_prefix(r"\\?\UNC\") {
        Some(share) => format!(r"\\{share}"),
        None => path.strip_prefix(r"\\?\").unwrap_or(path).to_string(),
    }
}

#[tauri::command]
async fn status(app: AppHandle, shared: State<'_, Shared>) -> Result<Status, String> {
    let hello_available = blocking(win::hello_available).await?;
    let inner = shared.lock();
    Ok(Status {
        locked: inner.locked,
        hello_enabled: inner.vault.as_ref().is_some_and(|v| v.data().require_windows_hello),
        hello_available,
        imported: inner.imported,
        load_error: inner.load_error.clone(),
        version: app.package_info().version.to_string(),
        data_dir: shown_path(&shared.data_dir),
    })
}

#[tauri::command]
async fn unlock(window: WebviewWindow, shared: State<'_, Shared>) -> Result<bool, String> {
    let owner = handle_of(&window)?;
    // If Windows Hello was removed from this PC, do not strand the user: the lock is a convenience gate.
    let verified = blocking(move || {
        if win::hello_available() {
            win::hello_verify(owner, "Unlock Secret Vault")
        } else {
            Ok(true)
        }
    })
    .await??;
    if verified {
        shared.lock().locked = false;
    }
    Ok(verified)
}

#[tauri::command]
fn lock(shared: State<'_, Shared>) {
    let mut inner = shared.lock();
    if inner.vault.as_ref().is_some_and(|v| v.data().require_windows_hello) {
        inner.locked = true;
    }
}

#[tauri::command]
async fn set_hello(window: WebviewWindow, shared: State<'_, Shared>, enabled: bool) -> Result<bool, String> {
    shared.lock().open_vault()?;
    let owner = handle_of(&window)?;
    // Confirm in both directions. Turning it off is allowed if Hello is gone.
    let confirmed = blocking(move || {
        if win::hello_available() {
            win::hello_verify(owner, "Change the Secret Vault lock")
        } else {
            Ok(!enabled)
        }
    })
    .await??;
    if confirmed {
        shared.lock().open_vault()?.set_require_hello(enabled)?;
    }
    Ok(confirmed)
}

#[tauri::command]
fn list_entries(shared: State<'_, Shared>) -> Result<Vec<Summary>, String> {
    let mut inner = shared.lock();
    let mut list: Vec<Summary> = inner
        .open_vault()?
        .data()
        .entries
        .iter()
        .map(|e| Summary {
            id: e.id.clone(),
            kind: if e.kind == vault::PASSWORD { "password" } else { "secret" },
            name: e.name.clone(),
            username: e.username.clone(),
            urls: e.urls(),
            notes: e.notes.clone(),
            variable: envfile::variable_name(&e.name),
            has_secret: !e.secret.is_empty(),
            updated: (e.updated - 621_355_968_000_000_000).max(0) / 10_000,
        })
        .collect();
    list.sort_by_key(|s| s.name.to_lowercase());
    Ok(list)
}

#[tauri::command]
fn get_secret(shared: State<'_, Shared>, id: String) -> Result<String, String> {
    Ok(shared.lock().open_vault()?.find(&id)?.secret.clone())
}

#[tauri::command]
fn save_entry(shared: State<'_, Shared>, entry: EntryInput) -> Result<String, String> {
    let kind = if entry.kind == "password" { vault::PASSWORD } else { vault::SECRET };
    let mut saved = Entry {
        id: entry.id,
        kind: kind.into(),
        name: entry.name,
        username: entry.username,
        secret: entry.secret,
        notes: entry.notes,
        ..Entry::default()
    };
    saved.set_urls(entry.urls);
    shared.lock().open_vault()?.save_entry(saved)
}

#[tauri::command]
fn delete_entry(shared: State<'_, Shared>, id: String) -> Result<(), String> {
    shared.lock().open_vault()?.delete(&id)
}

fn url_at(entry: &Entry, index: usize) -> Result<String, String> {
    entry.urls().into_iter().nth(index).ok_or_else(|| "That address no longer exists.".into())
}

/// The address to hand to the browser. Only web addresses pass: anything else could start a program.
fn web_address(url: &str) -> Result<String, String> {
    let lower = url.to_ascii_lowercase();
    let full = if lower.starts_with("https://") || lower.starts_with("http://") {
        url.to_string()
    } else if url.contains("://") {
        return Err("Only web addresses (http or https) can be opened.".into());
    } else {
        format!("https://{url}")
    };
    if full.chars().any(|c| c.is_whitespace() || c.is_control() || matches!(c, '"' | '\\' | '<' | '>')) {
        return Err("This is not a valid web address.".into());
    }
    Ok(full)
}

/// Opens a saved address in the default browser. The page names an entry, never an address of its own.
#[tauri::command]
async fn open_url(window: WebviewWindow, shared: State<'_, Shared>, id: String, index: usize) -> Result<(), String> {
    let address = web_address(&url_at(shared.lock().open_vault()?.find(&id)?, index)?)?;
    let owner = handle_of(&window)?;
    blocking(move || win::open_in_browser(owner, &address)).await?
}

#[derive(Serialize)]
struct Copied {
    /// Until the clipboard is cleared; 0 for a value that stays.
    seconds: u64,
    /// Names this copy in the event that ends it.
    copy: u64,
}

#[derive(Serialize, Clone)]
struct ClipboardEnd {
    copy: u64,
    end: watch::End,
}

/// Looks at the clipboard until the deadline of a copied secret, and tells the page how it ended.
/// Runs on its own thread, so a busy or slow clipboard does not freeze the window. A newer secret
/// copy, or the app closing, ends the watch without an event.
fn watch_clipboard(app: AppHandle, number: u64, mut watch: watch::Watch) {
    let shared = app.state::<Shared>();
    let current = || {
        let inner = shared.lock();
        inner.copy_number == number && inner.copied.is_some()
    };
    // No owner window: emptying the clipboard for one would have to wait for the main thread.
    let mut clipboard = win::SystemClipboard { still_wanted: &current };
    loop {
        std::thread::sleep(CLIPBOARD_TICK);
        if !current() {
            return;
        }
        let (end, over) = match watch.tick(&mut clipboard, win::uptime_ms()) {
            watch::Tick::Wait => continue,
            watch::Tick::Borrowed => (Some(watch::End::Replaced), false),
            watch::Tick::Over(end) => (end, true),
        };
        {
            let mut inner = shared.lock();
            if inner.copy_number != number {
                return;
            }
            if over {
                inner.copied = None;
            }
        }
        if let Some(end) = end {
            let _ = app.emit("clipboard-ended", ClipboardEnd { copy: number, end });
        }
        if over {
            return;
        }
    }
}

/// The secret, or the part of it that was selected on screen.
fn secret_or_part(secret: &str, part: Option<String>) -> Result<String, String> {
    match part {
        None => Ok(secret.to_string()),
        Some(part) if !part.is_empty() && secret.contains(&part) => Ok(part),
        Some(_) => Err("The selected text is not part of this entry.".into()),
    }
}

/// Copies one field of an entry. A secret is cleared from the clipboard after a short time.
#[tauri::command]
fn copy_field(app: AppHandle, window: WebviewWindow, shared: State<'_, Shared>, id: String, field: String, index: Option<usize>, part: Option<String>) -> Result<Copied, String> {
    let owner = handle_of(&window)?;
    let (value, sensitive) = {
        let mut inner = shared.lock();
        let entry = inner.open_vault()?.find(&id)?;
        match field.as_str() {
            "secret" => (secret_or_part(&entry.secret, part)?, true),
            "username" => (entry.username.clone(), false),
            "url" => (url_at(entry, index.unwrap_or(0))?, false),
            "variable" => (envfile::variable_name(&entry.name), false),
            _ => return Err("Unknown field.".into()),
        }
    };
    let mut number = 0;
    // Recorded while the clipboard is still open, so that an older watch cannot clear this copy.
    let fingerprint = win::clipboard_copy(owner, &value, sensitive, |fingerprint| {
        if sensitive {
            let mut inner = shared.lock();
            inner.copy_number += 1;
            inner.copied = Some(fingerprint);
            number = inner.copy_number;
        }
    })?;
    if !sensitive {
        return Ok(Copied { seconds: 0, copy: 0 });
    }
    let watch = watch::Watch::new(fingerprint, win::uptime_ms() + CLIPBOARD_SECONDS * 1000);
    std::thread::spawn(move || watch_clipboard(app, number, watch));
    Ok(Copied { seconds: CLIPBOARD_SECONDS, copy: number })
}

fn clear_copied(shared: &Shared, owner: isize) {
    let Some(fingerprint) = shared.lock().copied else { return };
    // Kept if the clipboard is held just now, so that the next attempt on the way out still clears it.
    if win::clipboard_clear_if(owner, fingerprint).is_ok() {
        shared.lock().copied = None;
    }
}

/// Returns the file written, or nothing if the user cancelled the dialog.
#[tauri::command]
async fn export_backup(app: AppHandle, window: WebviewWindow, shared: State<'_, Shared>, password: String) -> Result<Option<String>, String> {
    let data = shared.lock().open_vault()?.data().clone();
    let password = zeroize::Zeroizing::new(password);
    let file = blocking(move || backup::create(&data, &password)).await??;
    let Some(path) = app
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Save backup")
        .add_filter("Secret Vault backup", &["svbackup"])
        .set_file_name("secret-vault.svbackup")
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&path, file).map_err(|e| format!("Could not save the backup: {e}"))?;
    Ok(Some(path.display().to_string()))
}

#[tauri::command]
async fn pick_backup(app: AppHandle, window: WebviewWindow, shared: State<'_, Shared>) -> Result<Option<String>, String> {
    shared.lock().open_vault()?;
    let Some(path) = app
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Choose a backup")
        .add_filter("Secret Vault backup", &["svbackup", "kvbackup"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|e| e.to_string())?;
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned());
    shared.lock().restore_from = Some(path);
    Ok(name)
}

#[tauri::command]
async fn restore_backup(shared: State<'_, Shared>, password: String) -> Result<MergeResult, String> {
    let path = shared.lock().restore_from.clone().ok_or("Choose a backup file first.")?;
    let password = zeroize::Zeroizing::new(password);
    let data = blocking(move || {
        let size = std::fs::metadata(&path).map_err(|e| e.to_string())?.len();
        if size > MAX_BACKUP_BYTES {
            return Err("This is not a Secret Vault backup file.".to_string());
        }
        backup::open(&std::fs::read(&path).map_err(|e| e.to_string())?, &password)
    })
    .await??;
    let mut inner = shared.lock();
    let result = inner.open_vault()?.merge(data.entries)?;
    inner.restore_from = None;
    Ok(result)
}

#[tauri::command]
async fn export_env(app: AppHandle, window: WebviewWindow, shared: State<'_, Shared>) -> Result<Option<String>, String> {
    let text = zeroize::Zeroizing::new(envfile::build(&shared.lock().open_vault()?.data().entries));
    let Some(path) = app
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Export unencrypted .env file")
        .add_filter("Environment file", &["env"])
        .set_file_name("secrets.env")
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&path, text.as_bytes()).map_err(|e| format!("Could not save the file: {e}"))?;
    Ok(Some(path.display().to_string()))
}

/// `--data <folder>` keeps the vault somewhere else (used for testing).
fn data_dir_argument() -> Option<PathBuf> {
    let mut args = std::env::args_os().skip(1);
    while let Some(arg) = args.next() {
        if arg == "--data" {
            return args.next().map(PathBuf::from);
        }
    }
    None
}

fn open_state() -> Shared {
    let app_data = PathBuf::from(std::env::var_os("APPDATA").unwrap_or_default());
    let custom = data_dir_argument();
    let use_default = custom.is_none();
    let data_dir = custom.unwrap_or_else(|| app_data.join("SecretVault"));

    let imported = if use_default {
        Vault::import_legacy(&data_dir, &app_data.join("KeyVault"))
    } else {
        Ok(false)
    };
    // If the import fails, do not start an empty vault that would hide the old data.
    let opened = imported.and_then(|imported| Vault::open(&data_dir).map(|v| (v, imported)));
    let (vault, imported, load_error) = match opened {
        Ok((vault, imported)) => (Some(vault), imported, None),
        Err(error) => (None, false, Some(error)),
    };
    let locked = vault.as_ref().is_some_and(|v| v.data().require_windows_hello);
    Shared {
        inner: Mutex::new(Inner { vault, load_error, imported, locked, copy_number: 0, copied: None, restore_from: None }),
        data_dir,
    }
}

fn main() {
    let mut builder = tauri::Builder::default();
    // One window per vault, so two copies cannot overwrite each other's changes.
    if data_dir_argument().is_none() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }));
    }
    builder
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            app.manage(open_state());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            status,
            unlock,
            lock,
            set_hello,
            list_entries,
            get_secret,
            save_entry,
            delete_entry,
            copy_field,
            open_url,
            export_backup,
            pick_backup,
            restore_backup,
            export_env
        ])
        .build(tauri::generate_context!())
        .expect("could not start Secret Vault")
        .run(|app, event| {
            // Do not leave a copied secret behind when the app closes.
            if let RunEvent::ExitRequested { .. } = event {
                if let Some(window) = app.get_webview_window("main") {
                    if let Ok(owner) = handle_of(&window) {
                        clear_copied(&app.state::<Shared>(), owner);
                    }
                }
            }
            if let RunEvent::WindowEvent { label, event: tauri::WindowEvent::CloseRequested { .. }, .. } = &event {
                if let Some(window) = app.get_webview_window(label) {
                    if let Ok(owner) = handle_of(&window) {
                        clear_copied(&app.state::<Shared>(), owner);
                    }
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::{plain_path, secret_or_part, shown_path, web_address};

    #[test]
    fn only_a_part_of_the_secret_can_be_copied_in_its_place() {
        let part = |p: &str| secret_or_part("made-up-value", Some(p.into()));
        assert_eq!(secret_or_part("made-up-value", None).unwrap(), "made-up-value");
        assert_eq!(part("up-val").unwrap(), "up-val");
        assert!(part("").is_err());
        assert!(part("something else").is_err());
    }

    #[test]
    fn shown_paths_have_no_long_path_prefix() {
        assert_eq!(plain_path(r"\\?\C:\Users\demo"), r"C:\Users\demo");
        assert_eq!(plain_path(r"\\?\UNC\server\share"), r"\\server\share");
        assert_eq!(plain_path(r"C:\plain"), r"C:\plain");
        let missing = std::path::Path::new(r"C:\no\such\folder");
        assert_eq!(shown_path(missing), r"C:\no\such\folder");
        assert!(!shown_path(&std::env::temp_dir()).starts_with(r"\\?\"));
    }

    #[test]
    fn only_web_addresses_can_be_opened() {
        assert_eq!(web_address("https://a.test/x?y=1").unwrap(), "https://a.test/x?y=1");
        assert_eq!(web_address("HTTP://a.test").unwrap(), "HTTP://a.test");
        assert_eq!(web_address("a.test").unwrap(), "https://a.test");
        assert_eq!(web_address("javascript:alert(1)").unwrap(), "https://javascript:alert(1)");
        for bad in ["file:///c:/windows/notepad.exe", "ms-settings://x", "https://a.test\" --flag", "a b", "c:\\x.exe"] {
            assert!(web_address(bad).is_err(), "{bad} was accepted");
        }
    }
}
