import { useEffect, useState } from 'react';
import { Bell, BellOff } from 'lucide-react';
import type { PushConfigResponse } from '@krikbuzz/shared';
import { useAuth } from '../context/AuthContext';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const out = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    out[i] = rawData.charCodeAt(i);
  }
  return out;
}

export function WicketAlertsToggle({ matchId = 'demo' }: { matchId?: string }) {
  const { user, token } = useAuth();
  const [config, setConfig] = useState<PushConfigResponse>({ enabled: false, publicKey: null });
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState<string | null>(null);

  const supported =
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window;

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/push/config', { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as PushConfigResponse;
        if (!controller.signal.aborted) setConfig(data);
      })
      .catch(() => {
        // Keep push disabled cleanly on transient fetch failure.
      });
    return () => controller.abort();
  }, []);

  // Reconcile existing browser subscription on mount so button state survives reloads.
  useEffect(() => {
    if (!supported || !user || !config.enabled) return;
    let active = true;
    void navigator.serviceWorker.ready
      .then((reg) => reg.pushManager.getSubscription())
      .then((existing) => {
        if (!active) return;
        setSubscribed(Boolean(existing));
        if (!existing && Notification.permission === 'denied') {
          setHint('Notifications blocked by browser settings.');
        }
      })
      .catch(() => {
        // Ignore transient SW lookup errors.
      });
    return () => {
      active = false;
    };
  }, [supported, user, config.enabled]);

  if (!supported || !user || !token || !config.enabled || !config.publicKey) {
    return null;
  }

  const handleToggle = async () => {
    if (busy) return;
    setBusy(true);
    setHint(null);

    try {
      const reg = await navigator.serviceWorker.ready;
      if (subscribed) {
        const existing = await reg.pushManager.getSubscription();
        const endpoint = existing?.endpoint;
        if (existing) await existing.unsubscribe();
        await fetch('/api/push/subscribe', {
          method: 'DELETE',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(endpoint ? { endpoint } : {}),
        });
        setSubscribed(false);
        return;
      }

      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        setHint('Notifications blocked by browser settings.');
        return;
      }

      if (!config.publicKey) return;
      const keyBytes = urlBase64ToUint8Array(config.publicKey);
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes.buffer as ArrayBuffer,
      });
      const json = sub.toJSON();
      const res = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          endpoint: json.endpoint,
          matchId,
          keys: json.keys,
        }),
      });
      if (!res.ok) throw new Error('Unable to save alert subscription');
      setSubscribed(true);
    } catch {
      setHint('Could not update wicket alerts right now.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="inline-flex items-center gap-1.5">
      <button
        type="button"
        disabled={busy}
        onClick={() => void handleToggle()}
        aria-pressed={subscribed}
        className={`inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[11px] font-bold transition-colors disabled:opacity-60 ${
          subscribed
            ? 'bg-[var(--kb-lime)] text-[var(--kb-lime-ink)]'
            : 'bg-white/10 text-white hover:bg-white/20'
        }`}
      >
        {subscribed ? (
          <Bell className="h-3 w-3" aria-hidden="true" />
        ) : (
          <BellOff className="h-3 w-3" aria-hidden="true" />
        )}
        {subscribed ? 'Alerts on' : 'Wicket alerts'}
      </button>
      {hint && <span className="text-[10px] text-[var(--kb-danger)]">{hint}</span>}
    </div>
  );
}
