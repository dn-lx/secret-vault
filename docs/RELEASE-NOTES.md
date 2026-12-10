First release of Secret Vault: passwords and secrets, kept encrypted on your own PC.

## Download

| File | Use it for |
|---|---|
| **SecretVault-1.0.0-setup.exe** | Normal installation (recommended). Installs for your user, no administrator rights needed. |
| SecretVault-1.0.0-portable.zip | Running without installing. |
| SecretVault-1.0.0-unsigned.msix | Microsoft Store submission only; it cannot be installed by double-clicking. |
| SHA256SUMS.txt | Checksums of the files above. |

The app is **not code-signed**, so Windows SmartScreen shows "Windows protected your PC". Click **More info → Run anyway**.

## What is in it

- Two separate areas: **Passwords** (logins) and **Secrets** (API keys, tokens, connection strings)
- Search, show/hide, one-click copy; copied secrets leave the clipboard after 30 seconds and stay out of clipboard history
- Password generator
- Encrypted backup and restore, also to another PC
- `.env` export for secrets
- Optional Windows Hello lock
- Light and dark theme
- No account, no server, no telemetry
