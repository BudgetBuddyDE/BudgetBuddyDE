import {describe, expect, it} from 'vite-plus/test';
import {createSyntheticReportDataset, runReportBenchmark} from '../lib/reports/benchmark';

describe('report benchmark fixtures', () => {
  it('creates deterministic synthetic reports and returns bounded metrics', async () => {
    const dataset = createSyntheticReportDataset(0, 12);
    expect(dataset.transactions).toHaveLength(12);
    expect(dataset.language).toBe('en_US');
    expect(createSyntheticReportDataset(1, 4).language).toBe('de_DE');
    expect(dataset.categoryTotals.reduce((sum, group) => sum + group.transactionCount, 0)).toBe(12);
    expect(dataset.paymentMethodTotals.reduce((sum, group) => sum + group.transactionCount, 0)).toBe(12);

    const result = await runReportBenchmark({users: 2, transactionsPerUser: 8});
    expect(result).toMatchObject({reports: 2, totalRows: 16});
    expect(result.maxWorkbookBytes).toBeGreaterThan(0);
    expect(result.averageWorkbookBytes).toBeGreaterThan(0);
    expect(result.peakRssBytes).toBeGreaterThan(0);
    expect(result.durationMs).toBeGreaterThanOrEqual(0);

    const empty = await runReportBenchmark({users: 0, transactionsPerUser: 0});
    expect(empty).toMatchObject({reports: 0, totalRows: 0, maxWorkbookBytes: 0, averageWorkbookBytes: 0});
  });
});
