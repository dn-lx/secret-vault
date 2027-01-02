# Secret Vault

Keep your passwords and API keys on your own PC, encrypted. No account, no server, no network access.

[**Get it from the Microsoft Store**](https://apps.microsoft.com/detail/9NXRHV8DFK1T) · [Setup file](https://github.com/dn-lx/secret-vault/releases/latest) · [Website](https://dn-lx.github.io/secret-vault/) · Windows 10 and 11

![Passwords area](docs/screenshots/passwords.png)

![Secrets area, dark theme](docs/screenshots/dark.png)

## Features

- **Two areas.** *Passwords* for logins, *Secrets* for API keys, tokens and connection strings
- **Several websites per login.** Open or copy each one; paste a list to add them all
- **Hidden by default.** Press the eye to show a value
- **Safe copy.** Copied secrets are cleared from the clipboard after 30 seconds and kept out of clipboard history (Win+V) and cloud clipboard
- **Password generator** (8–64 characters)
- **Encrypted backup and restore**, also to another PC, with a reminder when your last backup is out of date
- **`.env` export** of your secrets, for development
- **Windows Hello lock** (optional): face, fingerprint or PIN on start and after 10 minutes without use
- Search, keyboard shortcuts, light and dark theme

## Install

**From the Microsoft Store (recommended).** Get [Secret Vault Desktop](https://apps.microsoft.com/detail/9NXRHV8DFK1T). Microsoft signs it, so Windows shows no warning, and the Store keeps it up to date.

**Make a backup before you uninstall the Store version.** Windows deletes its vault together with the app. If you used the setup version first, both share the vault in `%APPDATA%\SecretVault`, and it stays.

**With the setup file.**

1. Download [SecretVault-setup.exe](https://github.com/dn-lx/secret-vault/releases/latest/download/SecretVault-setup.exe) (all files are under [Releases](https://github.com/dn-lx/secret-vault/releases/latest)).
2. Run it. It installs for your user only; no administrator rights needed.
3. Start **Secret Vault** from the Start menu.

Prefer not to install? Take the `portable.zip`, extract it and run `secret-vault.exe`.

**Windows will warn you.** The setup file is not code-signed, so SmartScreen says "Windows protected your PC": click **More info → Run anyway**. PCs with *Smart App Control* turned on may block unsigned apps completely.

To uninstall the setup version, use Windows Settings → Apps. Your data stays in `%APPDATA%\SecretVault`; delete that folder to remove it too.

## Shortcuts

| Keys | Action |
|---|---|
| Ctrl+N | New entry |
| Ctrl+S | Save |
| Esc | Cancel editing |
| Ctrl+F | Search |
| Ctrl+1 / Ctrl+2 | Passwords / Secrets |
| ↑ / ↓ | Move through the list |
| Ctrl+C | Copy the password or secret of the selected entry |
| Ctrl+B | Copy its username |

## Security

Your vault is `%APPDATA%\SecretVault\vault.dat` (a new Store installation keeps it in the app's private folder instead), encrypted with the Windows Data Protection API (DPAPI). The previous version is kept as `vault.dat.bak`.

**It only opens with your Windows account on this PC.** Make a backup before reinstalling Windows, changing PC or deleting your account. A password reset forced by an administrator can also make the data unreadable.

| Protects against | Does not protect against |
|---|---|
| Someone copying the vault file | Malware running under your Windows account |
| Other users of the same PC | Someone using your PC while you are signed in and the app is unlocked |
| Someone reading the disk of a lost PC | A weak backup password |

- The Windows Hello lock guards the app window. It does not add a second layer of encryption.
- Backups use AES-256-CBC with HMAC-SHA256; the key is derived from your password with PBKDF2-SHA256 (600,000 rounds). A forgotten backup password cannot be recovered.
- An exported `.env` file is plain text. Delete it when you are done.
- The app has not had an independent security audit.

Found a security problem? Please follow [SECURITY.md](SECURITY.md) and do not describe it in a public issue.

## Coming from Key Vault (the earlier preview)

On first start, Secret Vault copies your entries from `%APPDATA%\KeyVault`. The old data is left as it is. Old `.kvbackup` files can be restored too.

## Build from source

Needs [Node.js](https://nodejs.org), [Rust](https://rustup.rs) and the Visual Studio C++ Build Tools.

```powershell
powershell -ExecutionPolicy Bypass -File scripts\build.ps1
```

This runs the tests and writes the installer, portable zip, MSIX and checksums to `dist\`.

| Command | Does |
|---|---|
| `npm run dev` | Runs the app while developing |
| `npm test` | Tests encryption, storage, backup and export |
| `npm run e2e` | Drives the built app's window with made-up entries (overwrites your clipboard; `python tests/isolated.py node tests/e2e.mjs` leaves it alone) |

To try the app without touching your real vault: `secret-vault.exe --data C:\some\empty\folder`.

## Releasing a new version

1. Set the version in `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and `package.json`; update `docs/RELEASE-NOTES.md` and `CHANGELOG.md`.
2. Commit, then `git tag v1.1.0` and `git push origin main v1.1.0`.

GitHub Actions tests, builds and publishes the release.

## Layout

```
ui/           the window: HTML, CSS, JavaScript (no framework)
src-tauri/    Rust: encryption, storage, backup, clipboard, Windows Hello
tests/        end-to-end test and compatibility fixture
scripts/      build and MSIX packaging
docs/         website, release notes, privacy policy, Microsoft Store guide
```

Publishing an update to the Microsoft Store: see [docs/STORE-SUBMISSION.md](docs/STORE-SUBMISSION.md) and [docs/STORE-LISTING.md](docs/STORE-LISTING.md). Want to help? See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
