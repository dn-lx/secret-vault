Key Vault - test version
========================

Stores API keys and passwords on YOUR PC, encrypted. Nothing is sent anywhere.

Please test with made-up values first.

START
  1. Right-click the downloaded .zip, choose "Extract All".
  2. Double-click KeyVault.exe.
  3. Windows may say "Windows protected your PC". That is because this test
     version is not code-signed. Only continue if you got the file from someone
     you trust: click "More info", then "Run anyway".

Needs Windows 10 or 11. Nothing else to install.

USE
  New entry      add an API key or password
  Show / Copy    secrets are hidden; a copied secret is cleared after 30 seconds
  Back up        save a password-protected copy of everything
  Restore        load a backup (also on another PC)
  Export .env    for developers; the exported file is NOT encrypted

GOOD TO KNOW
  - Your data only opens with your Windows account on this PC. Make a backup
    before reinstalling Windows or changing PC.
  - If an administrator resets your Windows password (not a normal password
    change), the data may become unreadable. Another reason to keep a backup.
  - Data is stored in %APPDATA%\KeyVault. To remove everything, delete
    KeyVault.exe and that folder.

Please report: anything confusing, anything that fails, and your Windows version.
