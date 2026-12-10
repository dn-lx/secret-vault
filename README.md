# Key Vault

A small Windows app that keeps API keys and passwords on your own PC, encrypted. No account, no server, no network access.

- Add, edit, delete and search entries (name, type, user name, secret, notes)
- Secrets are hidden until you press **Show**
- **Copy secret** keeps the value out of clipboard history (Win+V) and clears it after 30 seconds
- Optional **Windows Hello** prompt on start
- Password-protected **backup and restore**, also to another PC
- **Export .env** for developers (unencrypted, with a warning)

Runs on Windows 10 (1809 or later) and Windows 11. Nothing else to install.

## Install

There is no installer to run. The app is one small file.

1. Take `dist\KeyVault-1.0.0-portable.zip` (or just `dist\KeyVault.exe`).
2. Extract it to any folder you like.
3. Double-click `KeyVault.exe`. Right-click it → **Pin to Start** if you want.

To uninstall, delete the exe. To also delete your data, delete the folder `%APPDATA%\KeyVault`.

## Share it with testers

Send them `dist\KeyVault-1.0.0-portable.zip`. It includes a short "READ ME FIRST" file.

**They will see a Windows SmartScreen warning** ("Windows protected your PC") because the app is not code-signed. They have to click **More info → Run anyway**. On some Windows 11 PCs with **Smart App Control** turned on, an unsigned app is blocked with no "Run anyway" button, and some antivirus tools are suspicious of new unsigned files. Publishing through the Microsoft Store avoids this, because Microsoft signs the package. See [docs/STORE-SUBMISSION.md](docs/STORE-SUBMISSION.md).

## Use

| Do this | How |
|---|---|
| Add an entry | **New entry** (Ctrl+N), fill in, **Save** (Ctrl+S) |
| Find an entry | Type in the search box (Ctrl+F). Searches name, user name and notes, not secrets |
| Use a secret | Select it, **Copy secret**, paste within 30 seconds |
| Multi-line key (PEM etc.) | Tick **Show secret** while editing, then paste |
| Lock on start | Tick **Ask for Windows Hello on start** (needs a Windows Hello PIN, face or fingerprint) |
| Back up | **Back up…**, choose a password of 10+ characters, save the `.kvbackup` file |
| Restore | **Restore…**, pick the file, enter its password. Adds missing entries; where both have an entry, the newer one wins. Nothing is deleted |
| Developer export | **Export .env…** writes API key entries (not passwords) as `NAME='value'` |

## Where your data is, and how safe it is

Everything is in `%APPDATA%\KeyVault\vault.dat`, encrypted with the Windows Data Protection API (DPAPI). The previous version is kept as `vault.dat.bak`.

**The vault only opens with your Windows account on this PC.** Copying the file elsewhere is useless. Before reinstalling Windows, changing PC or deleting your Windows account, **make a backup**. A forced password reset by an administrator can also make DPAPI data unreadable.

Protects against: someone copying the file, other users of the same PC, someone reading the disk of a lost PC.

Does **not** protect against: malware running under your account, or someone using your PC while you are signed in. The Windows Hello prompt only guards the app window; it does not add a second layer of encryption.

Backup files are encrypted with AES-256 and a key derived from your password (PBKDF2-SHA256, 600,000 rounds). A forgotten backup password cannot be recovered.

An exported `.env` file is plain text. Delete it when you are done.

## Build and test

Uses only the C# compiler and libraries that ship with Windows; no Visual Studio, .NET SDK or packages.

```powershell
powershell -ExecutionPolicy Bypass -File scripts\build.ps1
```

This runs the tests, then writes to `dist\`:

| File | For |
|---|---|
| `KeyVault.exe` | running directly |
| `KeyVault-1.0.0-portable.zip` | sending to testers |
| `KeyVault-1.0.0-unsigned.msix` | the Microsoft Store (cannot be double-click installed while unsigned) |

Tests only (encryption round trip, storage, backup, export):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\test.ps1
```

End-to-end check of the real window with made-up entries. Needs an unlocked desktop, takes about a minute, overwrites your clipboard; don't touch the mouse or keyboard while it runs:

```powershell
powershell -STA -ExecutionPolicy Bypass -File tests\ui-smoke.ps1 -WorkDir "$env:TEMP\keyvault-smoke-$(Get-Random)"
```

To try the app without touching your real vault, start it with `KeyVault.exe --data C:\some\empty\folder`.

## Layout

```
src\Core      encryption, storage, backup, .env export
src\App       window, clipboard handling, Windows Hello
tests         unit tests and the UI check
scripts       build, test, icon and MSIX packaging
packaging     Store manifest and icons
docs          Store guide, privacy policy, note for testers
```
