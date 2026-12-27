use crate::database::Database;
use crate::downloader::DownloadEngine;
use crate::models::DownloadStatus;
use chrono::{Datelike, Timelike, Utc};
use std::time::Duration;
use tauri::AppHandle;
use tokio::time::sleep;
use tracing::info;

#[derive(Clone)]
pub struct SchedulerService {
    db: Database,
    engine: DownloadEngine,
}

impl SchedulerService {
    pub fn new(db: Database, engine: DownloadEngine) -> Self {
        Self { db, engine }
    }

    pub fn start_scheduler_worker(&self, app: AppHandle) {
        let sched = self.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                sched.check_schedules(&app).await;
                sleep(Duration::from_secs(30)).await;
            }
        });
    }

    async fn check_schedules(&self, app: &AppHandle) {
        let schedules = match self.db.list_schedules().await {
            Ok(list) => list,
            Err(e) => {
                tracing::warn!("Scheduler could not load schedules: {}", e);
                return;
            }
        };

        let now = Utc::now();
        let today = match now.weekday() {
            chrono::Weekday::Mon => "Mon",
            chrono::Weekday::Tue => "Tue",
            chrono::Weekday::Wed => "Wed",
            chrono::Weekday::Thu => "Thu",
            chrono::Weekday::Fri => "Fri",
            chrono::Weekday::Sat => "Sat",
            chrono::Weekday::Sun => "Sun",
        };
        let now_mins = now.hour() * 60 + now.minute();

        for schedule in schedules.iter().filter(|s| s.enabled) {
            // Day-of-week gate (empty means every day).
            if !schedule.days_of_week.is_empty()
                && !schedule.days_of_week.split(',').any(|d| d.trim() == today)
            {
                continue;
            }

            // Time-window gate: only the time-of-day of start_at/end_at is
            // significant, so a schedule means "start at HH:MM on these days".
            if let Some(start_at) = schedule.start_at {
                let start_mins = start_at.hour() * 60 + start_at.minute();
                if now_mins < start_mins {
                    continue;
                }
            }
            if let Some(end_at) = schedule.end_at {
                let end_mins = end_at.hour() * 60 + end_at.minute();
                if now_mins > end_mins {
                    continue;
                }
            }

            let Some(download_id) = schedule.download_id.clone() else {
                continue;
            };

            let download = match self.db.get_download(&download_id).await {
                Ok(Some(dl)) => dl,
                _ => continue,
            };

            // Media (yt-dlp) downloads are started by the media command
            // path, not the chunk engine; never hand them to the engine.
            if download.download_type.starts_with("media") {
                continue;
            }

            if matches!(
                download.status,
                DownloadStatus::Queued
                    | DownloadStatus::Pending
                    | DownloadStatus::Paused
                    | DownloadStatus::Failed
            ) {
                info!(
                    "Scheduler starting download {} (schedule {})",
                    download_id, schedule.id
                );
                let _ = self.engine.start_download(app.clone(), &download_id).await;
            }

            // One-shot: disable after firing so the worker does not try to
            // start the same download again on every 30s tick. The schedule
            // stays listed (disabled) and can be deleted from the UI.
            let _ = self.db.set_schedule_enabled(&schedule.id, false).await;
        }
    }
}
