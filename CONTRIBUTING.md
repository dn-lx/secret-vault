# Contributing to Secret Vault

Thank you for helping. Secret Vault is open source under the [MIT license](LICENSE), and your changes are shared under the same license.

## Report a bug or suggest something

Open an [issue](https://github.com/dn-lx/secret-vault/issues). Issues are public, so never include passwords, keys, `vault.dat`, backup files or your email address. For a security problem, follow [SECURITY.md](SECURITY.md) instead.

For a larger change, open an issue first so we can agree on it before you spend time on it.

## Make a change

1. Fork the repository and start a branch from `main`. The README lists the [tools you need](README.md#build-from-source).
2. Make the smallest complete change.
3. Run the checks from the repository root:

   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\build.ps1
   npm run e2e
   ```

   The first tests and builds the app. The second drives its window with made-up entries in a temporary folder, and overwrites your clipboard.
4. Open a pull request to `main`. Say what changed and how you tested it. GitHub runs the tests and the build again.

## Rules for the code

- The app makes no network connections. Do not add any.
- The window gets a password or key only when the user shows or edits it, never as part of a list.
- Version 1 vaults and backups must stay readable. Add a test when you change what is stored.
- If a change stores something new or hands data to another program, add it to the [privacy policy](docs/PRIVACY.md).
- Use made-up values in tests and screenshots. Never put real secrets into files.
