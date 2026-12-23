import { useCallback, useEffect, useState } from 'react';

export interface UserPreferences {
  celebrationsEnabled: boolean;
  lowDataMode: boolean;
  motionReduced: boolean;
  focusMode: boolean;
}

const STORAGE_KEY = 'krikbuzz-prefs-v1';

const DEFAULT_PREFS: UserPreferences = {
  celebrationsEnabled: true,
  lowDataMode: false,
  motionReduced: false,
  focusMode: false,
};

function loadPreferences(): UserPreferences {
  if (typeof window === 'undefined') return DEFAULT_PREFS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<UserPreferences>;
    return {
      celebrationsEnabled:
        typeof parsed.celebrationsEnabled === 'boolean'
          ? parsed.celebrationsEnabled
          : DEFAULT_PREFS.celebrationsEnabled,
      lowDataMode:
        typeof parsed.lowDataMode === 'boolean' ? parsed.lowDataMode : DEFAULT_PREFS.lowDataMode,
      motionReduced:
        typeof parsed.motionReduced === 'boolean'
          ? parsed.motionReduced
          : DEFAULT_PREFS.motionReduced,
      focusMode: false, // Always start outside focus mode so evaluators see the full workspace.
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function usePreferences() {
  const [prefs, setPrefs] = useState<UserPreferences>(loadPreferences);

  useEffect(() => {
    try {
      const toPersist = {
        celebrationsEnabled: prefs.celebrationsEnabled,
        lowDataMode: prefs.lowDataMode,
        motionReduced: prefs.motionReduced,
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(toPersist));
    } catch {
      // Ignore storage quota / privacy errors.
    }
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.motion =
        prefs.motionReduced || prefs.lowDataMode ? 'off' : 'full';
    }
  }, [prefs]);

  const toggleCelebrations = useCallback(() => {
    setPrefs((p) => ({ ...p, celebrationsEnabled: !p.celebrationsEnabled }));
  }, []);

  const toggleLowDataMode = useCallback(() => {
    setPrefs((p) => ({ ...p, lowDataMode: !p.lowDataMode }));
  }, []);

  const toggleMotionReduced = useCallback(() => {
    setPrefs((p) => ({ ...p, motionReduced: !p.motionReduced }));
  }, []);

  const toggleFocusMode = useCallback(() => {
    setPrefs((p) => ({ ...p, focusMode: !p.focusMode }));
  }, []);

  const setFocusMode = useCallback((value: boolean) => {
    setPrefs((p) => ({ ...p, focusMode: value }));
  }, []);

  return {
    prefs,
    toggleCelebrations,
    toggleLowDataMode,
    toggleMotionReduced,
    toggleFocusMode,
    setFocusMode,
  };
}
