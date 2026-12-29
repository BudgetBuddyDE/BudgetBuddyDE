import {describe, expect, it, vi} from 'vite-plus/test';
import {z} from 'zod';
import {applyBatchUpdates, createBatchSchema, hasAllOwnedIds, updateBatchSchema} from '../router/batch';

describe('batch route contracts', () => {
  const item = z.object({name: z.string().min(1)});
  const id = z.string().uuid();
  const update = z.object({name: z.string().min(1).optional()});

  it.each([
    [0, false],
    [1, true],
    [100, true],
    [101, false],
  ] as const)('validates %i create and update rows', (length, success) => {
    const rows = Array.from({length}, (_, index) => ({
      id: '00000000-0000-4000-8000-' + String(index).padStart(12, '0'),
      data: {name: String(index)},
    }));
    expect(createBatchSchema(item).safeParse(rows.map(row => row.data)).success).toBe(success);
    expect(updateBatchSchema(id, update).safeParse({updates: rows}).success).toBe(success);
  });
  it('rejects malformed and duplicate update IDs before persistence', () => {
    const schema = updateBatchSchema(id, update);
    const firstId = '00000000-0000-4000-8000-000000000001';
    const secondId = '00000000-0000-4000-8000-000000000002';
    expect(
      schema.safeParse({
        updates: [
          {id: firstId, data: {name: 'updated'}},
          {id: secondId, data: {}},
        ],
      }).success,
    ).toBe(true);
    expect(
      schema.safeParse({
        updates: [
          {id: firstId, data: {}},
          {id: firstId, data: {}},
        ],
      }).success,
    ).toBe(false);
    expect(schema.safeParse({updates: [{id: 'not-a-uuid', data: {}}]}).success).toBe(false);
  });

  it('checks all requested IDs against the owner-filtered lookup', async () => {
    const findOwned = vi.fn(async (_userId: string, ids: readonly string[]) => ids.slice(0, 1).map(id => ({id})));
    await expect(hasAllOwnedIds('user-1', ['a', 'b'], findOwned)).resolves.toBe(false);
    expect(findOwned).toHaveBeenCalledWith('user-1', ['a', 'b']);
    await expect(hasAllOwnedIds('user-1', ['a'], findOwned)).resolves.toBe(true);
    await expect(hasAllOwnedIds('user-1', ['a', 'a'], findOwned)).resolves.toBe(true);
    expect(findOwned).toHaveBeenLastCalledWith('user-1', ['a']);
  });

  it('returns updates in request order', async () => {
    expect(await applyBatchUpdates({}, [2, 1], async (_, index) => 'updated-' + index, String)).toEqual([
      'updated-2',
      'updated-1',
    ]);
  });
  it('stops at the first missing update', async () => {
    const write = vi.fn(async (_tx: object, index: number) => (index === 1 ? undefined : 'updated'));
    await expect(applyBatchUpdates({}, [0, 1, 2], write, index => 'update ' + index + ' failed')).rejects.toThrow(
      'update 1 failed',
    );
    expect(write.mock.calls.map(([, index]) => index)).toEqual([0, 1]);
  });
});
