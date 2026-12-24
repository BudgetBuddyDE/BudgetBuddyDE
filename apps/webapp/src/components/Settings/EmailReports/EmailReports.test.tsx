import {NextIntlClientProvider} from 'next-intl';
import type {ReactElement} from 'react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test';
import {authClient} from '@/authClient';
import messages from '@/i18n/messages/en-US.json';
import {cleanup, fireEvent, render, screen, waitFor} from '@/test/testing-library';
import {EmailReports} from './EmailReports';

const {get, update, showSnackbar} = vi.hoisted(() => ({get: vi.fn(), update: vi.fn(), showSnackbar: vi.fn()}));

vi.mock('@/apiClient', () => ({apiClient: {backend: {preference: {get, update}}}}));
vi.mock('@/components/Snackbar', () => ({useSnackbarContext: () => ({showSnackbar})}));

function session(emailVerified: boolean) {
  return {isPending: false, data: {user: {emailVerified}}} as ReturnType<typeof authClient.useSession>;
}

const preference = (overrides: Record<string, unknown> = {}) => ({
  data: {
    ownerId: 'user-a',
    onboardingCompleted: true,
    language: 'en_US',
    timeZone: 'Europe/Berlin',
    currency: 'EUR',
    reportEnabled: false,
    reportOptedInAt: null,
    reportOptedOutAt: null,
    reportLastDeliveryAt: null,
    reportLastDeliveryStatus: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  },
});

const renderReports = () =>
  render(
    <NextIntlClientProvider locale="en-US" messages={messages}>
      <EmailReports />
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(authClient.useSession).mockReturnValue(session(true));
  get.mockResolvedValue([preference(), null]);
  update.mockResolvedValue([preference({reportEnabled: true}), null]);
});

afterEach(() => cleanup());

describe('EmailReports', () => {
  it('loads preferences and enables reports for a verified user', async () => {
    renderReports();

    const checkbox = await screen.findByLabelText('Email reports');
    await waitFor(() => expect(checkbox).toBeEnabled());
    expect(checkbox).not.toBeChecked();
    expect(screen.getByText('No delivery yet.')).toBeInTheDocument();
    expect(screen.queryByText('Please verify your email address to enable email reports.')).not.toBeInTheDocument();

    fireEvent.click(checkbox);

    await waitFor(() => expect(update).toHaveBeenCalledWith({reportEnabled: true}));
    await waitFor(() => expect(checkbox).toBeChecked());
    expect(showSnackbar).toHaveBeenCalledWith({message: 'Email reports enabled.'});
    expect(screen.getByRole('link', {name: 'Privacy policy'})).toHaveAttribute(
      'href',
      'https://budget-buddy.de/privacy',
    );
  });

  it('disables reports and displays the last delivery status', async () => {
    get.mockResolvedValueOnce([
      preference({
        reportEnabled: true,
        reportLastDeliveryAt: '2026-12-02T08:00:00.000Z',
        reportLastDeliveryStatus: 'sent',
      }),
      null,
    ]);
    update.mockResolvedValueOnce([preference({reportEnabled: false}), null]);
    renderReports();

    const checkbox = await screen.findByLabelText('Email reports');
    await waitFor(() => expect(checkbox).toBeEnabled());
    expect(checkbox).toBeChecked();
    expect(screen.getByText(/Sent/)).toBeInTheDocument();

    fireEvent.click(checkbox);

    await waitFor(() => expect(update).toHaveBeenCalledWith({reportEnabled: false}));
    await waitFor(() => expect(checkbox).not.toBeChecked());
    expect(showSnackbar).toHaveBeenCalledWith({message: 'Email reports disabled.'});
  });

  it('blocks enabling and warns when the email is not verified', async () => {
    vi.mocked(authClient.useSession).mockReturnValue(session(false));
    renderReports();

    const checkbox = await screen.findByLabelText('Email reports');
    await waitFor(() =>
      expect(screen.getByText('Please verify your email address to enable email reports.')).toBeInTheDocument(),
    );
    expect(checkbox).toBeDisabled();
    expect(update).not.toHaveBeenCalled();
  });

  it('shows failed delivery status', async () => {
    get.mockResolvedValueOnce([
      preference({
        reportEnabled: true,
        reportLastDeliveryAt: '2026-12-02T08:00:00.000Z',
        reportLastDeliveryStatus: 'failed',
      }),
      null,
    ]);
    renderReports();

    expect(await screen.findByText(/Failed/)).toBeInTheDocument();
  });

  it('retries after failing to load preferences', async () => {
    get.mockResolvedValueOnce([null, new Error('offline')]).mockResolvedValueOnce([preference(), null]);
    renderReports();

    expect(await screen.findByText('Could not load report settings. Please try again.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Retry'}));

    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(await screen.findByLabelText('Email reports')).toBeEnabled();
  });

  it('shows a snackbar with retry and keeps the previous state when saving fails', async () => {
    update.mockResolvedValueOnce([null, new Error('offline')]);
    renderReports();

    const checkbox = await screen.findByLabelText('Email reports');
    await waitFor(() => expect(checkbox).toBeEnabled());
    fireEvent.click(checkbox);

    await waitFor(() =>
      expect(showSnackbar).toHaveBeenCalledWith(
        expect.objectContaining({message: 'Could not update email reports. Please try again.'}),
      ),
    );
    const call = showSnackbar.mock.calls[0][0] as {action: ReactElement<{onClick: () => void}>};
    expect(call.action).toBeTruthy();
    expect(checkbox).not.toBeChecked();
  });

  it('handles rejected requests and handles retry action', async () => {
    update.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([preference({reportEnabled: true}), null]);
    renderReports();

    const checkbox = await screen.findByLabelText('Email reports');
    await waitFor(() => expect(checkbox).toBeEnabled());
    fireEvent.click(checkbox);
    await waitFor(() => expect(showSnackbar).toHaveBeenCalled());
    const action = (showSnackbar.mock.calls[0][0] as {action: {props: {onClick: () => void}}}).action;
    action.props.onClick();

    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(checkbox).toBeChecked());
  });
});
