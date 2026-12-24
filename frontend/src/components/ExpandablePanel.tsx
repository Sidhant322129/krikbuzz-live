import { useEffect, useRef, type ReactNode } from 'react';
import { Maximize2, Minimize2, X } from 'lucide-react';

interface ExpandableModalProps {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  fullscreenAction?: boolean;
  children: ReactNode;
}

/**
 * Reusable accessible expanded-view dialog with Escape closing,
 * background scroll lock, trigger focus restoration, and optional
 * user-initiated browser Fullscreen toggle (for TV scoreboard focus mode).
 */
export function ExpandableModal({
  open,
  title,
  subtitle,
  onClose,
  fullscreenAction = false,
  children,
}: ExpandableModalProps) {
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;

    returnFocusRef.current = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    requestAnimationFrame(() => {
      closeBtnRef.current?.focus();
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
      returnFocusRef.current?.focus();
    };
  }, [open, onClose]);

  if (!open) return null;

  const handleToggleFullscreen = () => {
    if (typeof document === 'undefined') return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else if (dialogRef.current?.requestFullscreen) {
      void dialogRef.current.requestFullscreen().catch(() => {});
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 backdrop-blur-sm sm:p-6"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="kb-animate-popover flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-[24px] border border-[var(--kb-border)] bg-[var(--kb-bg)] shadow-[var(--kb-shadow-lg)]"
      >
        <div className="flex items-center justify-between gap-3 border-b border-[var(--kb-border)] bg-[var(--kb-surface)] px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="truncate text-[17px] font-bold tracking-[-0.03em] text-[var(--kb-text)]">
              {title}
            </h2>
            {subtitle && (
              <p className="truncate text-[12px] text-[var(--kb-text-muted)]">{subtitle}</p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {fullscreenAction && (
              <button
                type="button"
                onClick={handleToggleFullscreen}
                aria-label="Toggle fullscreen"
                title="Toggle browser fullscreen"
                className="kb-press inline-flex h-9 items-center gap-1.5 rounded-full border border-[var(--kb-border-strong)] bg-[var(--kb-surface-elevated)] px-3 text-[12px] font-bold text-[var(--kb-text)] hover:border-[var(--kb-accent)]"
              >
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Fullscreen</span>
              </button>
            )}
            <button
              ref={closeBtnRef}
              type="button"
              onClick={onClose}
              aria-label={`Close ${title}`}
              className="kb-press inline-flex h-9 w-9 items-center justify-center rounded-full border border-[var(--kb-border-strong)] bg-[var(--kb-surface-elevated)] text-[var(--kb-text)] hover:bg-[var(--kb-danger-soft)] hover:text-[var(--kb-danger)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
        <div className="kb-scroll flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6">
          {children}
        </div>
      </div>
    </div>
  );
}

interface ExpandTriggerButtonProps {
  label: string;
  expanded?: boolean;
  onClick: () => void;
  className?: string;
}

export function ExpandTriggerButton({
  label,
  expanded = false,
  onClick,
  className = '',
}: ExpandTriggerButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={`kb-press inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--kb-surface-elevated)] text-[var(--kb-text-muted)] hover:bg-[var(--kb-accent-soft)] hover:text-[var(--kb-accent-text)] ${className}`}
    >
      {expanded ? (
        <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
      ) : (
        <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
      )}
    </button>
  );
}
