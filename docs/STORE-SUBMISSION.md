# Publishing to the Microsoft Store

Nothing here has been done yet. These are steps for you, because they need your identity, your agreement to Microsoft's terms and possibly payment.

## 1. Developer account

Register at <https://partner.microsoft.com/dashboard> as an individual or a company. Check the current registration fee there; it differs between the two and Microsoft has changed it over time. Identity verification can take a few days.

## 2. Reserve a name

In Partner Center: **Apps and games → New product → MSIX or PWA app**, then reserve a name.

"Key Vault" is probably taken, and it is easy to confuse with Microsoft's "Azure Key Vault". Pick something distinctive.

## 3. Copy your identity values

Open the product → **Product management → Product identity**. You need:

- Package/Identity/Name
- Package/Identity/Publisher (starts with `CN=`)
- Package/Properties/PublisherDisplayName

## 4. Build the package with those values

```powershell
powershell -ExecutionPolicy Bypass -File scripts\build.ps1 -Version 1.0.0 -DisplayName "Your reserved name" -IdentityName "12345Publisher.YourApp" -Publisher "CN=XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX" -PublisherDisplayName "Your publisher name"
```

Upload `dist\KeyVault-1.0.0-unsigned.msix`. Unsigned is correct: the Store signs it, so you do not need to buy a certificate.

The window title still says "Key Vault"; if you pick another name, change `Title` in `src\App\MainWindow.xaml` and the heading text there too.

## 5. Fill in the submission

| Section | What to enter |
|---|---|
| Pricing and availability | Free (or your choice), markets |
| Properties | Category: Security, or Utilities & tools. Privacy policy URL: publish [PRIVACY.md](PRIVACY.md) on a web page you control, with your contact address filled in |
| Age ratings | Answer the questionnaire (no objectionable content, no data sharing) |
| Packages | The `.msix` from step 4 |
| Store listing | Description, at least one screenshot (1366×768 or larger, so maximise the window first; use made-up entries), 300×300 logo: `packaging\Assets\StoreListing300.png` |
| Restricted capability `runFullTrust` | "Classic desktop (WPF) application packaged as MSIX. Full trust is required to run a Win32 desktop process. The app uses Windows DPAPI to encrypt a local file and does not access the network." |
| Notes for certification | "No account needed. Click New entry, type any made-up values, Save." |

Submit. Certification usually takes a few business days and may come back with questions.

## Before you submit

- **The package has been built but never installed.** Installing an unsigned MSIX needs Developer Mode or a trusted certificate. Test it first with a private audience / package flight in Partner Center, or run the Windows App Certification Kit from the Windows SDK.
- In the Store version, Windows may keep the app's data in a package-private folder that is **removed on uninstall**. Mention backups in your listing. To move from the portable version, use Back up and Restore.
- For every update, raise `-Version`.

## If you want to skip the SmartScreen warning outside the Store

You would need to code-sign `KeyVault.exe` with a certificate from a certificate authority, or a Microsoft signing service. Both cost money and require identity verification. New certificates can still show the warning until they build up reputation.
