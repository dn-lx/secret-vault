//! The few Windows APIs the app needs: DPAPI, the clipboard and Windows Hello.

use sha2::{Digest, Sha256};
use std::thread::sleep;
use std::time::Duration;
use windows::core::{factory, HSTRING, PCWSTR};
use windows_future::IAsyncOperation;
use windows::Security::Credentials::UI::{
    UserConsentVerificationResult, UserConsentVerifier, UserConsentVerifierAvailability,
};
use windows::Win32::Foundation::{GlobalFree, LocalFree, HANDLE, HGLOBAL, HLOCAL, HWND};
use windows::Win32::Security::Cryptography::{
    CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
};
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, GetClipboardData, GetClipboardSequenceNumber, IsClipboardFormatAvailable, OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
};
use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE};
use windows::Win32::System::SystemInformation::GetTickCount64;
use windows::Win32::System::WinRT::IUserConsentVerifierInterop;
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

const ENTROPY: &[u8] = b"KeyVault.v1";
const CF_UNICODETEXT: u32 = 13;

// ---- DPAPI: only the same Windows account on the same PC can decrypt ----

fn blob(data: &[u8]) -> CRYPT_INTEGER_BLOB {
    CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 }
}

/// Copies a buffer Windows allocated for us, then frees it.
unsafe fn take(out: CRYPT_INTEGER_BLOB) -> Vec<u8> {
    let copy = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
    LocalFree(Some(HLOCAL(out.pbData as _)));
    copy
}

pub fn dpapi_protect(plain: &[u8]) -> Result<Vec<u8>, String> {
    let (input, entropy) = (blob(plain), blob(ENTROPY));
    let mut out = CRYPT_INTEGER_BLOB::default();
    unsafe {
        CryptProtectData(&input, PCWSTR::null(), Some(&entropy), None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out)
            .map_err(|e| format!("Windows could not encrypt the data: {e}"))?;
        Ok(take(out))
    }
}

pub fn dpapi_unprotect(cipher: &[u8]) -> Result<Vec<u8>, String> {
    let (input, entropy) = (blob(cipher), blob(ENTROPY));
    let mut out = CRYPT_INTEGER_BLOB::default();
    unsafe {
        CryptUnprotectData(&input, None, Some(&entropy), None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out)
            .map_err(|e| format!("Windows could not decrypt the data: {e}"))?;
        Ok(take(out))
    }
}

// ---- Clipboard ----

/// Runs `action` with the clipboard open; another program may hold it briefly, so retry.
fn with_clipboard<T>(owner: isize, action: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
    let owner = (owner != 0).then_some(HWND(owner as _));
    for _ in 0..10 {
        if unsafe { OpenClipboard(owner) }.is_ok() {
            let result = action();
            let _ = unsafe { CloseClipboard() };
            return result;
        }
        sleep(Duration::from_millis(30));
    }
    Err("Another program is using the clipboard. Try again.".into())
}

unsafe fn put(format: u32, bytes: &[u8]) -> Result<(), String> {
    let memory: HGLOBAL = GlobalAlloc(GMEM_MOVEABLE, bytes.len()).map_err(|e| e.to_string())?;
    let target = GlobalLock(memory) as *mut u8;
    if target.is_null() {
        let _ = GlobalFree(Some(memory));
        return Err("Could not copy to the clipboard.".into());
    }
    std::ptr::copy_nonoverlapping(bytes.as_ptr(), target, bytes.len());
    let _ = GlobalUnlock(memory);
    // On success the clipboard owns the memory.
    if let Err(e) = SetClipboardData(format, Some(HANDLE(memory.0))) {
        let _ = GlobalFree(Some(memory));
        return Err(e.to_string());
    }
    Ok(())
}

fn fingerprint(text: &str) -> [u8; 32] {
    Sha256::digest(text.as_bytes()).into()
}

/// Copies text. A sensitive value is kept out of clipboard history (Win+V) and cloud sync;
/// the returned fingerprint lets the caller clear it later without keeping the value.
/// `written` gets it too, before the clipboard is closed again.
pub fn clipboard_copy(owner: isize, text: &str, sensitive: bool, written: impl FnOnce([u8; 32])) -> Result<[u8; 32], String> {
    let wide: Vec<u8> = text.encode_utf16().chain(Some(0)).flat_map(u16::to_le_bytes).collect();
    with_clipboard(owner, || unsafe {
        EmptyClipboard().map_err(|e| e.to_string())?;
        if sensitive {
            for name in [
                "ExcludeClipboardContentFromMonitorProcessing",
                "CanIncludeInClipboardHistory",
                "CanUploadToCloudClipboard",
            ] {
                put(RegisterClipboardFormatW(&HSTRING::from(name)), &0u32.to_le_bytes())?;
            }
        }
        put(CF_UNICODETEXT, &wide)?;
        written(fingerprint(text));
        Ok(())
    })?;
    Ok(fingerprint(text))
}

