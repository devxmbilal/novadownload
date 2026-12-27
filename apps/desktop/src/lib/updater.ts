// Central update check used at startup (silent, downloads in the
// background, then prompts to restart) and from the About menu's manual
// "Check for Updates" item (result shown to the user).
//
// Updates come from the signed `latest.json` attached to each GitHub
// release (see docs/releasing.md). The app only installs artifacts signed
// with the private key matching `plugins.updater.pubkey` in
// tauri.conf.json.

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

// Guards against the startup check and a manual check running at once.
let updateInProgress = false;

/**
 * Startup flow: check silently, download any update in the background
 * without blocking the UI, then ask the user to restart to install it.
 * Never throws and never prompts when already up to date or when the
 * update endpoint is unreachable (e.g. no signed release published yet).
 */
export async function checkForUpdatesInBackground(): Promise<void> {
  if (!isTauriRuntime() || updateInProgress) return;
  updateInProgress = true;
  try {
    const { check } = await import('@tauri-apps/plugin-updater');
    const update = await check();
    if (!update) return;

    // Download first, ask later: by the time the prompt appears the
    // update is ready to install immediately.
    await update.download();

    const proceed = window.confirm(
      `NovaDownload ${update.version} has been downloaded. Restart now to install it?`,
    );
    if (!proceed) {
      // Keep the downloaded update for this session only; the next launch
      // will check (and download) again. Manual check also still works.
      await update.close().catch(() => {});
      return;
    }
    await update.install();
    // On Windows install() exits the app and the installer relaunches it;
    // on macOS/Linux we relaunch explicitly.
    const { relaunch } = await import('@tauri-apps/plugin-process');
    await relaunch();
  } catch (e) {
    // Silent at startup: offline, or no signed latest.json published yet.
    console.info('Background update check skipped:', e);
  } finally {
    updateInProgress = false;
  }
}

/**
 * Manual flow (About > Check for Updates): checks, asks, installs, and
 * relaunches. Returns a short human-readable status message. Never throws.
 */
export async function checkForUpdatesInteractive(): Promise<string> {
  if (!isTauriRuntime()) {
    return 'Update check is only available in the desktop app.';
  }
  if (updateInProgress) {
    return 'An update check is already in progress.';
  }
  updateInProgress = true;
  try {
    const { check } = await import('@tauri-apps/plugin-updater');
    const update = await check();
    if (!update) {
      return 'You are up to date.';
    }
    const proceed = window.confirm(
      `NovaDownload ${update.version} is available. Update now? The app will restart after updating.`,
    );
    if (!proceed) {
      await update.close().catch(() => {});
      return `Update ${update.version} is ready whenever you are (About > Check for Updates).`;
    }
    await update.downloadAndInstall();
    const { relaunch } = await import('@tauri-apps/plugin-process');
    await relaunch();
    return 'Updating…';
  } catch (e: any) {
    const detail = e?.message || String(e);
    return `Could not check for updates yet (${detail}). Signed update releases may not be published yet — see docs/releasing.md.`;
  } finally {
    updateInProgress = false;
  }
}
