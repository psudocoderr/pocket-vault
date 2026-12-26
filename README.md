# Pocket Vault

Pocket Vault is a personal-alpha, local-first password vault for Chromium desktop. It stores logins, cards, secure notes, and developer secrets in an encrypted local repository. There is no account, backend, analytics, or hosted sync service.

## Screenshots

All data shown is made up.

![Vault with an item list and a login's details](docs/screenshots/vault.png)

| Unlock | Dark mode |
| --- | --- |
| ![Unlock screen shaped like a key tag](docs/screenshots/unlock.png) | ![Vault in dark mode](docs/screenshots/vault-dark.png) |
| **Edit a login** | **Password generator** |
| ![Editing a login](docs/screenshots/edit-login.png) | ![Password generator](docs/screenshots/generator.png) |
| **Password health** | **Settings** |
| ![Reused and weak passwords](docs/screenshots/health.png) | ![Settings](docs/screenshots/settings.png) |

<img src="docs/screenshots/mobile.png" alt="Item list on a phone" width="260"> <img src="docs/screenshots/mobile-detail.png" alt="Login details on a phone" width="260">

Password health looks for reused passwords and applies a few simple rules for weak ones. It runs on your device and does not check for leaked passwords.

## Run it

```bash
npm install
npm run dev
```

Use `npm run build` for a production build. The static site is written to `dist/` and can be served by a static host over HTTPS; the app does not require a backend.

## Deployment notes

- Browser vault data is stored locally under the site origin. Changing the deployed hostname creates a separate browser vault; use encrypted export/import to move data between origins.
- Folder sync requires Chromium desktop. Other browsers can use encrypted export/import.
- This is a personal alpha, not an independently audited password manager. Review the security boundary below before relying on it for important credentials.
- Netlify settings are in `netlify.toml`: Node 22, `npm run build`, `dist`, and baseline security headers.

## Tests

```bash
npm test                                 # unit tests: crypto, generator, revision merging, repository validation
npx playwright install chromium          # once
npm run e2e                              # end-to-end tests against a production build
```

The end-to-end tests cover create/unlock, edit/delete/restore, export/import, auto-lock, a two-device sync conflict, and repair of a damaged sync folder. They stand in for the native folder picker with a private in-browser folder and copy files between two browser profiles to play the part of the cloud drive. To use an installed Chromium instead of Playwright's, set `PW_CHROMIUM=/path/to/chromium`.

To refresh the screenshots, run `npm run dev` and then `npm run screenshots` in a second terminal.

CI (`.github/workflows/ci.yml`) runs lint, unit tests, the production build and the end-to-end tests on every push and pull request.

## How data is protected

- A master password derives an Argon2id key using a unique salt.
- That key wraps a random vault key; changing the master password only needs to rewrap the vault key.
- Record revisions use XChaCha20-Poly1305 authenticated encryption through libsodium.
- IndexedDB stores vault contents only as encrypted headers and revisions. It also keeps a link to the chosen sync folder, sync bookkeeping, the last export date and an optional vault name. These are not encrypted, and the name is visible before unlocking. The unlocked vault exists in memory and automatically locks after five minutes of inactivity.
- **There is no recovery path.** Losing the master password means losing access to the encrypted data.

## Sync and backup

Click **Sync folder** in a Chromium desktop browser and select a folder managed by your own cloud-drive client. The folder is remembered on this device after the first successful sync; the browser may ask you to allow access again, and Settings lets you choose another one. Pocket Vault writes a small header plus opaque `.pvr` encrypted revision files to that folder. The drive provider sees only ciphertext.

Use **Export encrypted backup** in Settings, and import on the unlock screen, for backups or browsers without folder access. The app reminds you when the vault has changed and the last export from this device is more than 14 days old. Never edit repository files manually.

### Conflicts and damaged folders

- If two devices change the same item before syncing, both versions are kept and the vault screen shows them side by side so you can keep one or both. The choice syncs like any other edit.
- Revision files are immutable. A sync only accepts a new revision if it authenticates with the vault key, and never overwrites one this device already has.
- A damaged header or revision file in the folder is rewritten from the local copy, and a file that is still uploading is skipped until the next sync.
- If revisions or the header that were present at the last sync have gone missing or gone backwards, the app warns that the folder may have been rolled back and restores them.

## Security boundary

This project protects encrypted files copied from a device or cloud folder. It does not protect against a compromised machine, malicious browser extension, keylogger, screen capture, or a maliciously modified app build. It is not independently audited and should not yet be treated as a replacement for an established production password manager.

The local companion/API integration, autofill, attachments, and shared vaults are deliberately out of scope for this alpha. Login records can store a Base32 TOTP setup key, or an `otpauth://totp/` link with its own digits, period and algorithm, and generate the current code locally. The setup key is encrypted as part of the login record; Pocket Vault does not enroll with or contact the authenticator provider.

Import supports Chrome password CSV files and unencrypted Bitwarden JSON exports. It previews supported items, skips duplicates already in the vault, and imports accepted items in one encrypted revision. Supported Bitwarden items are logins, secure notes, and payment cards; other item types are reported as skipped. Password-protected Bitwarden exports are not supported. Provider export files contain readable secrets, so delete the source file after import.
