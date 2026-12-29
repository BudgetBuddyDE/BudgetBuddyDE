import {Provider} from 'react-redux';
import {expect, it, vi} from 'vite-plus/test';
import {SnackbarProvider} from '@/components/Snackbar';
import {makeStore} from '@/lib/store';
import {apiClient} from '@/test/mocks/apiClient';
import {fireEvent, render, screen, waitFor} from '@/test/testing-library';
import {RecurringPaymentTable} from './RecurringPaymentTable';

vi.mock('@/components/Table', () => ({
  BatchEntityDialog: () => null,
  EntityTable: ({
    slice,
    columns,
  }: {
    slice: {data: unknown[]};
    columns: {key: string; renderCell: (value: unknown, row: unknown) => React.ReactNode}[];
  }) => (slice.data.length ? columns.find(column => column.key === 'id')?.renderCell(null, slice.data[0]) : null),
  EntityMenu: ({actions}: {actions: {children: string; onClick: () => void}[]}) => (
    <>
      {actions.map(action => (
        <button key={action.children} onClick={action.onClick}>
          {action.children}
        </button>
      ))}
    </>
  ),
}));

it.each(['Pause', 'Resume', 'Execute payment'])('retries %s only on demand and refreshes on success', async label => {
  const service = apiClient.backend.recurringPayment;
  const payment = {id: 'schedule', paused: label === 'Resume'};
  service.getAll.mockResolvedValue([{data: [payment], totalCount: 1}, null]);
  const execute = label === 'Execute payment';
  const send = execute ? service.executePayment : service.updateById;
  send.mockResolvedValueOnce([null, new Error('offline')]).mockResolvedValue([{message: 'saved'}, null]);
  render(
    <Provider store={makeStore()}>
      <SnackbarProvider>
        <RecurringPaymentTable />
      </SnackbarProvider>
    </Provider>,
  );
  const click = async () => fireEvent.click(await screen.findByRole('button', {name: label}));
  await click();
  const retry = await screen.findByRole('button', {name: 'Retry'});
  const args = execute ? [payment.id] : [payment.id, {paused: !payment.paused}];
  expect(send.mock.calls).toEqual([args]);
  expect(service.getAll).toHaveBeenCalledOnce();
  fireEvent.click(retry);
  await waitFor(() => expect(service.getAll).toHaveBeenCalledTimes(2));
  expect(send.mock.calls).toEqual([args, args]);
  if (execute) {
    await click();
    await waitFor(() => expect(service.getAll).toHaveBeenCalledTimes(3));
    expect(send).toHaveBeenCalledTimes(3);
  }
});
