import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AuthProvider } from '../context/AuthContext';
import { AskTheMatchPanel } from './AskTheMatchPanel';

function renderPanel() {
  return render(
    <AuthProvider>
      <AskTheMatchPanel matchId="demo" />
    </AuthProvider>,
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
    instances[1]?.onerror?.({ error: 'not-allowed' });
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/microphone permission denied/i);
    });

    // 3. Transcript populates input and waits for explicit user confirmation
    await user.click(screen.getByRole('button', { name: 'Ask with voice' }));
    instances[2]?.onresult?.({
      results: [[{ transcript: 'Who is the top scorer?' }]],
    });
    await waitFor(() => {
      expect(screen.getByLabelText('Ask a factual question about the match')).toHaveValue(
        'Who is the top scorer?',
      );
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
