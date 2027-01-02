# Changelog

Dates are the release dates in UTC. Downloads are under [Releases](https://github.com/dn-lx/secret-vault/releases).

## [1.2.0](https://github.com/dn-lx/secret-vault/releases/tag/v1.2.0) - 2027-01-02

- Username and password can be copied straight from the selected entry, with its buttons or with Ctrl+B and Ctrl+C.
- A countdown shows when the copied value is cleared from the clipboard, and the app says when it is gone.
- A copied password is cleared even if another program used the clipboard meanwhile, or while you close the app.
- Selecting part of a shown password copies just that part, and clears it like a whole one.
- Clearer password generator, error messages next to the field, and backup password rules.
- An empty vault and a search without results now say what to do next.

## [1.1.0](https://github.com/dn-lx/secret-vault/releases/tag/v1.1.0) - 2026-12-27

- An entry can have several websites, each with its own Open and Copy button. Pasting a list adds them all.
- Passwords can be copied straight from the list.
- Save and Cancel stay visible in long forms.
- The sidebar shows when you last made a backup and whether anything has changed since.
- The backup password fields have Show/Hide buttons.
- Arrow keys move through the list.
- Download files have the same name in every release.

Do not go back to 1.0.0 after adding several websites: it keeps only the first website of an entry once it saves.

## [1.0.0](https://github.com/dn-lx/secret-vault/releases/tag/v1.0.0) - 2026-12-10

- First release: separate areas for passwords and secrets, password generator, encrypted backup and restore, `.env` export, optional Windows Hello lock, light and dark theme.