/// Whether the open clipboard holds text with this fingerprint. An error if there is text that cannot be read.
unsafe fn open_clipboard_holds(expected: [u8; 32]) -> Result<bool, String> {
    if IsClipboardFormatAvailable(CF_UNICODETEXT).is_err() {
        return Ok(false);
    }
    let handle = GetClipboardData(CF_UNICODETEXT).map_err(|e| e.to_string())?;
    let memory = HGLOBAL(handle.0);
    let source = GlobalLock(memory) as *const u16;
    if source.is_null() {
        return Err("Could not read the clipboard.".into());
    }
    let all = std::slice::from_raw_parts(source, GlobalSize(memory) / 2);
    let length = all.iter().position(|&c| c == 0).unwrap_or(all.len());
    let text = String::from_utf16_lossy(&all[..length]);
    let _ = GlobalUnlock(memory);
    Ok(fingerprint(&text) == expected)
}

/// Empties the clipboard only if it still holds the value with this fingerprint.
pub fn clipboard_clear_if(owner: isize, expected: [u8; 32]) -> Result<bool, String> {
    with_clipboard(owner, || unsafe {
        if !open_clipboard_holds(expected)? {
            return Ok(false);
        }
        EmptyClipboard().map_err(|e| e.to_string())?;
        Ok(true)
    })
}

/// The real clipboard, as the watch over a copied secret sees it, from its own thread and without
/// an owner window. Every copy is made with the app's window, so the two exclude each other.
pub struct SystemClipboard<'a> {
    /// Asked while the clipboard is open: false once a newer copy has been made.
    pub still_wanted: &'a dyn Fn() -> bool,
}

impl crate::watch::Clipboard for SystemClipboard<'_> {
    fn sequence(&mut self) -> u32 {
        unsafe { GetClipboardSequenceNumber() }
    }
    fn holds(&mut self, fingerprint: [u8; 32]) -> Result<bool, String> {
        with_clipboard(0, || unsafe { open_clipboard_holds(fingerprint) })
    }
    fn clear_if(&mut self, fingerprint: [u8; 32]) -> Result<bool, String> {
        with_clipboard(0, || unsafe {
            if !(self.still_wanted)() || !open_clipboard_holds(fingerprint)? {
                return Ok(false);
            }
            EmptyClipboard().map_err(|e| e.to_string())?;
            Ok(true)
        })
    }
}

/// Milliseconds since Windows started, including the time it slept.
pub fn uptime_ms() -> u64 {
    unsafe { GetTickCount64() }
}

// ---- Browser ----

/// The caller must pass a checked http or https address: Windows would also start programs.
pub fn open_in_browser(owner: isize, address: &str) -> Result<(), String> {
    let result = unsafe {
        ShellExecuteW(
            Some(HWND(owner as _)),
            &HSTRING::from("open"),
            &HSTRING::from(address),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };
    // Documented: a value above 32 means success.
    if result.0 as isize > 32 {
        Ok(())
    } else {
        Err("Windows could not open the browser.".into())
    }
}

// ---- Windows Hello ----

pub fn hello_available() -> bool {
    UserConsentVerifier::CheckAvailabilityAsync()
        .and_then(|op| op.get())
        .map(|a| a == UserConsentVerifierAvailability::Available)
        .unwrap_or(false)
}

/// Shows the Windows Hello prompt in front of the given window. Blocks until the user answers.
pub fn hello_verify(owner: isize, message: &str) -> Result<bool, String> {
    let fail = |e: windows::core::Error| format!("Windows Hello failed: {e}");
    let interop = factory::<UserConsentVerifier, IUserConsentVerifierInterop>().map_err(fail)?;
    let operation: IAsyncOperation<UserConsentVerificationResult> =
        unsafe { interop.RequestVerificationForWindowAsync(HWND(owner as _), &HSTRING::from(message)) }.map_err(fail)?;
    Ok(operation.get().map_err(fail)? == UserConsentVerificationResult::Verified)
}
