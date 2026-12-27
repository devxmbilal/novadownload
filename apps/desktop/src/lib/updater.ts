// Central update check used both at startup (silent result) and from the
// About menu's manual "Check for Updates" item (result shown to the user).

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/**
 * Checks the GitHub Releases update endpoint. When a newer signed version
 * is available, asks the user, installs it, and relaunches the app.
 * Returns a short human-readable status message. Never throws.
 */
export async function checkForUpdatesInteractive(): Promise<string> {
  if (!isTauriRuntime()) {
    return 'Update check is only available in the desktop app.';
  }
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
      return `Update ${update.version} is ready whenever you are (About > Check for Updates).`;
    }
    await update.downloadAndInstall();
    const { relaunch } = await import('@tauri-apps/plugin-process');
    await relaunch();
    return 'Updating…';
  } catch (e: any) {
    const detail = e?.message || String(e);
    return `Could not check for updates yet (${detail}). Signed update releases are not published yet.`;
  }
}
