# Publishing to the Microsoft Store

Nothing here has been done yet. These steps need your identity, your agreement to Microsoft's terms and possibly payment.

## 1. Developer account

Register at <https://partner.microsoft.com/dashboard>. Check the current fee there. Identity verification can take a few days.

## 2. Reserve a name

**Apps and games → New product → MSIX or PWA app**, then reserve a name. If "Secret Vault" is taken, pick another.

## 3. Copy your identity values

Product → **Product management → Product identity**:

- Package/Identity/Name
- Package/Identity/Publisher (starts with `CN=`)
- Package/Properties/PublisherDisplayName

## 4. Build the package with those values

```powershell
powershell -ExecutionPolicy Bypass -File scripts\build.ps1 -DisplayName "Your reserved name" -IdentityName "12345Publisher.YourApp" -Publisher "CN=XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX" -PublisherDisplayName "Your publisher name"
```

Upload `dist\SecretVault-<version>-unsigned.msix`. Unsigned is correct: the Store signs it.

## 5. Fill in the submission

| Section | What to enter |
|---|---|
| Pricing and availability | Free (or your choice), markets |
| Properties | Category: Security, or Utilities & tools. Privacy policy URL: `https://github.com/dn-lx/secret-vault/blob/main/docs/PRIVACY.md` |
| Age ratings | Answer the questionnaire (no objectionable content, no data sharing) |
| Packages | The `.msix` from step 4 |
| Store listing | Description, screenshots (at least 1366×768, so maximise the window; use made-up entries), logo from `src-tauri\icons\icon.png` |
| Restricted capability `runFullTrust` | "Desktop application packaged as MSIX. Full trust is required to run a Win32 desktop process. The app uses Windows DPAPI to encrypt a local file and does not access the network." |
| Notes for certification | "No account needed. Click New, type any made-up values, Save." |

## Before you submit

- **The MSIX has been built but never installed.** Test it with a private audience in Partner Center, or run the Windows App Certification Kit.
- The package expects the WebView2 runtime, which Windows 11 and updated Windows 10 already have.
- In the Store version, Windows may keep the app's data in a package-private folder that is removed on uninstall. Mention backups in the listing.
- Raise the version for every update.
