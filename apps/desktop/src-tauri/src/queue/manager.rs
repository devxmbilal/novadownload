use crate::database::Database;
use crate::downloader::DownloadEngine;
use crate::models::DownloadStatus;
use crate::settings::SettingsManager;
use std::time::Duration;
use tauri::AppHandle;
use tokio::time::sleep;
use tracing::info;

#[derive(Clone)]
pub struct QueueManager {
    db: Database,
    engine: DownloadEngine,
    settings_mgr: SettingsManager,
}

impl QueueManager {
    pub fn new(db: Database, engine: DownloadEngine, settings_mgr: SettingsManager) -> Self {
        Self { db, engine, settings_mgr }
    }

    pub fn start_queue_worker(&self, app: AppHandle) {
        let qm = self.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                qm.process_queues(app.clone()).await;
                sleep(Duration::from_secs(2)).await;
            }
        });
    }

    async fn process_queues(&self, app: AppHandle) {
        let downloads = match self.db.list_downloads().await {
            Ok(d) => d,
            Err(_) => return,
        };

        let active_count = downloads
            .iter()
            .filter(|d| d.status == DownloadStatus::Downloading)
            .count();

        // Respect the user's "Max Concurrent Downloads" setting (previously
        // hardcoded to 3 here, so the settings control did nothing).
        let settings = self.settings_mgr.get_settings().await;
        let max_concurrent: usize = (settings.max_concurrent_downloads as usize).max(1);

        if active_count < max_concurrent {
            let slots_available = max_concurrent - active_count;
            let mut started = 0;

            for dl in downloads.iter() {
                if started >= slots_available {
                    break;
                }

                // Media (yt-dlp) downloads are started by the media command
                // path, not the chunk engine, so the queue worker must skip
                // them instead of calling engine.start_download on them.
                if dl.download_type.starts_with("media") {
                    continue;
                }

                if dl.status == DownloadStatus::Queued || dl.status == DownloadStatus::Pending {
                    info!("Auto-starting queued download {}", dl.id);
                    if self.engine.start_download(app.clone(), &dl.id).await.is_ok() {
                        started += 1;
                    }
                }
            }
        }
    }
}
