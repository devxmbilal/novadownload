use crate::errors::{AppError, AppResult};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};
use tokio::io::AsyncWriteExt;
use tokio::process::Command;
use tracing::{error, info};

/// How long a successful media-info extraction is reused. Pasting the same
/// YouTube URL again (or the dialog re-triggering on blur) should be instant
/// instead of paying for another full yt-dlp extraction.
const INFO_CACHE_TTL: Duration = Duration::from_secs(10 * 60);
/// Hard cap for one extraction so a stuck network/YouTube check fails with a
/// clear message instead of leaving the dialog on "Analyzing..." forever.
const EXTRACT_TIMEOUT: Duration = Duration::from_secs(45);

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaFormat {
    pub format_id: String,
    pub format_note: Option<String>,
    pub ext: String,
    pub resolution: Option<String>,
    pub filesize: Option<i64>,
    pub filesize_approx: Option<i64>,
    pub tbr: Option<f64>,
    pub fps: Option<f64>,
    pub vcodec: Option<String>,
    pub acodec: Option<String>,
    pub has_video: bool,
    pub has_audio: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaInfo {
    pub id: String,
    pub title: String,
    pub url: String,
    pub thumbnail: Option<String>,
    pub duration: Option<f64>,
    pub uploader: Option<String>,
    pub extractor: String,
    pub formats: Vec<MediaFormat>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaDownloadRequest {
    pub url: String,
    pub format_id: String,
    pub is_audio_only: bool,
    pub directory: Option<String>,
    pub file_name: Option<String>,
    pub quality_label: Option<String>,
    pub thumbnail: Option<String>,
    pub file_size: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExtractorStatus {
    pub is_available: bool,
    pub binary_path: Option<String>,
    pub version: Option<String>,
}

#[derive(Clone, Default)]
pub struct ExtractorService {
    custom_path: Option<String>,
    cookies_browser: Arc<RwLock<Option<String>>>,
    /// Resolved yt-dlp path, cached so we don't spawn `yt-dlp --version`
    /// (a slow process start, especially under Windows antivirus) on every
    /// URL the user pastes.
    binary_cache: Arc<RwLock<Option<PathBuf>>>,
    /// Recent extraction results keyed by normalized URL + cookies browser.
    info_cache: Arc<RwLock<HashMap<String, (Instant, MediaInfo)>>>,
    /// Serializes first-run binary downloads so the startup pre-warm and a
    /// user-pasted URL don't download yt-dlp twice at the same time.
    ensure_lock: Arc<tokio::sync::Mutex<()>>,
}

/// yt-dlp executable name for this OS.
fn binary_file_name() -> &'static str {
    if cfg!(target_os = "windows") {
        "yt-dlp.exe"
    } else {
        "yt-dlp"
    }
}

/// Official standalone yt-dlp release asset for this OS/arch.
fn binary_download_url() -> &'static str {
    if cfg!(target_os = "windows") {
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe"
    } else if cfg!(target_os = "macos") {
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos"
    } else if cfg!(target_arch = "aarch64") {
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux_aarch64"
    } else {
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux"
    }
}

/// Arguments for a fast-failing metadata extraction. yt-dlp's defaults retry
/// a lot, which is why a slow/blocked YouTube check used to hang the dialog
/// for a very long time before showing anything.
fn build_extract_args(normalized_url: &str, cookie_args: &[String]) -> Vec<String> {
    let mut args: Vec<String> = vec![
        "--dump-single-json".to_string(),
        "--no-warnings".to_string(),
        "--no-playlist".to_string(),
        "--skip-download".to_string(),
        "--socket-timeout".to_string(),
        "15".to_string(),
        "--retries".to_string(),
        "2".to_string(),
        "--extractor-retries".to_string(),
        "2".to_string(),
    ];
    args.extend(cookie_args.iter().cloned());
    args.push(normalized_url.to_string());
    args
}

/// Normalize a user-selected browser name for yt-dlp's
/// `--cookies-from-browser` option. Returns None for "off"/unknown values.
fn normalize_cookies_browser(browser: &str) -> Option<String> {
    match browser.trim().to_lowercase().as_str() {
        "chrome" | "chromium" | "edge" | "brave" | "firefox" | "opera" | "vivaldi" | "whale" | "safari" => {
            Some(browser.trim().to_lowercase())
        }
        _ => None,
    }
}

impl ExtractorService {
    pub fn new(custom_path: Option<String>) -> Self {
        Self {
            custom_path,
            ..Self::default()
        }
    }

    /// Set (or clear) the browser yt-dlp should borrow cookies from.
    /// This is how YouTube's "Sign in to confirm you're not a bot" check is
    /// satisfied: the user stays logged in in their own browser, and yt-dlp
    /// reuses that browser session. NovaDownload itself never asks for a
    /// YouTube login.
    pub fn set_cookies_browser(&self, browser: &str) {
        if let Ok(mut slot) = self.cookies_browser.write() {
            *slot = normalize_cookies_browser(browser);
        }
    }

    /// yt-dlp arguments for cookie borrowing (empty when disabled).
    pub fn cookie_args(&self) -> Vec<String> {
        match &*self.cookies_browser.read().unwrap_or_else(|e| e.into_inner()) {
            Some(browser) => {
                vec!["--cookies-from-browser".to_string(), browser.clone()]
            }
            None => Vec::new(),
        }
    }

    fn cache_key(&self, normalized_url: &str) -> String {
        let browser = self
            .cookies_browser
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
            .unwrap_or_default();
        format!("{browser}\n{normalized_url}")
    }

    fn cached_info(&self, key: &str) -> Option<MediaInfo> {
        let cache = self.info_cache.read().unwrap_or_else(|e| e.into_inner());
        cache.get(key).and_then(|(at, info)| {
            if at.elapsed() < INFO_CACHE_TTL {
                Some(info.clone())
            } else {
                None
            }
        })
    }

    fn store_info(&self, key: String, info: &MediaInfo) {
        let mut cache = self.info_cache.write().unwrap_or_else(|e| e.into_inner());
        cache.retain(|_, (at, _)| at.elapsed() < INFO_CACHE_TTL);
        cache.insert(key, (Instant::now(), info.clone()));
    }

    /// Check if a URL looks like a supported media website (YouTube, TikTok, Facebook, Dailymotion, etc.) or media stream
    pub fn is_media_url(url: &str) -> bool {
        let u = url.to_lowercase();
        u.contains("youtube.com")
            || u.contains("youtu.be")
            || u.contains("tiktok.com")
            || u.contains("facebook.com")
            || u.contains("fb.watch")
            || u.contains("instagram.com")
            || u.contains("twitter.com")
            || u.contains("x.com")
            || u.contains("vimeo.com")
            || u.contains("reddit.com")
            || u.contains("dailymotion.com")
            || u.contains("dai.ly")
            || u.contains("twitch.tv")
            || u.contains("soundcloud.com")
            || u.contains("bilibili.com")
            || u.contains("pinterest.com")
            || u.contains(".m3u8")
            || u.contains(".mpd")
    }

    /// Normalize streaming / player URLs (e.g. geo.dailymotion.com embed player -> canonical dailymotion video URL)
    pub fn normalize_url(url: &str) -> String {
        let trimmed = url.trim();

        // 1. Dailymotion geo player / embed URLs:
        // Examples:
        // https://geo.dailymotion.com/player/xtv3w.html?video=x8xyz12
        // https://geo.dailymotion.com/player.html?video=k12345
        // https://www.dailymotion.com/embed/video/x8xyz12
        // https://dai.ly/x8xyz12
        if trimmed.contains("dailymotion.com") || trimmed.contains("dai.ly") {
            // Check query string for video=... or videoId=...
            if let Some(pos) = trimmed.find("video=") {
                let rest = &trimmed[pos + 6..];
                let vid_id = rest.split('&').next().unwrap_or(rest).split('#').next().unwrap_or(rest);
                if !vid_id.is_empty() {
                    let clean_id = vid_id.trim_matches(|c: char| !c.is_alphanumeric());
                    if !clean_id.is_empty() {
                        return format!("https://www.dailymotion.com/video/{}", clean_id);
                    }
                }
            }

            if let Some(pos) = trimmed.find("videoId=") {
                let rest = &trimmed[pos + 8..];
                let vid_id = rest.split('&').next().unwrap_or(rest).split('#').next().unwrap_or(rest);
                if !vid_id.is_empty() {
                    let clean_id = vid_id.trim_matches(|c: char| !c.is_alphanumeric());
                    if !clean_id.is_empty() {
                        return format!("https://www.dailymotion.com/video/{}", clean_id);
                    }
                }
            }

            // Check path for /embed/video/x... or /video/x... or /dai.ly/x...
            if let Some(pos) = trimmed.find("/video/") {
                let rest = &trimmed[pos + 7..];
                let vid_id = rest.split('?').next().unwrap_or(rest).split('#').next().unwrap_or(rest);
                if !vid_id.is_empty() {
                    let clean_id = vid_id.trim_matches(|c: char| !c.is_alphanumeric());
                    if !clean_id.is_empty() {
                        return format!("https://www.dailymotion.com/video/{}", clean_id);
                    }
                }
            }

            if let Some(pos) = trimmed.find("dai.ly/") {
                let rest = &trimmed[pos + 7..];
                let vid_id = rest.split('?').next().unwrap_or(rest).split('#').next().unwrap_or(rest);
                if !vid_id.is_empty() {
                    let clean_id = vid_id.trim_matches(|c: char| !c.is_alphanumeric());
                    if !clean_id.is_empty() {
                        return format!("https://www.dailymotion.com/video/{}", clean_id);
                    }
                }
            }
        }

        trimmed.to_string()
    }

    fn remember_binary(&self, path: PathBuf) -> PathBuf {
        if let Ok(mut slot) = self.binary_cache.write() {
            *slot = Some(path.clone());
        }
        path
    }

    /// Resolve path to yt-dlp executable (cached after the first lookup).
    pub async fn resolve_binary_path(&self, app: &AppHandle) -> Option<PathBuf> {
        if let Ok(slot) = self.binary_cache.read() {
            if let Some(cached) = slot.as_ref() {
                // "yt-dlp" is the PATH sentinel; anything else must exist.
                if cached.as_os_str() == "yt-dlp" || cached.exists() {
                    return Some(cached.clone());
                }
            }
        }

        if let Some(ref p) = self.custom_path {
            let path = PathBuf::from(p);
            if path.exists() {
                return Some(self.remember_binary(path));
            }
        }

        // 1. Check AppData / bin / yt-dlp[.exe]
        if let Ok(app_dir) = app.path().app_data_dir() {
            let app_bin = app_dir.join("bin").join(binary_file_name());
            if app_bin.exists() {
                return Some(self.remember_binary(app_bin));
            }
        }

        // 2. Check AppLocalData / bin / yt-dlp[.exe]
        if let Some(data_dir) = dirs::data_dir() {
            let roaming_bin = data_dir
                .join("NovaDownload")
                .join("bin")
                .join(binary_file_name());
            if roaming_bin.exists() {
                return Some(self.remember_binary(roaming_bin));
            }
        }

        // 3. Check system PATH (spawns a process, so only until first hit)
        let mut cmd = Command::new("yt-dlp");
        cmd.arg("--version");
        #[cfg(target_os = "windows")]
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
        if let Ok(output) = cmd.output().await {
            if output.status.success() {
                return Some(self.remember_binary(PathBuf::from("yt-dlp")));
            }
        }

        None
    }

    /// Get current extractor status (availability and version)
    pub async fn get_status(&self, app: &AppHandle) -> ExtractorStatus {
        if let Some(bin_path) = self.resolve_binary_path(app).await {
            let output = Command::new(&bin_path)
                .arg("--version")
                .output()
                .await;

            match output {
                Ok(out) if out.status.success() => {
                    let ver = String::from_utf8_lossy(&out.stdout).trim().to_string();
                    ExtractorStatus {
                        is_available: true,
                        binary_path: Some(bin_path.to_string_lossy().to_string()),
                        version: Some(ver),
                    }
                }
                _ => ExtractorStatus {
                    is_available: false,
                    binary_path: Some(bin_path.to_string_lossy().to_string()),
                    version: None,
                },
            }
        } else {
            ExtractorStatus {
                is_available: false,
                binary_path: None,
                version: None,
            }
        }
    }

    /// Automatically ensure the yt-dlp binary for this OS is downloaded and
    /// ready in AppData/bin. Called in the background at startup (pre-warm)
    /// so the first pasted YouTube URL doesn't wait for this download.
    pub async fn ensure_binary(&self, app: &AppHandle) -> AppResult<PathBuf> {
        if let Some(existing) = self.resolve_binary_path(app).await {
            return Ok(existing);
        }

        // Only one download at a time; waiters re-check afterwards.
        let _guard = self.ensure_lock.lock().await;
        if let Some(existing) = self.resolve_binary_path(app).await {
            return Ok(existing);
        }

        // Download the official standalone yt-dlp build for this OS.
        let app_dir = app
            .path()
            .app_data_dir()
            .unwrap_or_else(|_| dirs::data_dir().unwrap_or_else(|| PathBuf::from(".")).join("NovaDownload"));

        let bin_dir = app_dir.join("bin");
        tokio::fs::create_dir_all(&bin_dir)
            .await
            .map_err(|e| AppError::FileSystem(e.to_string()))?;

        let dest = bin_dir.join(binary_file_name());
        // Write to a temp name and rename, so a half-downloaded binary is
        // never picked up as "installed" by resolve_binary_path.
        let tmp_dest = bin_dir.join(format!("{}.download", binary_file_name()));
        info!("Downloading yt-dlp standalone binary to {:?}", dest);

        let client = Client::builder()
            .timeout(Duration::from_secs(120))
            .build()
            .unwrap_or_default();

        let response = client
            .get(binary_download_url())
            .send()
            .await
            .map_err(|e| AppError::Network(format!("Failed to download yt-dlp binary: {}", e)))?;

        if !response.status().is_success() {
            return Err(AppError::Network(format!(
                "Failed to download yt-dlp from GitHub: HTTP {}",
                response.status()
            )));
        }

        let bytes = response
            .bytes()
            .await
            .map_err(|e| AppError::Network(format!("Failed to read yt-dlp binary payload: {}", e)))?;

        let mut file = tokio::fs::File::create(&tmp_dest)
            .await
            .map_err(|e| AppError::FileSystem(e.to_string()))?;
        file.write_all(&bytes).await.map_err(|e| AppError::FileSystem(e.to_string()))?;
        file.flush().await.map_err(|e| AppError::FileSystem(e.to_string()))?;
        drop(file);

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = tokio::fs::set_permissions(&tmp_dest, std::fs::Permissions::from_mode(0o755)).await;
        }

        tokio::fs::rename(&tmp_dest, &dest)
            .await
            .map_err(|e| AppError::FileSystem(e.to_string()))?;

        info!("Successfully downloaded and installed yt-dlp at {:?}", dest);
        Ok(self.remember_binary(dest))
    }

    /// Extract media metadata and available formats for a video URL.
    /// Recent results for the same URL are served from cache, and the
    /// yt-dlp process is time-boxed so the dialog never hangs indefinitely.
    pub async fn extract_info(&self, app: &AppHandle, url: &str) -> AppResult<MediaInfo> {
        let normalized_url = Self::normalize_url(url);
        let cache_key = self.cache_key(&normalized_url);
        if let Some(cached) = self.cached_info(&cache_key) {
            return Ok(cached);
        }

        let bin_path = self.ensure_binary(app).await?;
        let args = build_extract_args(&normalized_url, &self.cookie_args());

        let mut cmd = Command::new(&bin_path);
        cmd.args(&args);
        #[cfg(target_os = "windows")]
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
        let output = tokio::time::timeout(EXTRACT_TIMEOUT, cmd.output())
            .await
            .map_err(|_| {
                AppError::Internal(format!(
                    "Timed out after {}s while fetching video info. Check your connection and try again; if YouTube is showing a sign-in check, enable Settings > Browser > 'Borrow cookies from' for the browser where you are logged in.",
                    EXTRACT_TIMEOUT.as_secs()
                ))
            })?
            .map_err(|e| AppError::Internal(format!("Failed to execute extractor: {}", e)))?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            error!("yt-dlp error: {}", stderr);
            let lower = stderr.to_lowercase();
            if lower.contains("sign in to confirm")
                || lower.contains("not a bot")
                || lower.contains("--cookies")
            {
                return Err(AppError::Internal(
                    "YouTube is asking for a sign-in (bot check). NovaDownload does not need its own login: go to Settings > Browser, enable 'Borrow cookies from' for the browser where you are logged in to YouTube, then retry. Or tap 'Switch to Direct Download'."
                        .to_string(),
                ));
            }
            return Err(AppError::Internal(format!(
                "Failed to extract video information: {}",
                stderr.lines().next().unwrap_or("Unknown extractor error")
            )));
        }

        let json_str = String::from_utf8_lossy(&output.stdout);
        let raw: serde_json::Value = serde_json::from_str(&json_str)
            .map_err(|e| AppError::Internal(format!("Failed to parse extractor output: {}", e)))?;

        let id = raw["id"].as_str().unwrap_or("media").to_string();
        let title = raw["title"].as_str().unwrap_or("Untitled Video").to_string();
        let thumbnail = raw["thumbnail"].as_str().map(|s| s.to_string());
        let duration = raw["duration"].as_f64();
        let uploader = raw["uploader"].as_str().or_else(|| raw["channel"].as_str()).map(|s| s.to_string());
        let extractor = raw["extractor_key"].as_str().or_else(|| raw["extractor"].as_str()).unwrap_or("generic").to_string();

        let mut formats: Vec<MediaFormat> = Vec::new();
        if let Some(raw_formats) = raw["formats"].as_array() {
            // Check if there are standard direct progressive / DASH formats (protocol http/https)
            let has_direct_formats = raw_formats.iter().any(|f| {
                let proto = f["protocol"].as_str().unwrap_or("");
                let fid = f["format_id"].as_str().unwrap_or("");
                (proto == "https" || proto == "http") && !fid.starts_with("sb")
            });

            for f in raw_formats {
                let format_id = match f["format_id"].as_str() {
                    Some(id) => id.to_string(),
                    None => continue,
                };

                // Skip storyboard / preview thumbnail formats
                if format_id.starts_with("sb") {
                    continue;
                }

                let protocol = f["protocol"].as_str().unwrap_or("https");
                let format_note = f["format_note"].as_str().map(|s| s.to_string());
                let is_m3u8 = protocol.contains("m3u8");
                let is_premium = format_note.as_deref().map(|n| n.to_lowercase().contains("premium")).unwrap_or(false);

                // If direct http/https formats exist, skip HLS/m3u8 manifests and premium variants
                // which have bloated bitrates and lack real stream filesizes
                if has_direct_formats && (is_m3u8 || is_premium) {
                    continue;
                }

                let ext = f["ext"].as_str().unwrap_or("mp4").to_string();
                let vcodec = f["vcodec"].as_str().filter(|&v| v != "none").map(|s| s.to_string());
                let acodec = f["acodec"].as_str().filter(|&a| a != "none").map(|s| s.to_string());
                let has_video = vcodec.is_some();
                let has_audio = acodec.is_some();

                // Skip formats that have neither video nor audio
                if !has_video && !has_audio {
                    continue;
                }

                let resolution = f["resolution"]
                    .as_str()
                    .map(|s| s.to_string())
                    .or_else(|| {
                        if let (Some(w), Some(h)) = (f["width"].as_i64(), f["height"].as_i64()) {
                            Some(format!("{}x{}", w, h))
                        } else if let Some(h) = f["height"].as_i64() {
                            Some(format!("{}p", h))
                        } else {
                            None
                        }
                    });

                let filesize = f["filesize"].as_i64();
                let mut filesize_approx = f["filesize_approx"].as_i64();
                let tbr = f["tbr"].as_f64();
                let fps = f["fps"].as_f64();

                if filesize.is_none() && filesize_approx.is_none() {
                    let bitrate = tbr
                        .or_else(|| {
                            let vbr = f["vbr"].as_f64().unwrap_or(0.0);
                            let abr = f["abr"].as_f64().unwrap_or(0.0);
                            if vbr + abr > 0.0 {
                                Some(vbr + abr)
                            } else {
                                None
                            }
                        })
                        .or_else(|| f["vbr"].as_f64())
                        .or_else(|| f["abr"].as_f64());

                    if let (Some(br), Some(dur)) = (bitrate, duration) {
                        if br > 0.0 && dur > 0.0 {
                            // Standard kbps to bytes: (br * 1000.0 / 8.0) * dur
                            filesize_approx = Some(((br * 1000.0 / 8.0) * dur) as i64);
                        }
                    }
                }

                formats.push(MediaFormat {
                    format_id,
                    format_note,
                    ext,
                    resolution,
                    filesize,
                    filesize_approx,
                    tbr,
                    fps,
                    vcodec,
                    acodec,
                    has_video,
                    has_audio,
                });
            }
        }

        // Calculate standard audio stream size to combine with video-only streams (e.g. YouTube DASH)
        // yt-dlp by default selects standard audio stream ~128kbps (e.g. itag 140 m4a or 251 opus)
        let standard_audio_size = formats
            .iter()
            .filter(|f| f.has_audio && !f.has_video)
            .filter_map(|f| {
                let sz = f.filesize.or(f.filesize_approx).unwrap_or(0);
                if sz > 0 {
                    // Check if audio bitrate is standard (e.g. <= 256kbps or reasonable)
                    let abr = f.tbr.unwrap_or(128.0);
                    Some((abr, sz))
                } else {
                    None
                }
            })
            // Prefer audio around 128-160kbps, which matches yt-dlp default bestaudio
            .min_by(|a, b| {
                let diff_a = (a.0 - 128.0).abs();
                let diff_b = (b.0 - 128.0).abs();
                diff_a.partial_cmp(&diff_b).unwrap_or(std::cmp::Ordering::Equal)
            })
            .map(|(_, sz)| sz)
            .unwrap_or(0);

        if standard_audio_size > 0 {
            for f in &mut formats {
                // ONLY add audio size if this format has video and DOES NOT already have audio
                if f.has_video && !f.has_audio {
                    if let Some(ref mut sz) = f.filesize {
                        *sz += standard_audio_size;
                    } else if let Some(ref mut approx) = f.filesize_approx {
                        *approx += standard_audio_size;
                    } else if duration.is_some() {
                        f.filesize_approx = Some(standard_audio_size);
                    }
                }
            }
        }

        let info = MediaInfo {
            id,
            title,
            url: url.to_string(),
            thumbnail,
            duration,
            uploader,
            extractor,
            formats,
        };
        self.store_info(cache_key, &info);
        Ok(info)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_normalize_cookies_browser() {
        assert_eq!(normalize_cookies_browser("chrome").as_deref(), Some("chrome"));
        assert_eq!(normalize_cookies_browser(" Firefox ").as_deref(), Some("firefox"));
        assert_eq!(normalize_cookies_browser("EDGE").as_deref(), Some("edge"));
        assert_eq!(normalize_cookies_browser(""), None);
        assert_eq!(normalize_cookies_browser("not-a-browser"), None);
    }

    #[test]
    fn test_build_extract_args_fast_fail() {
        let args = build_extract_args(
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            &["--cookies-from-browser".to_string(), "chrome".to_string()],
        );
        // Fast-fail limits must be present so extraction can't hang forever.
        let has_pair = |flag: &str, value: &str| {
            args.windows(2).any(|w| w[0] == flag && w[1] == value)
        };
        assert!(has_pair("--socket-timeout", "15"));
        assert!(has_pair("--retries", "2"));
        assert!(has_pair("--extractor-retries", "2"));
        assert!(has_pair("--cookies-from-browser", "chrome"));
        // URL stays last so it can't be swallowed as a flag value.
        assert_eq!(args.last().map(String::as_str), Some("https://www.youtube.com/watch?v=dQw4w9WgXcQ"));
    }

    #[test]
    fn test_binary_name_matches_os() {
        if cfg!(target_os = "windows") {
            assert_eq!(binary_file_name(), "yt-dlp.exe");
            assert!(binary_download_url().ends_with("/yt-dlp.exe"));
        } else {
            assert_eq!(binary_file_name(), "yt-dlp");
            assert!(!binary_download_url().ends_with(".exe"));
        }
    }

    #[test]
    fn test_is_media_url() {
        assert!(ExtractorService::is_media_url("https://www.youtube.com/watch?v=dQw4w9WgXcQ"));
        assert!(ExtractorService::is_media_url("https://youtu.be/dQw4w9WgXcQ"));
        assert!(ExtractorService::is_media_url("https://vm.tiktok.com/ZM8abc/"));
        assert!(ExtractorService::is_media_url("https://twitter.com/user/status/123456789"));
        assert!(ExtractorService::is_media_url("https://x.com/user/status/123456789"));
        assert!(ExtractorService::is_media_url("https://vimeo.com/76979871"));
        assert!(!ExtractorService::is_media_url("https://example.com/file.zip"));
        assert!(!ExtractorService::is_media_url("http://localhost:3000/download/100mb"));
    }
}
