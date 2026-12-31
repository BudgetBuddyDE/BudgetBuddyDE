import {NextIntlClientProvider} from 'next-intl';
import type {ReactElement} from 'react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test';
import {authClient} from '@/authClient';
import messages from '@/i18n/messages/en-US.json';
import {act, cleanup, fireEvent, render, screen, waitFor} from '@/test/testing-library';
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
    reportsEnabled: true,
    reportEmailsEnabled: false,
    reportOptedInAt: null,
    reportOptedOutAt: null,
    reportLastDeliveryAt: null,
    reportLastDeliveryStatus: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  },
});

const reportUi = () => (
  <NextIntlClientProvider locale="en-US" messages={messages}>
    <EmailReports />
  </NextIntlClientProvider>
);

const renderReports = () => render(reportUi());

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(authClient.useSession).mockReturnValue(session(true));
  get.mockResolvedValue([preference(), null]);
  update.mockResolvedValue([preference({reportEmailsEnabled: true}), null]);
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

    const descriptionId = checkbox.getAttribute('aria-describedby');
    expect(descriptionId).toBeTruthy();
    const description = document.getElementById(descriptionId as string);
    expect(description).toHaveTextContent('personal financial data');
    expect(description).toHaveTextContent('an updated report may be sent');

    fireEvent.click(checkbox);

    await waitFor(() => expect(update).toHaveBeenCalledWith({reportEmailsEnabled: true}));
    await waitFor(() => expect(checkbox).toBeChecked());
    expect(showSnackbar).toHaveBeenCalledWith({message: 'Email reports enabled.'});
    expect(screen.getByRole('link', {name: 'Privacy policy'})).toHaveAttribute(
      'href',
      'https://budget-buddy.de/privacy',
    );
  });

  it('shows only the loading state until preferences load', async () => {
    let resolveLoad: ((value: unknown) => void) | undefined;
    get.mockReturnValueOnce(
      new Promise(resolve => {
        resolveLoad = resolve;
      }),
    );
    renderReports();

    expect(screen.getByText('Loading report settings...')).toBeInTheDocument();
    expect(screen.queryByText('No delivery yet.')).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox', {name: 'Email reports'})).not.toBeInTheDocument();

    await act(async () => {
      resolveLoad?.([preference(), null]);
    });

    expect(await screen.findByRole('checkbox', {name: 'Email reports'})).toBeEnabled();
    expect(screen.getByText('No delivery yet.')).toBeInTheDocument();
  });

  it('disables reports and displays the last delivery status', async () => {
    get.mockResolvedValueOnce([
      preference({
        reportEmailsEnabled: true,
        reportLastDeliveryAt: '2026-12-02T08:00:00.000Z',
        reportLastDeliveryStatus: 'sent',
      }),
      null,
    ]);
    update.mockResolvedValueOnce([preference({reportEmailsEnabled: false}), null]);
    renderReports();

    const checkbox = await screen.findByLabelText('Email reports');
    await waitFor(() => expect(checkbox).toBeEnabled());
    expect(checkbox).toBeChecked();
    expect(screen.getByText('Sent')).toBeInTheDocument();
    expect(screen.getByText(/Last successful delivery: /)).toBeInTheDocument();

    fireEvent.click(checkbox);

    await waitFor(() => expect(update).toHaveBeenCalledWith({reportEmailsEnabled: false}));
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

  it('shows failure separately from the last successful delivery timestamp', async () => {
    get.mockResolvedValueOnce([
      preference({
        reportEmailsEnabled: true,
        reportLastDeliveryAt: '2026-12-02T08:00:00.000Z',
        reportLastDeliveryStatus: 'failed',
      }),
      null,
    ]);
    renderReports();

    expect(await screen.findByText('Failed')).toBeInTheDocument();
    expect(screen.getByText(/Last successful delivery: /)).toBeInTheDocument();
    expect(screen.queryByText(/Failed - /)).not.toBeInTheDocument();
  });

  it('retries after failing to load preferences without showing an empty delivery state', async () => {
    get.mockResolvedValueOnce([null, new Error('offline')]).mockResolvedValueOnce([preference(), null]);
    renderReports();

    expect(await screen.findByText('Could not load report settings. Please try again.')).toBeInTheDocument();
    expect(screen.queryByText('No delivery yet.')).not.toBeInTheDocument();
    expect(screen.queryByText('Loading report settings...')).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox', {name: 'Email reports'})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Retry'}));

    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(await screen.findByLabelText('Email reports')).toBeEnabled();
    expect(screen.getByText('No delivery yet.')).toBeInTheDocument();
  });

  it('shows a pending state while saving and clears it when saving fails', async () => {
    let resolveUpdate: ((value: unknown) => void) | undefined;
    update.mockReturnValueOnce(
      new Promise(resolve => {
        resolveUpdate = resolve;
      }),
    );
    renderReports();

    const checkbox = await screen.findByLabelText('Email reports');
    await waitFor(() => expect(checkbox).toBeEnabled());
    fireEvent.click(checkbox);

    expect(checkbox).toBeDisabled();
    expect(screen.getByText('Saving...')).toBeInTheDocument();

    await act(async () => {
      resolveUpdate?.([null, new Error('offline')]);
    });

    await waitFor(() =>
      expect(showSnackbar).toHaveBeenCalledWith(
        expect.objectContaining({message: 'Could not update email reports. Please try again.'}),
      ),
    );
    const call = showSnackbar.mock.calls[0][0] as {action: ReactElement<{onClick: () => void}>};
    expect(call.action).toBeTruthy();
    expect(checkbox).not.toBeChecked();
    expect(checkbox).toBeEnabled();
    expect(screen.queryByText('Saving...')).not.toBeInTheDocument();
  });

  it('handles rejected requests and handles retry action', async () => {
    update
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce([preference({reportEmailsEnabled: true}), null]);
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

  it('does not enable reports from a stale retry after verification changes', async () => {
    update.mockResolvedValueOnce([null, new Error('offline')]);
    const {rerender} = renderReports();

    const checkbox = await screen.findByLabelText('Email reports');
    await waitFor(() => expect(checkbox).toBeEnabled());
    fireEvent.click(checkbox);
    await waitFor(() => expect(showSnackbar).toHaveBeenCalled());
    const action = (showSnackbar.mock.calls[0][0] as {action: {props: {onClick: () => void}}}).action;

    vi.mocked(authClient.useSession).mockReturnValue(session(false));
    rerender(reportUi());
    expect(await screen.findByText('Please verify your email address to enable email reports.')).toBeInTheDocument();

    action.props.onClick();

    expect(update).toHaveBeenCalledTimes(1);
    expect(checkbox).not.toBeChecked();
  });

  it('does not reuse a stale retry action after a successful toggle', async () => {
    update
      .mockResolvedValueOnce([null, new Error('offline')])
      .mockResolvedValueOnce([preference({reportEmailsEnabled: true}), null]);
    renderReports();

    const checkbox = await screen.findByLabelText('Email reports');
    await waitFor(() => expect(checkbox).toBeEnabled());
    fireEvent.click(checkbox);
    await waitFor(() => expect(showSnackbar).toHaveBeenCalled());
    const action = (showSnackbar.mock.calls[0][0] as {action: {props: {onClick: () => void}}}).action;

    fireEvent.click(checkbox);
    await waitFor(() => expect(checkbox).toBeChecked());
    expect(update).toHaveBeenCalledTimes(2);

    action.props.onClick();

    expect(update).toHaveBeenCalledTimes(2);
    expect(checkbox).toBeChecked();
  });
});
