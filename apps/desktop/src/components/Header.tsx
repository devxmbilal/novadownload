import React, { useEffect, useState } from 'react';
import {
  Plus, Play, Pause, Search, Settings, Gauge, DownloadCloud, LayoutList, LayoutGrid,
  Trash2, X, Minus, Square, Copy, ChevronDown, RefreshCw,
} from 'lucide-react';
import { useDownloadStore } from '../stores/downloadStore';
import { useUIStore } from '../stores/uiStore';
import { useSettingsStore } from '../stores/settingsStore';
import { checkForUpdatesInteractive, isTauriRuntime } from '../lib/updater';

type MenuName = 'file' | 'window' | 'about' | null;

export const Header: React.FC = () => {
  const { downloads, pauseAll, resumeAll, deleteMissingDownloads, searchQuery, setSearchQuery } = useDownloadStore();
  const { openAddDialog, openSettings, viewMode, setViewMode } = useUIStore();
  const { settings, updateSettings } = useSettingsStore();

  const [openMenu, setOpenMenu] = useState<MenuName>(null);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [updateMessage, setUpdateMessage] = useState<string | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const [alwaysOnTop, setAlwaysOnTop] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const missingCount = downloads.filter((d) => d.status === 'completed' && d.file_exists === false).length;

  useEffect(() => {
    if (!isTauriRuntime()) return;
    (async () => {
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        setIsMaximized(await getCurrentWindow().isMaximized());
      } catch {
        /* browser dev mode */
      }
    })();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMenu(null);
        setAboutOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handleSpeedLimitChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const val = parseInt(e.target.value, 10);
    updateSettings({ global_speed_limit: val });
  };

  // ---- Window actions (frameless window: these replace the native title bar) ----
  const withWindow = async (fn: (win: any) => Promise<void>) => {
    if (!isTauriRuntime()) return;
    try {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      await fn(getCurrentWindow());
    } catch {
      /* browser dev mode: no window controls */
    }
  };

  const handleMinimize = () => withWindow((win) => win.minimize());

  const handleToggleMaximize = () =>
    withWindow(async (win) => {
      await win.toggleMaximize();
      setIsMaximized(await win.isMaximized());
    });

  const handleToggleAlwaysOnTop = () =>
    withWindow(async (win) => {
      const next = !alwaysOnTop;
      await win.setAlwaysOnTop(next);
      setAlwaysOnTop(next);
    });

  const handleToggleFullscreen = () =>
    withWindow(async (win) => {
      const next = !isFullscreen;
      await win.setFullscreen(next);
      setIsFullscreen(next);
    });

  // The X button respects "Minimize to tray on close" (same as the old native
  // close button did). File > Exit always quits for real.
  const handleCloseWindow = () => {
    if (settings?.close_to_tray) {
      withWindow((win) => win.hide());
    } else {
      withWindow((win) => win.close());
    }
  };

  const handleExitApp = async () => {
    if (!isTauriRuntime()) return;
    try {
      const { exit } = await import('@tauri-apps/plugin-process');
      await exit(0);
    } catch {
      /* ignore */
    }
  };

  const handleCheckUpdates = async () => {
    setCheckingUpdate(true);
    setUpdateMessage(null);
    const message = await checkForUpdatesInteractive();
    setUpdateMessage(message);
    setCheckingUpdate(false);
  };

  const toggleMenu = (name: Exclude<MenuName, null>) =>
    setOpenMenu((prev) => (prev === name ? null : name));

  const menuButtonClass = (name: Exclude<MenuName, null>) =>
    `px-2 py-1 rounded-md text-xs font-medium transition cursor-pointer ${
      openMenu === name
        ? 'bg-secondary text-foreground'
        : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
    }`;

  const menuItemClass =
    'w-full flex items-center justify-between gap-3 px-3 py-1.5 text-left text-xs text-foreground hover:bg-secondary transition cursor-pointer';
  const shortcutClass = 'text-[10px] text-muted-foreground font-mono';

  return (
    <>
      {openMenu && (
        <div className="fixed inset-0 z-10" onClick={() => setOpenMenu(null)} aria-hidden="true" />
      )}
      <header
        data-tauri-drag-region="true"
        className="h-14 border-b border-border/70 bg-card/60 backdrop-blur-md flex items-center justify-between px-4 z-20 flex-shrink-0 select-none relative"
      >
        {/* Brand, Logo & App Menus */}
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-3 pr-1">
            <img
              src="/logonova.png"
              alt="NovaDownload"
              className="w-8 h-8 rounded-lg object-contain shadow-md shadow-primary/25 border border-primary/20"
            />
            <div>
              <span className="font-bold text-base tracking-tight bg-gradient-to-r from-foreground to-muted-foreground bg-clip-text text-transparent">
                NovaDownload
              </span>
              <span className="ml-2 text-[10px] uppercase font-semibold px-1.5 py-0.5 rounded bg-primary/15 text-primary border border-primary/20">
                Pro
              </span>
            </div>
          </div>

          {/* File menu */}
          <div className="relative">
            <button className={menuButtonClass('file')} onClick={() => toggleMenu('file')} aria-haspopup="menu" aria-expanded={openMenu === 'file'}>
              File <ChevronDown className="w-3 h-3 inline -mt-0.5" />
            </button>
            {openMenu === 'file' && (
              <div className="absolute top-full left-0 mt-1 w-60 rounded-lg border border-border bg-card shadow-xl z-50 py-1" role="menu">
                <button className={menuItemClass} onClick={() => { setOpenMenu(null); openAddDialog(); }}>
                  <span>Add Download…</span><span className={shortcutClass}>Ctrl+N</span>
                </button>
                <button className={menuItemClass} onClick={() => { setOpenMenu(null); pauseAll(); }}>
                  <span>Pause All Downloads</span><span className={shortcutClass}>Ctrl+P</span>
                </button>
                <button className={menuItemClass} onClick={() => { setOpenMenu(null); resumeAll(); }}>
                  <span>Resume All Downloads</span><span className={shortcutClass}>Ctrl+R</span>
                </button>
                <div className="my-1 border-t border-border/60" />
                <button className={menuItemClass} onClick={() => { setOpenMenu(null); openSettings(); }}>
                  <span>Settings…</span><span className={shortcutClass}>Ctrl+,</span>
                </button>
                <div className="my-1 border-t border-border/60" />
                <button className={menuItemClass} onClick={() => { setOpenMenu(null); handleExitApp(); }}>
                  <span>Exit</span>
                </button>
              </div>
            )}
          </div>

          {/* Window menu */}
          <div className="relative">
            <button className={menuButtonClass('window')} onClick={() => toggleMenu('window')} aria-haspopup="menu" aria-expanded={openMenu === 'window'}>
              Window <ChevronDown className="w-3 h-3 inline -mt-0.5" />
            </button>
            {openMenu === 'window' && (
              <div className="absolute top-full left-0 mt-1 w-60 rounded-lg border border-border bg-card shadow-xl z-50 py-1" role="menu">
                <button className={menuItemClass} onClick={() => { setOpenMenu(null); handleMinimize(); }}>
                  <span>Minimize</span>
                </button>
                <button className={menuItemClass} onClick={() => { setOpenMenu(null); handleToggleMaximize(); }}>
                  <span>{isMaximized ? 'Restore' : 'Maximize'}</span>
                </button>
                <button className={menuItemClass} onClick={() => { handleToggleAlwaysOnTop(); }}>
                  <span>Always on Top</span>
                  <span className={alwaysOnTop ? 'text-primary font-bold' : 'text-muted-foreground'}>{alwaysOnTop ? 'On' : 'Off'}</span>
                </button>
                <button className={menuItemClass} onClick={() => { handleToggleFullscreen(); }}>
                  <span>Full Screen</span>
                  <span className={isFullscreen ? 'text-primary font-bold' : 'text-muted-foreground'}>{isFullscreen ? 'On' : 'Off'}</span>
                </button>
              </div>
            )}
          </div>

          {/* About menu */}
          <div className="relative">
            <button className={menuButtonClass('about')} onClick={() => toggleMenu('about')} aria-haspopup="menu" aria-expanded={openMenu === 'about'}>
              About <ChevronDown className="w-3 h-3 inline -mt-0.5" />
            </button>
            {openMenu === 'about' && (
              <div className="absolute top-full left-0 mt-1 w-72 rounded-lg border border-border bg-card shadow-xl z-50 py-1" role="menu">
                <button className={menuItemClass} onClick={() => { setOpenMenu(null); setAboutOpen(true); }}>
                  <span>About NovaDownload</span>
                </button>
                <button className={menuItemClass} onClick={() => handleCheckUpdates()} disabled={checkingUpdate}>
                  <span className="flex items-center gap-1.5">
                    <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} />
                    {checkingUpdate ? 'Checking…' : 'Check for Updates'}
                  </span>
                </button>
                {updateMessage && (
                  <div className="px-3 py-2 text-[11px] text-muted-foreground border-t border-border/60">
                    {updateMessage}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Main Actions Bar */}
        <div className="flex items-center gap-2">
          <button
            onClick={() => openAddDialog()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-semibold shadow-sm shadow-primary/30 transition active:scale-95 cursor-pointer"
            title="Add Download (Ctrl+N)"
          >
            <Plus className="w-4 h-4" />
            <span>Add Download</span>
          </button>

          <div className="h-5 w-[1px] bg-border mx-1" />

          <button
            onClick={() => resumeAll()}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-secondary hover:bg-secondary/80 text-foreground text-xs font-medium transition cursor-pointer"
            title="Resume All (Ctrl+R)"
          >
            <Play className="w-3.5 h-3.5 text-emerald-500 fill-emerald-500" />
            <span>Resume All</span>
          </button>

          <button
            onClick={() => pauseAll()}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-secondary hover:bg-secondary/80 text-foreground text-xs font-medium transition cursor-pointer"
            title="Pause All (Ctrl+P)"
          >
            <Pause className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
            <span>Pause All</span>
          </button>

          {missingCount > 0 && (
            <button
              onClick={() => deleteMissingDownloads()}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/25 text-xs font-medium transition cursor-pointer shadow-sm animate-in fade-in"
              title="Clean records of files that were deleted from disk"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clean Missing ({missingCount})</span>
            </button>
          )}

          {/* Speed Limiter Quick Menu */}
          <div
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-secondary/80 border border-border/50 text-xs font-medium"
            title="Global speed limit (applies to all downloads)"
          >
            <Gauge className="w-3.5 h-3.5 text-muted-foreground" />
            <label htmlFor="global-speed-limit" className="sr-only">Global speed limit (all downloads)</label>
            <select
              id="global-speed-limit"
              aria-label="Global speed limit (all downloads)"
              value={settings?.global_speed_limit || 0}
              onChange={handleSpeedLimitChange}
              className="bg-transparent text-xs text-foreground outline-none cursor-pointer pr-1"
            >
              <option value={0} className="bg-card text-foreground">Unlimited</option>
              <option value={1048576} className="bg-card text-foreground">1 MB/s</option>
              <option value={5242880} className="bg-card text-foreground">5 MB/s</option>
              <option value={10485760} className="bg-card text-foreground">10 MB/s</option>
              <option value={20971520} className="bg-card text-foreground">20 MB/s</option>
            </select>
          </div>
        </div>

        {/* View Switcher, Search, Settings & Window Controls */}
        <div className="flex items-center gap-2">
          {/* View Mode Toggle */}
          <div className="flex items-center bg-secondary/80 p-0.5 rounded-lg border border-border/60">
            <button
              onClick={() => setViewMode('list')}
              className={`p-1.5 rounded-md transition cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
              title="List View (Table)"
            >
              <LayoutList className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setViewMode('grid')}
              className={`p-1.5 rounded-md transition cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
              title="Grid View (Cards & Thumbnails)"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              placeholder="Search downloads..."
              aria-label="Search downloads"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-44 pl-8 pr-7 py-1.5 rounded-md bg-secondary/70 hover:bg-secondary border border-border/50 focus:border-primary focus:bg-background text-xs outline-none transition"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-muted-foreground hover:text-foreground cursor-pointer"
                title="Clear search"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <button
            onClick={() => openSettings()}
            className="p-1.5 rounded-md hover:bg-secondary text-muted-foreground hover:text-foreground transition cursor-pointer"
            title="Settings (Ctrl+,)"
          >
            <Settings className="w-4 h-4" />
          </button>

          {/* Custom window controls (frameless window) */}
          <div className="flex items-center gap-1 ml-1 pl-2 border-l border-border/70">
            <button
              onClick={handleMinimize}
              className="p-1.5 rounded-md hover:bg-secondary text-muted-foreground hover:text-foreground transition cursor-pointer"
              title="Minimize"
              aria-label="Minimize window"
            >
              <Minus className="w-4 h-4" />
            </button>
            <button
              onClick={handleToggleMaximize}
              className="p-1.5 rounded-md hover:bg-secondary text-muted-foreground hover:text-foreground transition cursor-pointer"
              title={isMaximized ? 'Restore' : 'Maximize'}
              aria-label={isMaximized ? 'Restore window' : 'Maximize window'}
            >
              {isMaximized ? <Copy className="w-3.5 h-3.5" /> : <Square className="w-3.5 h-3.5" />}
            </button>
            <button
              onClick={handleCloseWindow}
              className="p-1.5 rounded-md hover:bg-rose-500 hover:text-white text-muted-foreground transition cursor-pointer"
              title={settings?.close_to_tray ? 'Minimize to tray' : 'Close'}
              aria-label="Close window"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* About dialog */}
      {aboutOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setAboutOpen(false)}>
          <div
            className="w-full max-w-sm rounded-xl border border-border bg-card shadow-2xl p-5 text-center space-y-3"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="About NovaDownload"
          >
            <img src="/logonova.png" alt="NovaDownload" className="w-14 h-14 mx-auto rounded-xl object-contain" />
            <div>
              <div className="font-bold text-base text-foreground">NovaDownload Pro</div>
              <div className="text-[11px] text-muted-foreground">Version 1.3.0</div>
            </div>
            <p className="text-xs text-muted-foreground leading-relaxed">
              A fast desktop download manager with multi-connection downloads,
              resumption, queues, scheduling and browser integration.
            </p>
            {updateMessage && (
              <p className="text-[11px] px-3 py-2 rounded-md bg-secondary/60 text-muted-foreground">
                {updateMessage}
              </p>
            )}
            <div className="flex gap-2 justify-center pt-1">
              <button
                onClick={() => handleCheckUpdates()}
                disabled={checkingUpdate}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} />
                {checkingUpdate ? 'Checking…' : 'Check for Updates'}
              </button>
              <button
                onClick={() => setAboutOpen(false)}
                className="px-3 py-1.5 rounded-md bg-secondary hover:bg-secondary/80 text-foreground text-xs font-medium cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
