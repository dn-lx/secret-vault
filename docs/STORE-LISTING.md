# Microsoft Store listing text

Copy each part into the field of the same name in Partner Center. Plain text only: the Store shows no formatting and does not allow links in the description.

## Description

```text
Secret Vault keeps your passwords and API keys on your own PC, encrypted. There is no account, no server and no subscription, and the app makes no network connections.

TWO AREAS
Passwords holds your logins. Secrets holds API keys, tokens and connection strings, each with the name it has in a .env file.

QUICK TO USE
Search as you type, copy with one click, and open a login's website in your browser. One login can have several websites. A built-in generator makes strong passwords from 8 to 64 characters.

CAREFUL WITH YOUR SECRETS
Values stay hidden until you ask to see them. A copied password is cleared from the clipboard after 30 seconds and kept out of clipboard history. You can also have the app ask for Windows Hello (face, fingerprint or PIN) when it starts and after 10 minutes without use.

MAKE A BACKUP
Your vault opens only with your Windows account on this PC, and uninstalling the app can delete it. Save an encrypted backup file with a password of your choice before you uninstall the app, reinstall Windows or change PC. The app reminds you when your last backup is out of date. A forgotten backup password cannot be recovered.

GOOD TO KNOW
Secret Vault does not sync between devices and does not fill in passwords in your browser. Exported .env files are not encrypted. The source code is public, and the app has not had an independent security audit.
```

## What's new in this version

Version 1.2.0:

```text
- Copy the username or password straight from the selected entry, with its buttons or with Ctrl+B and Ctrl+C.
- A countdown shows when the copied value is cleared from the clipboard.
- A copied password is cleared even if another program used the clipboard meanwhile, or while you close the app.
- Clearer password generator, error messages and backup password rules.
```

## Product features

One per field:

```text
Separate areas for passwords and for API keys and tokens
Stored encrypted on your own PC, with no account and no network connections
Several websites per login, each with its own Open and Copy button
Password generator from 8 to 64 characters
Copied passwords are cleared from the clipboard after 30 seconds
Optional lock with Windows Hello
Encrypted backup and restore, also to another PC
Export of your secrets to a .env file for development
Light and dark theme, search and keyboard shortcuts
```

## Short description

```text
Keep your passwords and API keys on your own PC, encrypted. No account, no server, no network connections. With password generator, Windows Hello lock and encrypted backup.
```

## Search terms

One per field:

```text
password manager
password vault
offline passwords
API keys
password generator
env file
secrets
```

## Images

In `packaging/store/`, 1920×1080. After a build, `node tests/store-screenshots.mjs` takes them again, with made-up entries only.

| File | Caption |
|---|---|
| `1-passwords.png` | Your logins in one place, with several websites per entry |
| `2-secrets.png` | API keys and tokens in their own area |
| `3-generator.png` | Strong passwords from the built-in generator |
| `4-backup.png` | Encrypted backup with a password you choose |
| `5-dark.png` | Dark theme |
| `icon-300.png` | Store logo, 1:1 app tile icon (300×300); no caption |

## Other fields

| Field | Value |
|---|---|
| Copyright | Leave empty, or your publisher name |
| Applicable license terms | Leave empty to use the Store's standard terms, or `https://github.com/dn-lx/secret-vault/blob/main/LICENSE` |
| Website | `https://secret-vault.dnlx.net/` |
| Support contact | `https://github.com/dn-lx/secret-vault/issues` |
| Privacy policy | `https://github.com/dn-lx/secret-vault/blob/main/docs/PRIVACY.md` |
