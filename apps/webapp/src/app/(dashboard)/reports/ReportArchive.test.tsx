import {Provider} from 'react-redux';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test';
import {authClient} from '@/authClient';
import {makeStore} from '@/lib/store';
import {cleanup, fireEvent, render, screen, waitFor} from '@/test/testing-library';
import {ReportArchive} from './ReportArchive';

const mocks = vi.hoisted(() => ({get: vi.fn(), update: vi.fn(), list: vi.fn(), create: vi.fn(), download: vi.fn()}));
vi.mock('@/apiClient', () => ({apiClient: {backend: {preference: mocks, reports: mocks}}}));
vi.mock('@/components/Snackbar', () => ({useSnackbarContext: () => ({showSnackbar: vi.fn()})}));
const response = (enabled: boolean) => [{data: {ownerId: 'owner', reportsEnabled: enabled, timeZone: 'UTC'}}, null];
const row = {
  id: 'one',
  periodKey: '2025-03',
  version: 1,
  source: 'manual',
  transactionCount: 9,
  income: 400,
  expenses: 20,
  balance: 380,
  currency: 'EUR',
  createdAt: '2025-04-02T10:00:00Z',
  dataAt: '2025-04-02T09:00:00Z',
  bytes: 4096,
};
const view = () =>
  render(
    <Provider store={makeStore()}>
      <ReportArchive />
    </Provider>,
  );
function session(verified: boolean) {
  vi.mocked(authClient.useSession).mockReturnValue({
    isPending: false,
    data: {user: {id: 'owner', emailVerified: verified}},
  } as ReturnType<typeof authClient.useSession>);
}
describe('report archive', () => {
  beforeEach(() => {
    session(true);
    mocks.get.mockResolvedValue(response(true));
    mocks.list.mockResolvedValue([
      {data: {versions: [{...row, id: 'two', version: 2, balance: 390}, row], jobs: [], next: null}},
      null,
    ]);
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });
  it('hides stored data until activation and enables reports without subscribing', async () => {
    session(false);
    mocks.get.mockResolvedValueOnce(response(false));
    mocks.update.mockResolvedValueOnce(response(true));
    view();
    const activate = await screen.findByRole('button', {name: 'Enable reports'});
    expect(mocks.list).not.toHaveBeenCalled();
    fireEvent.click(activate);
    expect(await screen.findByText('Version 2')).toBeVisible();
    expect(screen.getByText('Version 1')).toBeVisible();
    expect(screen.getByText('€380.00')).toBeVisible();
    expect(mocks.update).toHaveBeenCalledWith({reportsEnabled: true});
    expect(screen.getByRole('checkbox')).toBeDisabled();
    expect(screen.getByRole('button', {name: 'Create report'})).toBeEnabled();
  });
  it('keeps the archive hidden on failed activation', async () => {
    mocks.get.mockResolvedValue(response(false));
    mocks.update.mockResolvedValueOnce([null, new Error()]);
    view();
    fireEvent.click(await screen.findByRole('button', {name: 'Enable reports'}));
    expect(await screen.findByText('Could not save this setting.')).toBeVisible();
    expect(mocks.list).not.toHaveBeenCalled();
    mocks.update.mockResolvedValueOnce(response(true));
    fireEvent.click(screen.getByRole('button', {name: /retry|try again/i}));
    expect(await screen.findByText('Version 2')).toBeVisible();
    expect(mocks.update).toHaveBeenCalledTimes(2);
  });
  it('keeps the successful download when a one-time email fails', async () => {
    mocks.list.mockResolvedValueOnce([
      {
        data: {
          versions: [row],
          jobs: [{status: 'ready', id: 'job', periodKey: row.periodKey, reportId: row.id, mailStatus: 'unknown'}],
          next: null,
        },
      },
      null,
    ]);
    view();
    expect(await screen.findByText(/Delivery is uncertain/)).toBeVisible();
    expect(screen.getAllByRole('button', {name: 'Download Excel'})).toHaveLength(2);
    mocks.get.mockResolvedValueOnce(response(false));
    fireEvent.focus(window);
    expect(await screen.findByRole('button', {name: 'Enable reports'})).toBeVisible();
    expect(screen.queryByText('Version 1')).toBeNull();
  });
  it('reuses the mail request ID when the main button is pressed after losing a response', async () => {
    mocks.create
      .mockResolvedValueOnce([null, new Error('lost response')])
      .mockResolvedValueOnce([
        {data: {status: 'ready', id: 'job', periodKey: '2025-03', reportId: row.id, mailStatus: 'sent'}},
        null,
      ]);
    view();
    fireEvent.click(await screen.findByRole('checkbox'));
    const button = screen.getByRole('button', {name: 'Create report'});
    fireEvent.click(button);
    await screen.findByText('Could not submit the request.');
    fireEvent.click(button);
    expect(await screen.findByText(/Email sent/)).toBeVisible();
    expect(mocks.create).toHaveBeenCalledTimes(2);
    expect(mocks.create.mock.calls[1][0]).toEqual(mocks.create.mock.calls[0][0]);
  });
  it('sends an explicit one-time request and reports reuse', async () => {
    mocks.create.mockResolvedValueOnce([
      {data: {status: 'ready', id: 'job', periodKey: '2025-03', reused: true, reportId: 'one', mailStatus: 'sent'}},
      null,
    ]);
    view();
    const check = await screen.findByRole('checkbox');
    expect(check).not.toBeChecked();
    fireEvent.click(check);
    fireEvent.click(screen.getByRole('button', {name: 'Create report'}));
    await waitFor(() =>
      expect(mocks.create).toHaveBeenCalledWith(
        expect.objectContaining({sendEmail: true, requestId: expect.any(String)}),
      ),
    );
    expect(await screen.findByText(/This report already exists/)).toBeVisible();
  });
});
