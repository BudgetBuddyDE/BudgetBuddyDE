import {describe, expect, it, vi} from 'vite-plus/test';
import {authClient, revalidateSession} from '@/authClient';
import {SnackbarProvider} from '@/components/Snackbar';
import {fireEvent, render, screen, waitFor} from '@/test/testing-library';
import {AccountList} from './AccountList';
import {createAccountListItems} from './accountListItems';

const formatDate = (date: Date) => date.toISOString().slice(0, 10);

function accountItems() {
  return createAccountListItems(
    [{id: 'account-1', providerId: 'github', createdAt: new Date('2026-01-15T23:30:00.000Z')}],
    formatDate,
  );
}

describe('AccountList', () => {
  it('maps account dates with the provided server formatter', () => {
    expect(accountItems()).toEqual([{id: 'account-1', providerId: 'github', createdAtLabel: '2026-01-15'}]);
  });

  it('renders server-formatted dates and unlinks an account', async () => {
    vi.mocked(authClient.unlinkAccount).mockResolvedValue({data: {status: true}, error: null} as never);
    render(<AccountList accounts={accountItems()} />, 'en-US', {wrapper: SnackbarProvider});

    expect(screen.getByText(/github/)).toBeInTheDocument();
    expect(screen.getByText(/2026-01-15/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Unlink account'}));

    await waitFor(() => expect(authClient.unlinkAccount).toHaveBeenCalledWith({accountId: 'account-1'}));
    await waitFor(() => expect(revalidateSession).toHaveBeenCalledOnce());
  });

  it('shows the empty state without accounts', () => {
    render(<AccountList accounts={[]} />, 'en-US', {wrapper: SnackbarProvider});
    expect(screen.getByText('No linked accounts found.')).toBeInTheDocument();
  });
});
