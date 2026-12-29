import type {TCategory} from '@budgetbuddyde/api/category';
import type {TPaymentMethod} from '@budgetbuddyde/api/paymentMethod';
import type {TRecurringPaymentOccurrence} from '@budgetbuddyde/api/recurringPayment';
import {describe, expect, it, vi} from 'vite-plus/test';
import {apiClient} from '@/test/mocks/apiClient';
import {dateRangePickerMock} from '@/test/mocks/dateRangePicker';
import {act, fireEvent, render, screen, waitFor} from '@/test/testing-library';
import {RecurringPaymentOccurrenceTable} from './RecurringPaymentOccurrenceTable';

const {getOccurrences} = apiClient.backend.recurringPayment;

vi.mock('@/components/Filter', () => ({FilterWrapper: () => null}));
vi.mock('@/components/Category/CategoryChip', () => ({CategoryChip: () => null}));
vi.mock('@/components/PaymentMethod/PaymentMethodChip', () => ({PaymentMethodChip: () => null}));
vi.mock('@/components/Table', () => ({
  EntityTable: ({
    slice,
    toolbar,
  }: {
    toolbar: {children: React.ReactNode};
    slice: {data: Array<{scheduledFor: string; recurringPayment: {receiver: string}}>};
  }) => (
    <div>
      {toolbar.children}
      {slice.data.map(row => (
        <div key={row.scheduledFor}>{`${row.scheduledFor} ${row.recurringPayment.receiver}`}</div>
      ))}
    </div>
  ),
}));

describe('RecurringPaymentOccurrenceTable', () => {
  it('loads and renders separate occurrences from the same schedule', async () => {
    const recurringPayment = {
      id: 'schedule-1',
      executionPlan: 'weekly',
      startsOn: '2026-08-01',
      paused: false,
      receiver: 'Gym',
      transferAmount: -25,
      category: {id: 'category-1', name: 'Health'},
      paymentMethod: {id: 'payment-method-1', name: 'Card'},
    } as TRecurringPaymentOccurrence['recurringPayment'];
    getOccurrences.mockResolvedValue([
      {
        data: [
          {scheduledFor: '2026-08-07', recurringPayment},
          {scheduledFor: '2026-08-14', recurringPayment},
        ],
        totalCount: 2,
      },
      null,
    ]);

    render(
      <RecurringPaymentOccurrenceTable
        initialRange={{
          dateFrom: '2026-08-01',
          dateTo: '2026-08-31',
          includePaused: false,
          categories: ['category-1' as TCategory['id']],
          paymentMethods: ['payment-method-1' as TPaymentMethod['id']],
        }}
      />,
    );

    await waitFor(() =>
      expect(getOccurrences).toHaveBeenCalledWith({
        $dateFrom: '2026-08-01',
        $dateTo: '2026-08-31',
        $includePaused: undefined,
        $categories: ['category-1'],
        $paymentMethods: ['payment-method-1'],
        from: 0,
        to: 15,
      }),
    );
    expect(await screen.findByText('2026-08-07 Gym')).toBeInTheDocument();
    expect(screen.getByText('2026-08-14 Gym')).toBeInTheDocument();
  });
  it.each(['result', 'error'])('keeps the latest range after a late %s', async outcome => {
    const first = Promise.withResolvers<unknown>();
    dateRangePickerMock.render = props => (
      <button
        onClick={() =>
          (props as {onDateRangeChange: (a: Date, b: Date) => void}).onDateRangeChange(
            new Date(2026, 8, 1),
            new Date(2026, 8, 30),
          )
        }
      >
        September
      </button>
    );
    const response = (scheduledFor: string) => [
      {data: [{scheduledFor, recurringPayment: {id: 'id', receiver: 'Gym'}}], totalCount: 1},
      null,
    ];
    getOccurrences.mockReturnValueOnce(first.promise).mockResolvedValueOnce(response('2026-09-07'));
    render(
      <RecurringPaymentOccurrenceTable
        initialRange={{
          dateFrom: '2026-08-01',
          dateTo: '2026-08-31',
          includePaused: false,
          categories: [],
          paymentMethods: [],
        }}
      />,
    );
    fireEvent.click(screen.getByText('September'));
    await screen.findByText('2026-09-07 Gym');
    expect(getOccurrences).toHaveBeenLastCalledWith(
      expect.objectContaining({$dateFrom: '2026-09-01', $dateTo: '2026-09-30'}),
    );
    await act(async () => first.resolve(outcome === 'error' ? [null, new Error('late')] : response('2026-08-07')));
    expect(screen.getByText('2026-09-07 Gym')).toBeInTheDocument();
    expect(screen.queryByText('2026-08-07 Gym')).not.toBeInTheDocument();
  });
});
