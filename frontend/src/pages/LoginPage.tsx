import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Loader2, LogIn } from 'lucide-react';
import { loginRequestSchema } from '@krikbuzz/shared';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, loginApi } from '../lib/auth';
import { BrandMark } from '../components/BrandMark';

export function LoginPage() {
  const navigate = useNavigate();
  const { setSession } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting) return;

    const parsed = loginRequestSchema.safeParse({ email, password });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Please check your email and password.');
      return;
    }

    setError(null);
    setIsSubmitting(true);
    try {
      const auth = await loginApi(parsed.data);
      setSession(auth);
      void navigate('/');
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to sign in right now. Please try again.',
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section className="kb-animate-enter kb-scoreboard-surface mx-auto mt-4 w-full max-w-md rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-6 shadow-[var(--kb-shadow-md)] sm:mt-8 sm:p-8">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-[var(--kb-accent)]">
          <LogIn className="h-4 w-4" aria-hidden="true" />
          <span className="text-[11px] font-bold tracking-wider uppercase">Account Access</span>
        </div>
        <BrandMark size={30} />
      </div>

      <h1 className="mt-4 text-2xl font-extrabold tracking-tight text-[var(--kb-text)]">
        Sign in to Krikbuzz Live
      </h1>
      <p className="mt-1.5 text-sm text-[var(--kb-text-muted)]">
        Access live over predictions, moderated fan chat, and grounded match Q&amp;A.
      </p>

      {error && (
        <div
          role="alert"
          className="mt-5 rounded-xl border border-[var(--kb-danger)]/40 bg-[var(--kb-danger-soft)] px-3.5 py-2.5 text-sm font-medium text-[var(--kb-danger)]"
        >
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-4" noValidate>
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="login-email"
            className="text-xs font-bold tracking-wide text-[var(--kb-text-secondary)] uppercase"
          >
            Email address
          </label>
          <input
            id="login-email"
            name="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className="h-11 rounded-xl border border-[var(--kb-border-strong)] bg-[var(--kb-surface-muted)] px-3.5 text-sm text-[var(--kb-text)] placeholder:text-[var(--kb-text-muted)]/70"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="login-password"
            className="text-xs font-bold tracking-wide text-[var(--kb-text-secondary)] uppercase"
          >
            Password
          </label>
          <div className="relative flex items-center">
            <input
              id="login-password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
              className="h-11 w-full rounded-xl border border-[var(--kb-border-strong)] bg-[var(--kb-surface-muted)] pr-11 pl-3.5 text-sm text-[var(--kb-text)] placeholder:text-[var(--kb-text-muted)]/70"
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute right-2 inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--kb-text-muted)] hover:bg-[var(--kb-surface)] hover:text-[var(--kb-text)]"
            >
              {showPassword ? (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        <button
          type="submit"
          disabled={isSubmitting}
          className="kb-press mt-2 inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[var(--kb-accent)] px-4 text-sm font-bold text-[#080D16] hover:bg-[var(--kb-accent-hover)] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          {isSubmitting ? 'Signing in…' : 'Sign in'}
        </button>
      </form>

      <p className="mt-6 text-center text-sm text-[var(--kb-text-muted)]">
        New to Krikbuzz Live?{' '}
        <Link to="/signup" className="font-bold text-[var(--kb-accent)] hover:underline">
          Create an account
        </Link>
      </p>
    </section>
  );
}
