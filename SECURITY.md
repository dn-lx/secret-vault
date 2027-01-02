# Security

## Supported version

Only the newest version gets fixes: the one in the [Microsoft Store](https://apps.microsoft.com/detail/9NXRHV8DFK1T) or the [latest release](https://github.com/dn-lx/secret-vault/releases/latest) on GitHub. The Store updates its version for you. The setup file and the portable version do not tell you about new versions, because Secret Vault makes no network connections. To hear about them, choose **Watch → Custom → Releases** on GitHub.

## Report a security problem

Do not describe the problem in a public issue.

1. Open the [Security tab](https://github.com/dn-lx/secret-vault/security). If it shows **Report a vulnerability**, use that button. Only the maintainer sees the report.
2. If there is no button, open an [issue](https://github.com/dn-lx/secret-vault/issues/new) that says only that you want to report a security problem. The maintainer will arrange a private way to talk.

Never send real passwords, keys, `vault.dat` or backup files. Useful details are the version, the steps, and what someone could do with the problem.

There is no promised response time.

## What to know

- The [README](README.md#security) lists what the app protects against and what it does not.
- The app has not had an independent security audit.
- Microsoft signs the Store version. The setup file and the portable version on GitHub are not code-signed. `SHA256SUMS.txt` in each release finds a damaged download, not a release published by an attacker.
