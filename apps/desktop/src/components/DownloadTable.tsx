import React from 'react';
import {
  Play,
  Pause,
  Folder,
  Trash2,
  File,
  Video,
  Music,
  FileText,
  Image as ImageIcon,
  Archive,
  Cpu,
  RotateCcw,
  ExternalLink,
} from 'lucide-react';
import { useDownloadStore } from '../stores/downloadStore';
import { useUIStore } from '../stores/uiStore';
import { formatBytes, formatSpeed, formatEta, getCategoryFromFilename } from '../lib/utils';
import { Download, DownloadStatus } from '../types';
import { invoke } from '@tauri-apps/api/core';

export const DownloadTable: React.FC = () => {
  const {
    downloads,
    selectedId,
    activeCategory,
    activeStatus,
    searchQuery,
    setSelectedId,
    setSearchQuery,
    fetchDownloads,
    error,
    pauseDownload,
    resumeDownload,
    deleteDownload,
  } = useDownloadStore();

  const { openContextMenu, openAddDialog } = useUIStore();

  // Filter downloads
  const filteredDownloads = downloads.filter((d) => {
    // Status filter
    if (activeStatus !== 'all' && d.status !== activeStatus) {
      return false;
    }

    // Category filter
    if (activeCategory !== 'All') {
      const cat = getCategoryFromFilename(d.file_name, d.mime_type);
      if (cat !== activeCategory) return false;
    }

    // Search filter
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchName = d.file_name.toLowerCase().includes(q);
      const matchUrl = d.url.toLowerCase().includes(q);
      if (!matchName && !matchUrl) return false;
    }

    return true;
  });

  const getFileIcon = (fileName: string, mimeType?: string | null) => {
    const cat = getCategoryFromFilename(fileName, mimeType);
    switch (cat) {
      case 'Videos':
        return <Video className="w-4 h-4 text-purple-400" />;
      case 'Music':
        return <Music className="w-4 h-4 text-pink-400" />;
      case 'Documents':
        return <FileText className="w-4 h-4 text-blue-400" />;
      case 'Images':
        return <ImageIcon className="w-4 h-4 text-emerald-400" />;
      case 'Archives':
        return <Archive className="w-4 h-4 text-amber-400" />;
      case 'Programs':
        return <Cpu className="w-4 h-4 text-indigo-400" />;
      default:
        return <File className="w-4 h-4 text-muted-foreground" />;
    }
  };

  const getStatusBadge = (status: DownloadStatus, fileExists?: boolean) => {
    switch (status) {
      case 'downloading':
        return (
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-primary/15 text-primary border border-primary/20 animate-pulse-subtle">
            <span className="w-1.5 h-1.5 rounded-full bg-primary animate-ping" />
            Downloading
          </span>
        );
      case 'completed':
        if (fileExists === false) {
          return (
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-500/15 text-rose-400 border border-rose-500/25 shadow-sm"
              title="File does not exist on disk (deleted from folder)"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-rose-400" />
              Not Exist
            </span>
          );
        }
        return (
          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 text-emerald-500 border border-emerald-500/20">
            Completed
          </span>
        );
      case 'paused':
        return (
          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/15 text-amber-500 border border-amber-500/20">
            Paused
          </span>
        );
      case 'failed':
        return (
          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-500/15 text-rose-500 border border-rose-500/20">
            Failed
          </span>
        );
      case 'queued':
        return (
          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-500/15 text-indigo-400 border border-indigo-500/20">
            Queued
          </span>
        );
      case 'pending':
        return (
          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-muted text-muted-foreground border border-border">
            Pending
          </span>
        );
      case 'processing':
        return (
          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-sky-500/15 text-sky-400 border border-sky-500/20">
            Processing
          </span>
        );
      case 'merging':
        return (
          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-violet-500/15 text-violet-400 border border-violet-500/20">
            Merging
          </span>
        );
      case 'cancelled':
        return (
          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-muted text-muted-foreground border border-border">
            Cancelled
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium bg-muted text-muted-foreground">
            {status}
          </span>
        );
    }
  };

  const handleRowContextMenu = (e: React.MouseEvent, id: string) => {
    e.preventDefault();
    setSelectedId(id);
    openContextMenu(e.clientX, e.clientY, id);
  };

  const handleOpenFile = (path: string, fileExists?: boolean) => {
    if (fileExists === false) {
      alert('This file does not exist on disk (it was deleted or moved from the folder).');
      return;
    }
    invoke('open_file_or_dir', { path });
  };

  const handleShowInFolder = (path: string) => {
    invoke('show_in_folder', { path });
  };

  const formatDuration = (startStr?: string | null, endStr?: string | null) => {
    if (!startStr) return '-';
    try {
      const start = new Date(startStr).getTime();
      const end = endStr ? new Date(endStr).getTime() : Date.now();
      const diffSec = Math.max(1, Math.round((end - start) / 1000));
      if (diffSec < 60) return `${diffSec}s`;
      const mins = Math.floor(diffSec / 60);
      const secs = diffSec % 60;
      return `${mins}m ${secs}s`;
    } catch {
      return '-';
    }
  };

  const formatDateTime = (dateStr?: string | null) => {
    if (!dateStr) return '-';
    try {
      const d = new Date(dateStr);
      return d.toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return dateStr;
    }
  };

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-background">
      {error && (
        <div className="flex items-center justify-between gap-3 px-3 py-2 bg-rose-500/10 border-b border-rose-500/30 text-rose-400 text-xs">
          <span className="truncate" title={error}>
            Could not load downloads: {error}
          </span>
          <button
            onClick={() => fetchDownloads()}
            className="flex-shrink-0 px-2 py-1 rounded bg-rose-500/20 hover:bg-rose-500/30 font-semibold cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}
      {/* Table Content */}
      <div className="flex-1 overflow-auto">
        <table className="w-full text-left text-xs border-collapse">
          <thead className="sticky top-0 bg-card/90 backdrop-blur-md text-muted-foreground border-b border-border/80 z-10 select-none">
            <tr>
              <th className="py-2.5 px-3 font-semibold w-64">File Name</th>
              <th className="py-2.5 px-2 font-semibold w-24">Status</th>
              <th className="py-2.5 px-3 font-semibold w-40">Progress</th>
              <th className="py-2.5 px-2 font-semibold w-20">Size</th>
              <th className="py-2.5 px-2 font-semibold w-20">Downloaded</th>
              <th className="py-2.5 px-2 font-semibold w-24">Speed</th>
              <th className="py-2.5 px-2 font-semibold w-20">Time / ETA</th>
              <th className="py-2.5 px-2 font-semibold w-28">Date & Time</th>
              <th className="py-2.5 px-3 font-semibold text-right w-24">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/30">
            {filteredDownloads.length === 0 ? (
              <tr>
                <td colSpan={9} className="py-20 text-center text-muted-foreground">
                  <div className="flex flex-col items-center justify-center gap-3">
                    <File className="w-8 h-8 opacity-30" />
                    {downloads.length === 0 ? (
                      <>
                        <span>No downloads yet</span>
                        <button
                          onClick={() => openAddDialog()}
                          className="px-3 py-1.5 rounded-md bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-semibold cursor-pointer"
                        >
                          Add your first download
                        </button>
                        <span className="text-[11px]">or drag a link here</span>
                      </>
                    ) : searchQuery.trim() ? (
                      <>
                        <span>No matches for &ldquo;{searchQuery.trim()}&rdquo;</span>
                        <button
                          onClick={() => setSearchQuery('')}
                          className="px-3 py-1.5 rounded-md bg-secondary hover:bg-secondary/80 text-foreground text-xs font-semibold cursor-pointer"
                        >
                          Clear search
                        </button>
                      </>
                    ) : (
                      <span>No downloads in this view</span>
                    )}
                  </div>
                </td>
              </tr>
            ) : (
              filteredDownloads.map((dl) => {
                const isSelected = selectedId === dl.id;
                const isCompleted = dl.status === 'completed';
                const hasKnownSize = typeof dl.file_size === 'number' && dl.file_size > 0;
                const percentage = isCompleted
                  ? 100
                  : hasKnownSize
                  ? Math.min(100, Math.max(0, Math.round((dl.downloaded_size / dl.file_size!) * 100)))
                  : typeof dl.percentage === 'number' && dl.percentage > 0
                  ? Math.min(100, Math.round(dl.percentage))
                  : null;

                const displaySize = dl.file_size || (isCompleted ? dl.downloaded_size : null);

                return (
                  <tr
                    key={dl.id}
                    onClick={() => setSelectedId(dl.id)}
                    onDoubleClick={() => {
                      if (dl.status === 'completed') {
                        handleOpenFile(dl.file_path, dl.file_exists);
                      }
                    }}
                    onContextMenu={(e) => handleRowContextMenu(e, dl.id)}
                    className={`transition group hover:bg-muted/40 cursor-pointer select-none ${
                      isSelected ? 'table-row-selected' : ''
                    }`}
                  >
                    {/* File Name & Icon / Thumbnail */}
                    <td className="py-2.5 px-3 max-w-xs truncate">
                      <div className="flex items-center gap-2.5">
                        {dl.thumbnail ? (
                          <div className="w-9 h-6 rounded bg-background border border-border overflow-hidden flex-shrink-0">
                            <img
                              src={dl.thumbnail}
                              alt={dl.file_name}
                              className="w-full h-full object-cover"
                              loading="lazy"
                            />
                          </div>
                        ) : (
                          getFileIcon(dl.file_name, dl.mime_type)
                        )}
                        <span className="font-medium text-foreground truncate" title={dl.file_name}>
                          {dl.file_name}
                        </span>
                      </div>
                    </td>

                    {/* Status Badge */}
                    <td className="py-2.5 px-2 whitespace-nowrap">
                      {getStatusBadge(dl.status, dl.file_exists)}
                      {dl.status === 'failed' && dl.error_message && (
                        <div
                          className="mt-1 max-w-[10rem] truncate text-[10px] text-rose-400"
                          title={dl.error_message}
                        >
                          {dl.error_message}
                        </div>
                      )}
                    </td>

                    {/* Progress Bar & Percentage */}
                    <td className="py-2.5 px-3">
                      <div className="space-y-1">
                        <div className="flex justify-between text-[11px] font-mono">
                          <span>{percentage !== null ? `${percentage}%` : dl.status === 'downloading' ? 'Downloading...' : '-'}</span>
                        </div>
                        <div
                          className="w-full bg-secondary/80 rounded-full h-1.5 overflow-hidden relative"
                          role="progressbar"
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={percentage ?? undefined}
                          aria-label={`${dl.file_name} download progress`}
                        >
                          {percentage !== null ? (
                            <div
                              className={`h-full rounded-full transition-all duration-300 ease-out ${
                                dl.status === 'completed'
                                  ? 'bg-emerald-500'
                                  : dl.status === 'failed'
                                  ? 'bg-rose-500'
                                  : dl.status === 'paused'
                                  ? 'bg-amber-500'
                                  : 'bg-gradient-to-r from-primary to-nova-400'
                              }`}
                              style={{ width: `${percentage}%` }}
                            />
                          ) : (
                            <div className="h-full w-1/3 bg-primary rounded-full animate-indeterminate" />
                          )}
                        </div>
                      </div>
                    </td>

                    {/* Size */}
                    <td className="py-2.5 px-2 text-muted-foreground whitespace-nowrap font-mono">
                      {formatBytes(displaySize)}
                    </td>

                    {/* Downloaded */}
                    <td className="py-2.5 px-2 text-muted-foreground whitespace-nowrap font-mono">
                      {formatBytes(dl.downloaded_size)}
                    </td>

                    {/* Speed / Average Speed */}
                    <td className="py-2.5 px-2 whitespace-nowrap font-mono">
                      {dl.status === 'downloading' ? (
                        <span className="text-primary font-semibold">{formatSpeed(dl.speed)}</span>
                      ) : dl.average_speed > 0 ? (
                        <span className="text-muted-foreground font-medium">{formatSpeed(dl.average_speed)}</span>
                      ) : dl.speed > 0 ? (
                        <span className="text-muted-foreground">{formatSpeed(dl.speed)}</span>
                      ) : (
                        <span className="text-muted-foreground">-</span>
                      )}
                    </td>

                    {/* Time / Duration / ETA */}
                    <td className="py-2.5 px-2 whitespace-nowrap font-mono text-muted-foreground">
                      {dl.status === 'downloading' ? (
                        formatEta(dl.eta)
                      ) : dl.status === 'completed' ? (
                        <span className="text-emerald-400 font-medium">
                          {formatDuration(dl.started_at || dl.created_at, dl.completed_at || dl.updated_at)}
                        </span>
                      ) : (
                        '-'
                      )}
                    </td>

                    {/* Date & Time */}
                    <td className="py-2.5 px-2 whitespace-nowrap font-mono text-muted-foreground text-[11px]">
                      {formatDateTime(dl.completed_at || dl.created_at)}
                    </td>

                    {/* Actions */}
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1 opacity-80 group-hover:opacity-100">
                        {dl.status === 'downloading' ? (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              pauseDownload(dl.id);
                            }}
                            className="p-1 hover:bg-secondary rounded text-amber-500 transition"
                            title="Pause"
                          >
                            <Pause className="w-3.5 h-3.5" />
                          </button>
                        ) : dl.status === 'paused' || dl.status === 'failed' || dl.status === 'queued' ? (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              resumeDownload(dl.id);
                            }}
                            className="p-1 hover:bg-secondary rounded text-emerald-500 transition"
                            title="Resume"
                          >
                            <Play className="w-3.5 h-3.5" />
                          </button>
                        ) : null}

                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleShowInFolder(dl.file_path);
                          }}
                          className="p-1 hover:bg-secondary rounded text-muted-foreground hover:text-foreground transition"
                          title="Open folder"
                        >
                          <Folder className="w-3.5 h-3.5" />
                        </button>

                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            if (window.confirm(`Remove "${dl.file_name}" from the list? The file on disk will NOT be deleted.`)) {
                              deleteDownload(dl.id, false);
                            }
                          }}
                          className="p-1 hover:bg-destructive/20 rounded text-muted-foreground hover:text-destructive transition"
                          title="Remove from list"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
