import type {TExpandedRecurringPayment, TExpandedTransaction} from '@budgetbuddyde/api/types';
import {EnvironmentNotSetError} from '@budgetbuddyde/core/error/EnvironmentNotSetError';
import {afterEach, describe, expect, it, vi} from 'vite-plus/test';
import {createApiKeyRequestConfig, fetchBudgetBuddyOverview, formatPaymentDetails, readConfigFromEnv} from './index';

const now = '2026-06-28T12:00:00.000Z';
const ownerId = 'user_123';
const category = {
  id: '11111111-1111-4111-8111-111111111111',
  ownerId,
  name: 'Groceries',
  description: null,
  createdAt: now,
  updatedAt: now,
};
const paymentMethod = {
  id: '22222222-2222-4222-8222-222222222222',
  ownerId,
  name: 'Main account',
  provider: 'Bank',
  address: 'DE00',
  description: null,
  createdAt: now,
  updatedAt: now,
};

const transactionFixture = {
  id: '33333333-3333-4333-8333-333333333333',
  ownerId,
  processedAt: now,
  receiver: 'Supermarket',
  transferAmount: -42.5,
  information: 'Weekly shop',
  createdAt: now,
  updatedAt: now,
  category,
  paymentMethod,
} as unknown as TExpandedTransaction;

const recurringPaymentFixture = {
  id: '44444444-4444-4444-8444-444444444444',
  ownerId,
  receiver: 'Streaming',
  transferAmount: -12.99,
  information: null,
  createdAt: now,
  updatedAt: now,
  category,
  paymentMethod,
  paused: false,
  executionPlan: 'monthly',
  startsOn: '2026-01-31',
} as unknown as TExpandedRecurringPayment;

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    headers: {
      'content-type': 'application/json',
    },
  });
}

describe('api-key-client example', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('requires an API key', () => {
    expect(() => readConfigFromEnv({BUDGETBUDDY_BACKEND_URL: 'https://backend.example.test'})).toThrow(
      new EnvironmentNotSetError('BUDGETBUDDY_API_KEY'),
    );
  });

  it('requires a backend URL', () => {
    expect(() => readConfigFromEnv({BUDGETBUDDY_API_KEY: 'bb-test-key'})).toThrow(
      new EnvironmentNotSetError('BUDGETBUDDY_BACKEND_URL'),
    );
  });

  it('creates the request config expected by the backend API key middleware', () => {
    expect(createApiKeyRequestConfig('bb-test-key')).toEqual({
      headers: {
        Accept: 'application/json',
        'x-api-key': 'bb-test-key',
      },
    });
  });

  it('formats transaction details with the processed date and note', () => {
    expect(formatPaymentDetails(transactionFixture)).toBe('date 2026-06-28; note Weekly shop');
  });

  it('formats recurring payment details with execution information', () => {
    expect(formatPaymentDetails(recurringPaymentFixture, new Date('2026-06-28T12:00:00.000Z'))).toBe(
      'plan monthly; first execution 2026-01-31; next execution 2026-06-30',
    );
  });

  it('does not calculate an execution date for paused recurring payments', () => {
    expect(formatPaymentDetails({...recurringPaymentFixture, paused: true}, new Date('2026-06-28T12:00:00.000Z'))).toBe(
      'plan monthly; first execution 2026-01-31; paused',
    );
  });

  it('fetches transactions and recurring payments through the API package', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        jsonResponse({
          status: 200,
          data: [
            {
              id: '33333333-3333-4333-8333-333333333333',
              ownerId,
              processedAt: now,
              receiver: 'Supermarket',
              transferAmount: -42.5,
              information: null,
              createdAt: now,
              updatedAt: now,
              category,
              paymentMethod,
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          status: 200,
          data: [
            {
              id: '44444444-4444-4444-8444-444444444444',
              ownerId,
              receiver: 'Streaming',
              transferAmount: -12.99,
              information: null,
              createdAt: now,
              updatedAt: now,
              category,
              paymentMethod,
              paused: false,
              executionPlan: 'monthly',
              startsOn: '2026-01-31',
            },
          ],
        }),
      );

    const overview = await fetchBudgetBuddyOverview({
      apiKey: 'bb-test-key',
      backendUrl: 'https://backend.example.test',
      limit: 3,
    });

    expect(overview.transactions).toHaveLength(1);
    expect(overview.recurringPayments).toHaveLength(1);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'https://backend.example.test/api/transaction?from=0&to=3',
      expect.objectContaining({
        headers: expect.any(Headers),
        method: 'GET',
      }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      'https://backend.example.test/api/recurringPayment?from=0&to=3',
      expect.objectContaining({
        headers: expect.any(Headers),
        method: 'GET',
      }),
    );

    const firstRequest = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(firstRequest.headers).toBeInstanceOf(Headers);
    expect((firstRequest.headers as Headers).get('x-api-key')).toBe('bb-test-key');
  });
  it.each(['0', '-1', 'abc'])('uses the default for invalid limit %s', limit => {
    expect(
      readConfigFromEnv({
        BUDGETBUDDY_BACKEND_URL: 'https://backend.test',
        BUDGETBUDDY_API_KEY: 'test',
        BUDGETBUDDY_RESULT_LIMIT: limit,
      }).limit,
    ).toBe(5);
  });
  const config = {apiKey: 'test', backendUrl: 'https://backend.test', limit: 5};
  const empty = () => jsonResponse({status: 200, data: [], totalCount: 0});
  it('returns empty collections', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => empty());
    await expect(fetchBudgetBuddyOverview(config)).resolves.toEqual({transactions: [], recurringPayments: []});
  });
  it.each([1, 2])('stops at failed request %i', async index => {
    const send = vi.spyOn(globalThis, 'fetch');
    if (index === 2) send.mockResolvedValueOnce(empty());
    send.mockRejectedValue(new Error('offline'));
    await expect(fetchBudgetBuddyOverview(config)).rejects.toThrow('offline');
    expect(send).toHaveBeenCalledTimes(index);
  });
});
