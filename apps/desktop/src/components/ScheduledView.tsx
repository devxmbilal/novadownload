import React, { useCallback, useEffect, useState } from 'react';
import { Calendar, Trash2 } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { useDownloadStore } from '../stores/downloadStore';

interface Schedule {
  id: string;
  download_id: string | null;
  queue_id: string | null;
  start_at: string | null;
  end_at: string | null;
  days_of_week: string;
  enabled: boolean;
}

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function formatTime(iso: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '-';
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const ScheduledView: React.FC = () => {
  const { downloads } = useDownloadStore();
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [downloadId, setDownloadId] = useState('');
  const [time, setTime] = useState('22:00');
  const [selectedDays, setSelectedDays] = useState<string[]>(DAYS);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const list = await invoke<Schedule[]>('list_schedules');
      setSchedules(list);
      setError(null);
    } catch (e: any) {
      setError(e?.toString() || 'Failed to load schedules');
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const candidates = downloads.filter((d) =>
    ['queued', 'pending', 'paused', 'failed'].includes(d.status),
  );

  const toggleDay = (day: string) => {
    setSelectedDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort(),
    );
  };

  const handleCreate = async () => {
    if (!downloadId) {
      setError('Pick a download to schedule first.');
      return;
    }
    if (selectedDays.length === 0) {
      setError('Pick at least one day.');
      return;
    }
    try {
      await invoke('create_schedule', {
        downloadId,
        startTime: time,
        daysOfWeek: DAYS.filter((d) => selectedDays.includes(d)).join(','),
      });
      await refresh();
    } catch (e: any) {
      setError(e?.toString() || 'Failed to create schedule');
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await invoke('delete_schedule', { scheduleId: id });
      await refresh();
    } catch (e: any) {
      setError(e?.toString() || 'Failed to delete schedule');
    }
  };

  const fileNameFor = (id: string | null) =>
    downloads.find((d) => d.id === id)?.file_name || '(deleted download)';

  return (
    <div className="flex-1 overflow-y-auto p-4 bg-background text-xs">
      <div className="max-w-2xl mx-auto space-y-4">
        <div className="flex items-center gap-2">
          <Calendar className="w-4 h-4 text-primary" />
          <h2 className="text-sm font-semibold text-foreground">Scheduled Downloads</h2>
        </div>

        <p className="text-muted-foreground">
          Pick a queued, paused or failed download and a start time. NovaDownload will
          start it automatically at that time on the selected days. A schedule fires
          once and then disables itself.
        </p>

        {error && (
          <div className="px-3 py-2 rounded-md bg-rose-500/10 border border-rose-500/30 text-rose-400">
            {error}
          </div>
        )}

        <div className="p-3 rounded-lg bg-card/60 border border-border space-y-3">
          <div className="space-y-1.5">
            <label htmlFor="schedule-download" className="font-semibold text-foreground">Download</label>
            <select
              id="schedule-download"
              value={downloadId}
              onChange={(e) => setDownloadId(e.target.value)}
              className="w-full px-3 py-2 rounded-md bg-secondary/60 border border-border focus:border-primary outline-none cursor-pointer text-foreground"
            >
              <option value="">Select a queued / paused / failed download…</option>
              {candidates.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.file_name} ({d.status})
                </option>
              ))}
            </select>
            {candidates.length === 0 && (
              <p className="text-muted-foreground">
                No queued, paused or failed downloads right now. Pause a download first, then schedule it here.
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="schedule-time" className="font-semibold text-foreground">Start time</label>
            <input
              id="schedule-time"
              type="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className="px-3 py-2 rounded-md bg-secondary/60 border border-border focus:border-primary outline-none text-foreground font-mono"
            />
          </div>

          <div className="space-y-1.5">
            <span className="font-semibold text-foreground">Days</span>
            <div className="flex flex-wrap gap-1.5">
              {DAYS.map((day) => {
                const active = selectedDays.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => toggleDay(day)}
                    className={`px-2.5 py-1 rounded-full font-semibold cursor-pointer transition ${
                      active
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-secondary text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {day}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            onClick={handleCreate}
            className="px-3 py-1.5 rounded-md bg-primary hover:bg-primary/90 text-primary-foreground font-semibold cursor-pointer"
          >
            Add schedule
          </button>
        </div>

        <div className="space-y-2">
          {schedules.length === 0 ? (
            <p className="text-muted-foreground text-center py-6">No schedules yet.</p>
          ) : (
            schedules.map((s) => (
              <div
                key={s.id}
                className="flex items-center justify-between gap-3 p-3 rounded-lg bg-card/60 border border-border"
              >
                <div className="min-w-0">
                  <div className="font-medium text-foreground truncate">{fileNameFor(s.download_id)}</div>
                  <div className="text-muted-foreground">
                    {formatTime(s.start_at)} · {s.days_of_week || 'Every day'} ·{' '}
                    {s.enabled ? <span className="text-emerald-400 font-semibold">Enabled</span> : 'Disabled (fired)'}
                  </div>
                </div>
                <button
                  onClick={() => handleDelete(s.id)}
                  className="p-1.5 rounded hover:bg-rose-500/20 text-muted-foreground hover:text-rose-400 cursor-pointer flex-shrink-0"
                  title="Delete schedule"
                  aria-label="Delete schedule"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
