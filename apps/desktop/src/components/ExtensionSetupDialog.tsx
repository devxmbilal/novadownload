import React, { useEffect, useState } from 'react';
import { X, Globe, Copy, Check, FolderOpen, Puzzle } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { ExtensionPaths } from '../types';

export interface ExtensionSetupDialogProps {
  open: boolean;
  /** dontShowAgain=true when the user finished or explicitly dismissed it. */
  onClose: (dontShowAgain: boolean) => void;
}

type BrowserTab = 'chrome' | 'firefox';

const CHROMIUM_PAGES = [
  { name: 'Chrome', url: 'chrome://extensions' },
  { name: 'Edge', url: 'edge://extensions' },
  { name: 'Brave', url: 'brave://extensions' },
];

/**
 * First-run (and Settings > Browser Bridge) guide for loading the bundled
 * browser extension. Chrome/Edge/Brave cannot silently install an unpacked
 * extension — only a store-published extension can install in one click —
 * so this walks the user through "Load unpacked" with the exact bundled
 * folder path ready to copy/open.
 */
export const ExtensionSetupDialog: React.FC<ExtensionSetupDialogProps> = ({ open, onClose }) => {
  const [tab, setTab] = useState<BrowserTab>('chrome');
  const [paths, setPaths] = useState<ExtensionPaths | null>(null);
  const [pathsError, setPathsError] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    invoke<ExtensionPaths>('get_extension_paths')
      .then((p) => {
        if (!cancelled) setPaths(p);
      })
      .catch(() => {
        if (!cancelled) setPathsError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  if (!open) return null;

  const folder = tab === 'chrome' ? paths?.chrome : paths?.firefox;
  const folderExists = tab === 'chrome' ? paths?.chrome_exists : paths?.firefox_exists;

  const copy = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      // Clipboard can be unavailable in some webviews; the text stays
      // visible/selectable in the dialog either way.
    }
  };

  const openFolder = async () => {
    if (!folder) return;
    try {
      await invoke('open_file_or_dir', { path: folder });
    } catch {
      // Fall through: user can still copy the path.
    }
  };

  return (
    <div className="fixed inset-0 bg-background/80 backdrop-blur-sm z-[60] flex items-center justify-center p-4 select-none">
      <div className="w-full max-w-lg bg-card border border-border rounded-xl shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        <div className="p-4 border-b border-border flex items-center justify-between bg-card/90">
          <div className="flex items-center gap-2">
            <Puzzle className="w-5 h-5 text-primary" />
            <h3 className="font-semibold text-sm text-foreground">Add the Browser Extension</h3>
          </div>
          <button
            onClick={() => onClose(false)}
            className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary transition cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs max-h-[75vh] overflow-y-auto">
          <p className="text-muted-foreground leading-relaxed">
            The extension adds a right-click <span className="text-foreground font-medium">“Download with NovaDownload”</span> option
            and one-click video downloads in your browser. It is already included
            with this install — you just load it once:
          </p>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setTab('chrome')}
              className={`flex-1 py-1.5 px-2 rounded-md font-medium transition cursor-pointer ${
                tab === 'chrome'
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'bg-secondary text-muted-foreground hover:text-foreground'
              }`}
            >
              Chrome / Edge / Brave
            </button>
            <button
              type="button"
              onClick={() => setTab('firefox')}
              className={`flex-1 py-1.5 px-2 rounded-md font-medium transition cursor-pointer ${
                tab === 'firefox'
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'bg-secondary text-muted-foreground hover:text-foreground'
              }`}
            >
              Firefox
            </button>
          </div>

          {tab === 'chrome' ? (
            <ol className="list-decimal ml-4 space-y-1.5 text-muted-foreground leading-relaxed">
              <li>
                Open your browser&apos;s extensions page and paste it in the address bar:
                <span className="flex flex-wrap gap-1.5 mt-1.5">
                  {CHROMIUM_PAGES.map((p) => (
                    <button
                      key={p.url}
                      type="button"
                      onClick={() => copy(p.url, p.url)}
                      className="px-2 py-1 rounded bg-secondary hover:bg-secondary/80 text-foreground font-mono text-[11px] transition cursor-pointer inline-flex items-center gap-1"
                      title={`Copy ${p.url}`}
                    >
                      {copied === p.url ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                      {p.name}: {p.url}
                    </button>
                  ))}
                </span>
              </li>
              <li>Turn on <span className="text-foreground font-medium">Developer mode</span> (top-right toggle).</li>
              <li>Click <span className="text-foreground font-medium">Load unpacked</span> and select the folder below.</li>
            </ol>
          ) : (
            <ol className="list-decimal ml-4 space-y-1.5 text-muted-foreground leading-relaxed">
              <li>
                Open{' '}
                <button
                  type="button"
                  onClick={() => copy('about:debugging', 'about:debugging#/runtime/this-firefox')}
                  className="px-2 py-0.5 rounded bg-secondary hover:bg-secondary/80 text-foreground font-mono text-[11px] transition cursor-pointer inline-flex items-center gap-1"
                  title="Copy about:debugging address"
                >
                  {copied === 'about:debugging' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                  about:debugging#/runtime/this-firefox
                </button>{' '}
                in Firefox.
              </li>
              <li>Click <span className="text-foreground font-medium">Load Temporary Add-on…</span></li>
              <li>
                Select the <span className="text-foreground font-medium">manifest.json</span> file inside the folder below.
                (Firefox removes temporary add-ons when it restarts; repeat this after a restart, or use the
                Chrome-family build for a permanent install.)
              </li>
            </ol>
          )}

          <div className="space-y-1.5">
            <label className="font-medium text-foreground flex items-center gap-1.5">
              <Globe className="w-3.5 h-3.5 text-primary" />
              Extension folder on this computer
            </label>
            {pathsError ? (
              <p className="text-muted-foreground leading-relaxed">
                Could not resolve the bundled folder. You can also download the
                extension zip from the NovaDownload GitHub Releases page, unzip
                it, and load that folder instead.
              </p>
            ) : (
              <>
                <div className="flex gap-2">
                  <input
                    type="text"
                    readOnly
                    value={folder || 'Loading…'}
                    className="flex-1 px-3 py-2 rounded-md bg-secondary/60 border border-border font-mono text-[11px] text-foreground outline-none"
                  />
                  <button
                    type="button"
                    disabled={!folder}
                    onClick={() => folder && copy('folder', folder)}
                    className="px-3 py-2 rounded-md bg-secondary hover:bg-secondary/80 font-medium text-foreground transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {copied === 'folder' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copied === 'folder' ? 'Copied' : 'Copy path'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!folder}
                    onClick={openFolder}
                    className="px-3 py-2 rounded-md bg-secondary hover:bg-secondary/80 font-medium text-foreground transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-primary" />
                    <span>Open folder</span>
                  </button>
                </div>
                {paths && !folderExists && (
                  <p className="text-amber-500 text-[11px] leading-relaxed">
                    This folder was not found yet. In a development build, run the
                    extension build first; in an installed build, reinstalling
                    NovaDownload restores it. The extension zip on the GitHub
                    Releases page also works.
                  </p>
                )}
              </>
            )}
          </div>

          <p className="text-muted-foreground text-[11px] leading-relaxed">
            Note: browsers don&apos;t allow apps to install extensions silently —
            this one-time “Load unpacked” step is required until the extension
            is published on the Chrome Web Store / Firefox Add-ons.
          </p>
        </div>

        <div className="p-4 border-t border-border flex items-center justify-between bg-card/90">
          <button
            type="button"
            onClick={() => onClose(false)}
            className="px-3 py-1.5 rounded-md hover:bg-secondary text-muted-foreground hover:text-foreground text-xs font-medium transition cursor-pointer"
          >
            Remind me later
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onClose(true)}
              className="px-3 py-1.5 rounded-md bg-secondary hover:bg-secondary/80 text-foreground text-xs font-medium transition cursor-pointer"
            >
              Don&apos;t show again
            </button>
            <button
              type="button"
              onClick={() => onClose(true)}
              className="px-4 py-1.5 rounded-md bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-semibold shadow-md shadow-primary/30 transition active:scale-95 cursor-pointer"
            >
              Done — extension added
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
