import {describe, expect, it, vi} from 'vite-plus/test';
import {authClient, revalidateSession} from '@/authClient';
import {SnackbarProvider} from '@/components/Snackbar';
import {fireEvent, render, screen, waitFor} from '@/test/testing-library';
import {SessionList} from './SessionList';
import {createSessionListItems} from './sessionListItems';

const formatDate = (date: Date) => date.toISOString().slice(0, 10);

function sessionItems() {
  return createSessionListItems(
    [
      {
        id: 'session-1',
        token: 'token-1',
        userAgent: 'Test Browser',
        ipAddress: '192.0.2.1',
        createdAt: new Date('2026-01-15T23:30:00.000Z'),
        expiresAt: new Date('2026-02-20T00:00:00.000Z'),
      },
    ],
    formatDate,
  );
}

describe('SessionList', () => {
  it('maps session dates with the provided server formatter', () => {
    expect(sessionItems()).toEqual([
      {
        id: 'session-1',
        token: 'token-1',
        userAgent: 'Test Browser',
        ipAddress: '192.0.2.1',
        createdAtLabel: '2026-01-15',
        expiresAtLabel: '2026-02-20',
      },
    ]);
  });

  it('renders server-formatted dates and revokes a session', async () => {
    vi.mocked(authClient.revokeSession).mockResolvedValue({data: {success: true}, error: null} as never);
    render(<SessionList sessions={sessionItems()} />, 'en-US', {wrapper: SnackbarProvider});

    expect(screen.getByText('2026-01-15')).toBeInTheDocument();
    expect(screen.getByText('2026-02-20')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Revoke session'}));

    await waitFor(() => expect(authClient.revokeSession).toHaveBeenCalledWith({token: 'token-1'}));
    await waitFor(() => expect(revalidateSession).toHaveBeenCalledOnce());
  });

  it('shows the empty state without sessions', () => {
    render(<SessionList sessions={[]} />, 'en-US', {wrapper: SnackbarProvider});
    expect(screen.getByText('No active sessions found.')).toBeInTheDocument();
  });
});
