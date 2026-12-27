# Releasing NovaDownload (with auto-update)

Installed copies update themselves from GitHub Releases: on startup the app
checks
`https://github.com/devxmbilal/novadownload/releases/latest/download/latest.json`,
downloads a newer **signed** build in the background, and prompts the user to
restart to install it. About > Check for Updates does the same manually.

Tauri's updater only installs artifacts signed with the private key that
matches `plugins.updater.pubkey` in `apps/desktop/src-tauri/tauri.conf.json`.
There is no unsigned fallback — that is deliberate, it stops anyone else from
pushing an "update" to your users.

## One-time setup: signing keypair + GitHub secrets

> If a keypair was already generated and its public key is the `pubkey` in
> `tauri.conf.json`, keep using that private key. Generating a new keypair
> means already-installed copies (which trust the old public key) can never
> auto-update to builds signed with the new key — they would need one manual
> reinstall.

1. Generate the keypair once, on your own machine, and back the private key
   up somewhere safe (password manager). **Never commit it, never paste it
   into chat/issues.**

   ```bash
   cd apps/desktop
   npx tauri signer generate -w ~/.tauri/novadownload.key
   ```

   This writes `~/.tauri/novadownload.key` (private, password-protected) and
   prints/writes the public key.

2. Put the **contents** of the public key (not a file path) into
   `plugins.updater.pubkey` in `apps/desktop/src-tauri/tauri.conf.json`.
   It must match the private key used in CI, or updates will fail signature
   verification.

3. In the GitHub repo, go to **Settings > Secrets and variables > Actions**
   and add:

   | Secret | Value |
   | --- | --- |
   | `TAURI_SIGNING_PRIVATE_KEY` | Contents of the private key file |
   | `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | The password you chose for it (empty string if none) |

The release workflow **fails loudly** if `TAURI_SIGNING_PRIVATE_KEY` is
missing, instead of silently publishing installers that can never update.

## Cutting a release

1. Bump the version everywhere it appears, keeping them identical:
   - `package.json` (root, `apps/desktop`, `apps/extension`)
   - `apps/desktop/src-tauri/tauri.conf.json` (`version`)
   - `apps/desktop/src-tauri/Cargo.toml` (`version`)
   - extension manifest versions in `apps/extension/vite.chrome.config.ts`
     and `vite.firefox.config.ts`
2. Commit, then tag and push:

   ```bash
   git tag v1.4.0
   git push origin v1.4.0
   ```

   (Or run the Release workflow manually and enter the tag, e.g. `v1.4.0`.)

3. The workflow verifies the tag matches the app version, builds the browser
   extension, bundles it into every installer, builds signed updater
   artifacts, and publishes the release with `latest.json` plus
   `novadownload-extension-chrome.zip` / `novadownload-extension-firefox.zip`.

Every release that should reach installed copies **must** bump the version
and use a matching `vX.Y.Z` tag — the updater only offers a build whose
version is newer than the installed one.

## Local builds

`bundle.createUpdaterArtifacts` is `false` in the repo config so local
unsigned builds (`npm run tauri:build`) keep working without the signing
key. The release workflow flips it to `true` in CI. To test signed artifacts
locally, set it to `true` and export both `TAURI_SIGNING_PRIVATE_KEY` and
`TAURI_SIGNING_PRIVATE_KEY_PASSWORD` before building (`.env` files are not
read by the Tauri CLI for this).
