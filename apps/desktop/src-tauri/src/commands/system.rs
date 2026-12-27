use crate::models::{DownloadStatus, SystemStats};
use crate::state::AppState;
use serde::Serialize;
use std::path::PathBuf;
use tauri::{AppHandle, Manager, State};

#[derive(Debug, Clone, Serialize)]
pub struct ExtensionPaths {
    pub chrome: String,
    pub firefox: String,
    pub chrome_exists: bool,
    pub firefox_exists: bool,
}

/// Locate the bundled browser-extension folders so the first-run setup
/// dialog can tell the user exactly which folder to "Load unpacked".
/// Installed builds ship them as Tauri resources (`extensions/chrome`,
/// `extensions/firefox`); in development we fall back to the extension
/// build output in the monorepo.
#[tauri::command]
pub fn get_extension_paths(app: AppHandle) -> ExtensionPaths {
    let resource_dir = app
        .path()
        .resource_dir()
        .unwrap_or_else(|_| PathBuf::from("."));

    let resolve = |browser: &str| -> (String, bool) {
        let candidates = [
            resource_dir.join("extensions").join(browser),
            // Dev fallback: apps/extension/dist/<browser> relative to
            // apps/desktop/src-tauri (compile-time path, only exists on
            // the developer's machine).
            PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../../extension/dist")).join(browser),
        ];
        for candidate in &candidates {
            if candidate.join("manifest.json").exists() {
                return (candidate.to_string_lossy().to_string(), true);
            }
        }
        // Not built/bundled yet: still report where it will live so the UI
        // can explain instead of showing an empty path.
        (
            candidates[0].to_string_lossy().to_string(),
            false,
        )
    };

    let (chrome, chrome_exists) = resolve("chrome");
    let (firefox, firefox_exists) = resolve("firefox");
    ExtensionPaths {
        chrome,
        firefox,
        chrome_exists,
        firefox_exists,
    }
}

#[tauri::command]
pub async fn open_file_or_dir(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let win_path = path.replace('/', "\\");
        let p = std::path::Path::new(&win_path);
        let target = if p.exists() {
            win_path.clone()
        } else if let Some(parent) = p.parent() {
            parent.to_string_lossy().replace('/', "\\")
        } else {
            win_path.clone()
        };
        let _ = std::process::Command::new("cmd")
            .args(&["/c", "start", "", &target])
            .spawn()
            .or_else(|_| {
                std::process::Command::new("explorer")
                    .arg(&target)
                    .spawn()
            })
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn show_in_folder(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let win_path = path.replace('/', "\\");
        let p = std::path::Path::new(&win_path);
        if p.exists() {
            if p.is_dir() {
                let _ = std::process::Command::new("explorer")
                    .raw_arg(format!("\"{}\"", win_path))
                    .spawn()
                    .map_err(|e| e.to_string())?;
            } else {
                let _ = std::process::Command::new("explorer")
                    .raw_arg(format!("/select,\"{}\"", win_path))
                    .spawn()
                    .map_err(|e| e.to_string())?;
            }
        } else if let Some(parent) = p.parent() {
            let parent_win = parent.to_string_lossy().replace('/', "\\");
            let _ = std::process::Command::new("explorer")
                .raw_arg(format!("\"{}\"", parent_win))
                .spawn()
                .map_err(|e| e.to_string())?;
        } else {
            let _ = std::process::Command::new("explorer")
                .raw_arg(format!("\"{}\"", win_path))
                .spawn()
                .map_err(|e| e.to_string())?;
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        if let Some(parent) = std::path::Path::new(&path).parent() {
            let parent_str = parent.to_string_lossy().to_string();
            open_file_or_dir(parent_str).await?;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn get_system_stats(state: State<'_, AppState>) -> Result<SystemStats, String> {
    let downloads = state.db.list_downloads().await.map_err(|e| e.to_string())?;

    let total = downloads.len();
    let mut active = 0;
    let mut completed = 0;
    let mut failed = 0;
    let mut current_speed = 0.0;
    let mut total_bytes = 0i64;

    for d in &downloads {
        total_bytes += d.downloaded_size;
        match d.status {
            DownloadStatus::Downloading => {
                active += 1;
                current_speed += d.speed;
            }
            DownloadStatus::Completed => {
                completed += 1;
            }
            DownloadStatus::Failed => {
                failed += 1;
            }
            _ => {}
        }
    }

    Ok(SystemStats {
        total_downloads: total,
        active_downloads: active,
        completed_downloads: completed,
        failed_downloads: failed,
        current_download_speed: current_speed,
        total_bytes_downloaded: total_bytes,
    })
}

#[tauri::command]
pub async fn recover_downloads(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    state.db.recover_interrupted_downloads().await.map_err(|e| e.to_string())
}
