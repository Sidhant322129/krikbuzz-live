import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '../context/AuthContext';
import { AskTheMatchPanel } from './AskTheMatchPanel';

function renderPanel(matchId = 'demo') {
  return render(
    <MemoryRouter>
      <AuthProvider>
        <AskTheMatchPanel matchId={matchId} />
      </AuthProvider>
    </MemoryRouter>,
  );
}

afterEach(() => {
  delete (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition;
  delete (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
  vi.restoreAllMocks();
});

describe('AskTheMatchPanel voice input (B3)', () => {
  it('hides microphone button when browser lacks SpeechRecognition and keeps typed Ask working', () => {
    renderPanel();
    expect(screen.queryByRole('button', { name: 'Ask with voice' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Ask a factual question about the match')).toBeInTheDocument();
  });

  it('fills editable transcript without auto-submitting, handles permission denial and cancellation', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const instances: MockSpeechRecognition[] = [];

    class MockSpeechRecognition {
      lang = 'en-IN';
      interimResults = false;
      maxAlternatives = 1;
      onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null =
        null;
      onerror: ((e: { error?: string }) => void) | null = null;
      onend: (() => void) | null = null;
      abort = vi.fn();
      start() {
        instances.push(this);
      }
      stop() {
        this.onend?.();
      }
    }

    (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition =
      MockSpeechRecognition;

    const user = userEvent.setup();
    renderPanel();

    // 1. Start listening & cancel
    await user.click(screen.getByRole('button', { name: 'Ask with voice' }));
    expect(screen.getByRole('button', { name: 'Cancel voice input' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel voice input' }));
    expect(instances[0]?.abort).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();

    // 2. Permission denied shows clear fallback message
    await user.click(screen.getByRole('button', { name: 'Ask with voice' }));
    act(() => {
      instances[1]?.onerror?.({ error: 'not-allowed' });
    });
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/microphone permission denied/i);
    });

    // 3. Transcript populates input and waits for explicit user confirmation
    await user.click(screen.getByRole('button', { name: 'Ask with voice' }));
    act(() => {
      instances[2]?.onresult?.({
        results: [[{ transcript: 'Who is the top scorer?' }]],
      });
    });
    await waitFor(() => {
      expect(screen.getByLabelText('Ask a factual question about the match')).toHaveValue(
        'Who is the top scorer?',
      );
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('links Ask evidence refs to the encoded scorecard route and displays verifiedThroughSeq honestly', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          answer: 'R. Sharma leads with 42 runs.',
          intent: 'top_scorer',
          source: 'direct_db',
          evidence: {
            matchId: 'demo match',
            cycleId: 'cycle-1',
            inningsNumber: 1,
            overs: '4.3',
            verifiedThroughSeq: 77,
            toolName: 'get_top_scorer',
            refs: ['batting:r-sharma'],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const user = userEvent.setup();
    renderPanel('demo match');

    await user.type(
      screen.getByLabelText('Ask a factual question about the match'),
      'Who is top scorer?',
    );
    await user.click(screen.getByRole('button', { name: 'Ask question' }));

    await waitFor(() => {
      expect(screen.getByText('R. Sharma leads with 42 runs.')).toBeInTheDocument();
    });

    expect(screen.getByText('Snapshot · I1 · 4.3 ov · #77')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /view evidence/i }));
    expect(screen.getByText('Overs: 4.3')).toBeInTheDocument();
    expect(screen.getByText('Snapshot seq: #77')).toBeInTheDocument();
    expect(screen.getByText(/opens live scorecard/i)).toBeInTheDocument();

    const refLink = screen.getByRole('link', { name: 'batting:r-sharma' });
    expect(refLink).toHaveAttribute('href', '/matches/demo%20match/scorecard#section-scorecard');
  });
});
