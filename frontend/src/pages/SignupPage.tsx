import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Loader2, UserPlus } from 'lucide-react';
import { signupRequestSchema } from '@krikbuzz/shared';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, signupApi } from '../lib/auth';
import { BrandMark } from '../components/BrandMark';

export function SignupPage() {
  const navigate = useNavigate();
  const { setSession } = useAuth();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting) return;

    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    const parsed = signupRequestSchema.safeParse({ name, email, password });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Please check your registration details.');
      return;
    }

    setError(null);
    setIsSubmitting(true);
    try {
      const auth = await signupApi(parsed.data);
      setSession(auth);
      void navigate('/');
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to create your account right now. Please try again.',
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section className="kb-animate-enter kb-scoreboard-surface mx-auto mt-4 w-full max-w-md rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-6 shadow-[var(--kb-shadow-md)] sm:mt-8 sm:p-8">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-[var(--kb-accent)]">
          <UserPlus className="h-4 w-4" aria-hidden="true" />
          <span className="text-[11px] font-bold tracking-wider uppercase">Fan Account</span>
        </div>
        <BrandMark size={30} />
      </div>

      <h1 className="mt-4 text-2xl font-extrabold tracking-tight text-[var(--kb-text)]">
        Create your account
      </h1>
      <p className="mt-1.5 text-sm text-[var(--kb-text-muted)]">
        Join live over predictions, moderated fan chat, and grounded match Q&amp;A.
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
            htmlFor="signup-name"
            className="text-xs font-bold tracking-wide text-[var(--kb-text-secondary)] uppercase"
          >
            Full name
          </label>
          <input
            id="signup-name"
            name="name"
            type="text"
            autoComplete="name"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Your name"
            className="h-11 rounded-xl border border-[var(--kb-border-strong)] bg-[var(--kb-surface-muted)] px-3.5 text-sm text-[var(--kb-text)] placeholder:text-[var(--kb-text-muted)]/70"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="signup-email"
            className="text-xs font-bold tracking-wide text-[var(--kb-text-secondary)] uppercase"
          >
            Email address
          </label>
          <input
            id="signup-email"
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
            htmlFor="signup-password"
            className="text-xs font-bold tracking-wide text-[var(--kb-text-secondary)] uppercase"
          >
            Password
          </label>
          <div className="relative flex items-center">
            <input
              id="signup-password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimum 8 characters"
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

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="signup-confirm"
            className="text-xs font-bold tracking-wide text-[var(--kb-text-secondary)] uppercase"
          >
            Confirm password
          </label>
          <input
            id="signup-confirm"
            name="confirmPassword"
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            required
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Re-enter your password"
            className="h-11 rounded-xl border border-[var(--kb-border-strong)] bg-[var(--kb-surface-muted)] px-3.5 text-sm text-[var(--kb-text)] placeholder:text-[var(--kb-text-muted)]/70"
          />
        </div>

        <button
          type="submit"
          disabled={isSubmitting}
          className="kb-press mt-2 inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[var(--kb-accent)] px-4 text-sm font-bold text-[#080D16] hover:bg-[var(--kb-accent-hover)] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          {isSubmitting ? 'Creating account…' : 'Create account'}
        </button>
      </form>

      <p className="mt-6 text-center text-sm text-[var(--kb-text-muted)]">
        Already have an account?{' '}
        <Link to="/login" className="font-bold text-[var(--kb-accent)] hover:underline">
          Sign in
        </Link>
      </p>
    </section>
  );
}
