# Publishing to the Microsoft Store

Secret Vault is in the Store since January 2027 as [Secret Vault Desktop, 9NXRHV8DFK1T](https://apps.microsoft.com/detail/9NXRHV8DFK1T). The account, the name and the identity exist, so an update needs only steps 3 to 5: raise the version, build the package with the identity values, and start a new submission in [Partner Center](https://partner.microsoft.com/dashboard/apps-and-games/overview). Steps 1 and 2 are kept for a new product.

## 1. Developer account

Register at <https://storedeveloper.microsoft.com> with a personal Microsoft account. It is free. An individual account needs a government ID and a selfie, and is meant for apps you publish outside your business or profession; otherwise choose a company account.

## 2. Reserve a name

In [Partner Center](https://partner.microsoft.com/dashboard/apps-and-games/overview): **New product → MSIX or PWA app**, then reserve a name. If "Secret Vault" is taken, pick another, for example "Secret Vault Desktop".

## 3. Copy your identity values

Product → **Product management → Product identity**:

- Package/Identity/Name
- Package/Identity/Publisher (starts with `CN=`)
- Package/Properties/PublisherDisplayName

These are not secret; every Store package contains them.

## 4. Build the package with those values

```powershell
powershell -ExecutionPolicy Bypass -File scripts\build.ps1 -DisplayName "Your reserved name" -IdentityName "12345Publisher.YourApp" -Publisher "CN=XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX" -PublisherDisplayName "Your publisher name"
```

Upload `dist\SecretVault-unsigned.msix`. Unsigned is correct: the Store signs it. The package from GitHub Releases has placeholder values and is refused by the Store.

## 5. Fill in the submission

| Section | What to enter |
|---|---|
| Pricing and availability | Free (or your choice), markets |
| Properties | Category: Security, or Utilities & tools. Website, support contact and privacy policy: see [STORE-LISTING.md](STORE-LISTING.md#other-fields) |
| Age ratings | Answer the questionnaire: no objectionable content, no contact between users, no data sharing, no purchases |
| Packages | The `.msix` from step 4 |
| Store listing | Texts and images from [STORE-LISTING.md](STORE-LISTING.md) |
| Restricted capability `runFullTrust` | "Desktop application packaged as MSIX. Full trust is required to run a Win32 desktop process. The app uses Windows DPAPI to encrypt a local file and does not access the network." |
| Notes for certification | "No account needed. Click New, type any made-up values, Save." |

Raise the version for every update.

## What has been tested

`tests/store-package.ps1` runs on every push, on a throwaway GitHub machine. It installs the package and runs all window checks inside it, then checks where the vault is kept:

| Situation | Result |
|---|---|
| New user | The vault is in the package's private folder, not in `%APPDATA%\SecretVault` |
| Update | Entries stay |
| Uninstall | **The vault is deleted.** The listing tells people to make a backup first |
| Someone who already uses the setup version | Both versions use the same vault in `%APPDATA%\SecretVault`; uninstalling the Store version keeps it |

The Windows App Certification Kit was run once by hand on 1.1.0: overall result **pass**. One test inside it, *Blocked executables*, is marked as failed because the program contains the names of Windows functions that start other programs, and of `cmd.exe`. It did not change the overall result.

Not tested: Windows Hello inside the package, which needs a real PC.

The package expects the WebView2 runtime, which Windows 11 and updated Windows 10 already have.
