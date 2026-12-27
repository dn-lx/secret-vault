# Secret Vault privacy policy

Secret Vault does not collect, send or share any data.

- Everything you enter is stored only on your own computer, encrypted for your Windows account.
- The app makes no network connections. It has no analytics, ads or accounts.
- When you press **Open** next to a website, the app hands that address to your default browser, which then visits it.
- Backup and export files are created only when you ask, in the place you choose. Exported `.env` files are not encrypted.
- Windows Hello, if you turn it on, is handled entirely by Windows. The app only learns whether the check succeeded.
- To delete your data, delete your entries, or uninstall the app and delete the folder `%APPDATA%\SecretVault`. If you installed it from the Microsoft Store, uninstalling normally deletes your data; the folder exists only if you have also used the version from GitHub.

The app displays its window with Microsoft Edge WebView2, a Windows component with its own update and diagnostic settings. The installer may download it from Microsoft if it is missing.

Contact: open an issue at <https://github.com/dn-lx/secret-vault/issues>
