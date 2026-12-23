import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';

interface MatchUiContextValue {
  activeSectionId: string;
  setActiveSectionId: (id: string) => void;
  focusMode: boolean;
  setFocusMode: (value: boolean) => void;
}

const MatchUiContext = createContext<MatchUiContextValue | null>(null);

export function MatchUiProvider({ children }: { children: ReactNode }) {
  const [activeSectionId, setActiveSectionId] = useState<string>('section-live');
  const [focusMode, setFocusMode] = useState<boolean>(false);

  const value = useMemo<MatchUiContextValue>(
    () => ({
      activeSectionId,
      setActiveSectionId,
      focusMode,
      setFocusMode,
    }),
    [activeSectionId, focusMode],
  );

  return <MatchUiContext.Provider value={value}>{children}</MatchUiContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useMatchUi(): MatchUiContextValue {
  const ctx = useContext(MatchUiContext);
  if (!ctx) {
    return {
      activeSectionId: 'section-live',
      setActiveSectionId: () => {},
      focusMode: false,
      setFocusMode: () => {},
    };
  }
  return ctx;
}
