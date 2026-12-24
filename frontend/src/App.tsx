import { lazy, Suspense } from 'react';
import { BrowserRouter, Outlet, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { MatchLayout } from './components/MatchLayout';
import { PanelSkeleton } from './components/Skeletons';
import { AuthProvider } from './context/AuthContext';
import { MatchUiProvider } from './context/MatchUiContext';
import { useTheme, type Theme } from './hooks/useTheme';
import { LiveOverviewPage } from './pages/LiveOverviewPage';

const ScorecardPage = lazy(() =>
  import('./pages/ScorecardPage').then((m) => ({ default: m.ScorecardPage })),
);
const CommentaryPage = lazy(() =>
  import('./pages/CommentaryPage').then((m) => ({ default: m.CommentaryPage })),
);
const AnalyticsPage = lazy(() =>
  import('./pages/AnalyticsPage').then((m) => ({ default: m.AnalyticsPage })),
);
const PredictionsPage = lazy(() =>
  import('./pages/PredictionsPage').then((m) => ({ default: m.PredictionsPage })),
);
const LeaderboardPage = lazy(() =>
  import('./pages/LeaderboardPage').then((m) => ({ default: m.LeaderboardPage })),
);
const ChatPage = lazy(() => import('./pages/ChatPage').then((m) => ({ default: m.ChatPage })));
const AskPage = lazy(() => import('./pages/AskPage').then((m) => ({ default: m.AskPage })));
const LoginPage = lazy(() => import('./pages/LoginPage').then((m) => ({ default: m.LoginPage })));
const SignupPage = lazy(() =>
  import('./pages/SignupPage').then((m) => ({ default: m.SignupPage })),
);
const NotFoundPage = lazy(() =>
  import('./pages/NotFoundPage').then((m) => ({ default: m.NotFoundPage })),
);

function RouteFallback() {
  return (
    <div className="mx-auto mt-2 w-full">
      <PanelSkeleton lines={5} />
    </div>
  );
}

function ShellLayout({ theme, onToggleTheme }: { theme: Theme; onToggleTheme: () => void }) {
  return (
    <AppShell theme={theme} onToggleTheme={onToggleTheme}>
      <Suspense fallback={<RouteFallback />}>
        <Outlet />
      </Suspense>
    </AppShell>
  );
}

export function App() {
  const { theme, toggleTheme } = useTheme();

  return (
    <AuthProvider>
      <MatchUiProvider>
        <BrowserRouter>
          <Routes>
            <Route element={<ShellLayout theme={theme} onToggleTheme={toggleTheme} />}>
              {/* Single persistent MatchLayout keeps ONE WebSocket alive across / and /matches/:matchId/* */}
              <Route element={<MatchLayout />}>
                <Route path="/" element={<LiveOverviewPage />} />
                <Route path="/matches/:matchId" element={<LiveOverviewPage />} />
                <Route path="/matches/:matchId/scorecard" element={<ScorecardPage />} />
                <Route path="/matches/:matchId/commentary" element={<CommentaryPage />} />
                <Route path="/matches/:matchId/analytics" element={<AnalyticsPage />} />
                <Route path="/matches/:matchId/predictions" element={<PredictionsPage />} />
                <Route path="/matches/:matchId/leaderboard" element={<LeaderboardPage />} />
                <Route path="/matches/:matchId/chat" element={<ChatPage />} />
                <Route path="/matches/:matchId/ask" element={<AskPage />} />
              </Route>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/signup" element={<SignupPage />} />
              <Route path="*" element={<NotFoundPage />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </MatchUiProvider>
    </AuthProvider>
  );
}
