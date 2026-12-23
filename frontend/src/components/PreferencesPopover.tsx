import { useEffect, useRef, useState } from 'react';
import { Keyboard, Maximize2, SlidersHorizontal, Sparkles, Wifi, X } from 'lucide-react';
import type { UserPreferences } from '../hooks/usePreferences';

interface PreferencesPopoverProps {
  prefs: UserPreferences;
  onToggleCelebrations: () => void;
  onToggleLowData: () => void;
  onToggleMotion: () => void;
  onToggleFocus: () => void;
}

export function PreferencesPopover({
  prefs,
  onToggleCelebrations,
  onToggleLowData,
  onToggleMotion,
  onToggleFocus,
}: PreferencesPopoverProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label="Viewing preferences"
        title="Viewing preferences & shortcuts"
        onClick={() => setOpen((v) => !v)}
        className={`kb-press inline-flex h-8 w-8 items-center justify-center rounded-lg border text-xs transition-colors ${
          open
            ? 'border-[var(--kb-accent)] bg-[var(--kb-accent-soft)] text-[var(--kb-accent)]'
            : 'border-[var(--kb-border)] bg-[var(--kb-surface-muted)] text-[var(--kb-text-muted)] hover:border-[var(--kb-border-strong)] hover:text-[var(--kb-text)]'
        }`}
      >
        <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Viewing preferences"
          className="kb-animate-enter absolute right-0 z-40 mt-2 w-72 rounded-xl border border-[var(--kb-border-strong)] bg-[var(--kb-surface-elevated)] p-3.5 shadow-[var(--kb-shadow-lg)]"
        >
          <div className="mb-2.5 flex items-center justify-between border-b border-[var(--kb-border)] pb-2">
            <span className="text-xs font-bold text-[var(--kb-text)]">Viewing Preferences</span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close preferences"
              className="rounded p-0.5 text-[var(--kb-text-muted)] hover:text-[var(--kb-text)]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="flex flex-col gap-2 text-xs">
            <button
              type="button"
              role="switch"
              aria-checked={prefs.celebrationsEnabled}
              onClick={onToggleCelebrations}
              className="flex items-center justify-between rounded-lg bg-[var(--kb-surface)] px-2.5 py-2 text-left hover:bg-[var(--kb-surface-muted)]"
            >
              <span className="flex items-center gap-2 font-medium text-[var(--kb-text)]">
                <Sparkles className="h-3.5 w-3.5 text-[var(--kb-six)]" aria-hidden="true" />
                Event celebrations
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                  prefs.celebrationsEnabled
                    ? 'bg-[var(--kb-accent-soft)] text-[var(--kb-accent)]'
                    : 'bg-[var(--kb-surface-muted)] text-[var(--kb-text-muted)]'
                }`}
              >
                {prefs.celebrationsEnabled ? 'On' : 'Off'}
              </span>
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={prefs.motionReduced}
              onClick={onToggleMotion}
              className="flex items-center justify-between rounded-lg bg-[var(--kb-surface)] px-2.5 py-2 text-left hover:bg-[var(--kb-surface-muted)]"
            >
              <span className="font-medium text-[var(--kb-text)]">Reduce motion</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                  prefs.motionReduced
                    ? 'bg-[var(--kb-accent-soft)] text-[var(--kb-accent)]'
                    : 'bg-[var(--kb-surface-muted)] text-[var(--kb-text-muted)]'
                }`}
              >
                {prefs.motionReduced ? 'On' : 'Off'}
              </span>
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={prefs.lowDataMode}
              onClick={onToggleLowData}
              className="flex items-center justify-between rounded-lg bg-[var(--kb-surface)] px-2.5 py-2 text-left hover:bg-[var(--kb-surface-muted)]"
            >
              <span className="flex items-center gap-2 font-medium text-[var(--kb-text)]">
                <Wifi className="h-3.5 w-3.5 text-[var(--kb-four)]" aria-hidden="true" />
                Low-data mode
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                  prefs.lowDataMode
                    ? 'bg-[var(--kb-accent-soft)] text-[var(--kb-accent)]'
                    : 'bg-[var(--kb-surface-muted)] text-[var(--kb-text-muted)]'
                }`}
              >
                {prefs.lowDataMode ? 'On' : 'Off'}
              </span>
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={prefs.focusMode}
              onClick={onToggleFocus}
              className="flex items-center justify-between rounded-lg bg-[var(--kb-surface)] px-2.5 py-2 text-left hover:bg-[var(--kb-surface-muted)]"
            >
              <span className="flex items-center gap-2 font-medium text-[var(--kb-text)]">
                <Maximize2 className="h-3.5 w-3.5 text-[var(--kb-accent)]" aria-hidden="true" />
                Match focus mode
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                  prefs.focusMode
                    ? 'bg-[var(--kb-accent-soft)] text-[var(--kb-accent)]'
                    : 'bg-[var(--kb-surface-muted)] text-[var(--kb-text-muted)]'
                }`}
              >
                {prefs.focusMode ? 'On' : 'Off'}
              </span>
            </button>
          </div>

          <div className="mt-3 border-t border-[var(--kb-border)] pt-2.5">
            <p className="mb-1.5 flex items-center gap-1.5 text-[10px] font-bold tracking-wide text-[var(--kb-text-muted)] uppercase">
              <Keyboard className="h-3 w-3" aria-hidden="true" />
              Shortcuts
            </p>
            <div className="grid grid-cols-2 gap-1 text-[11px] text-[var(--kb-text-muted)]">
              <span>
                <kbd className="rounded border border-[var(--kb-border)] bg-[var(--kb-surface)] px-1 font-mono text-[10px] text-[var(--kb-text)]">
                  1–6
                </kbd>{' '}
                Jump sections
              </span>
              <span>
                <kbd className="rounded border border-[var(--kb-border)] bg-[var(--kb-surface)] px-1 font-mono text-[10px] text-[var(--kb-text)]">
                  F
                </kbd>{' '}
                Focus mode
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
