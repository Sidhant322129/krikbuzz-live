import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { AuthProvider } from './context/AuthContext';
import { MatchUiProvider } from './context/MatchUiContext';
import { useTheme } from './hooks/useTheme';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { SignupPage } from './pages/SignupPage';
import { NotFoundPage } from './pages/NotFoundPage';

export function App() {
  const { theme, toggleTheme } = useTheme();

  return (
    <AuthProvider>
      <MatchUiProvider>
        <BrowserRouter>
          <AppShell theme={theme} onToggleTheme={toggleTheme}>
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route path="/signup" element={<SignupPage />} />
              <Route path="*" element={<NotFoundPage />} />
            </Routes>
          </AppShell>
        </BrowserRouter>
      </MatchUiProvider>
    </AuthProvider>
  );
}
