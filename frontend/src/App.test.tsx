import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from './App';

function mockFetchOk() {
  return vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(JSON.stringify({ status: 'ok' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  );
}

describe('Krikbuzz Live application shell', () => {
  it('renders branding and loading state before health response resolves', () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise(() => {}));

    render(<App />);

    expect(screen.getByRole('link', { name: /krikbuzz live/i })).toBeInTheDocument();
    expect(screen.getByText(/checking backend health/i)).toBeInTheDocument();
  });

  it('loads the live workspace after exact { status: "ok" } health response', async () => {
    const fetchSpy = mockFetchOk();

    render(<App />);

    await waitFor(() => {
      expect(screen.queryByText(/checking backend health/i)).not.toBeInTheDocument();
    });
    expect(screen.queryByText('Backend Unavailable')).not.toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/health',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('shows error state and rejects unexpected health payloads', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ status: 'ok', extra: 'unexpected' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('Backend Unavailable')).toBeInTheDocument();
    });
    expect(screen.queryByText('API Connected')).not.toBeInTheDocument();
  });

  it('retries health check after an initial network failure', async () => {
    const user = userEvent.setup();
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new Error('Network down'))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 'ok' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('Backend Unavailable')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /retry/i }));

    await waitFor(() => {
      expect(screen.queryByText('Backend Unavailable')).not.toBeInTheDocument();
    });
    const healthCalls = fetchSpy.mock.calls.filter(([url]) => url === '/api/health');
    expect(healthCalls).toHaveLength(2);
  });

  it('defaults to warm light theme, toggles to dark theme, persists, and supports keyboard activation', async () => {
    window.localStorage.removeItem('krikbuzz-theme');
    mockFetchOk();
    const user = userEvent.setup();

    render(<App />);

    const toggle = screen.getByRole('button', { name: /switch to dark theme/i });
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    toggle.focus();
    expect(toggle).toHaveFocus();

    await user.keyboard('{Enter}');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(window.localStorage.getItem('krikbuzz-theme')).toBe('dark');
    expect(screen.getByRole('button', { name: /switch to light theme/i })).toBeInTheDocument();

    await user.keyboard(' ');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(window.localStorage.getItem('krikbuzz-theme')).toBe('light');
  });
});
