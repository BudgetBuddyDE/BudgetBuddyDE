import {EventEmitter} from 'node:events';
import {describe, expect, it, vi} from 'vite-plus/test';
import type {IReportDataset} from '../lib/reports/types';
import {closeReportWorkbookPool, getReportWorkbookPool, WorkbookPool} from '../lib/reports/workbookPool';

class FakeWorker extends EventEmitter {
  public messages: Array<{id: number; dataset: IReportDataset}> = [];
  public terminated = false;

  postMessage(message: {id: number; dataset: IReportDataset}) {
    this.messages.push(message);
  }

  async terminate() {
    this.terminated = true;
  }
}

const task = {
  dataset: {periodKey: '2026-11'} as IReportDataset,
  generatedAt: '2026-12-25T00:00:00.000Z',
  limits: {maxTransactions: 10, maxExecutions: 10, maxWorkbookBytes: 1000},
};

describe('WorkbookPool', () => {
  it('bounds parallelism and queues work backpressure', async () => {
    const workers: FakeWorker[] = [];
    const factory = vi.fn(() => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker as never;
    });
    const pool = new WorkbookPool({size: 1, queueSize: 1, workerFactory: factory});
    const first = pool.generate(task);
    const second = pool.generate(task);
    await expect(pool.generate(task)).rejects.toThrow('queue is full');
    expect(workers).toHaveLength(1);
    expect(workers[0].messages).toHaveLength(1);
    const firstId = workers[0].messages[0].id;
    workers[0].emit('message', {id: firstId, buffer: new Uint8Array([1, 2])});
    await expect(first).resolves.toEqual(Buffer.from([1, 2]));
    expect(workers[0].messages).toHaveLength(2);
    const secondId = workers[0].messages[1].id;
    workers[0].emit('message', {id: secondId, buffer: new Uint8Array([3])});
    await expect(second).resolves.toEqual(Buffer.from([3]));
    await pool.close();
    await pool.close();
    expect(workers[0].terminated).toBe(true);
    await expect(pool.generate(task)).rejects.toThrow('closed');
  });

  it('propagates worker report errors and ignores unknown responses', async () => {
    const workers: FakeWorker[] = [];
    const pool = new WorkbookPool({
      size: 1,
      queueSize: 0,
      workerFactory: () => {
        const worker = new FakeWorker();
        workers.push(worker);
        return worker as never;
      },
    });
    const promise = pool.generate(task);
    const id = workers[0].messages[0].id;
    workers[0].emit('message', {id: id + 999, buffer: new Uint8Array([9])});
    workers[0].emit('message', {id, errorCode: 'WORKBOOK_SIZE_LIMIT_EXCEEDED'});
    await expect(promise).rejects.toMatchObject({code: 'WORKBOOK_SIZE_LIMIT_EXCEEDED'});
    await pool.close();
  });

  it('rejects active work and spares replacements until new work arrives', async () => {
    const workers: FakeWorker[] = [];
    const pool = new WorkbookPool({
      size: 1,
      queueSize: 1,
      workerFactory: () => {
        const worker = new FakeWorker();
        workers.push(worker);
        return worker as never;
      },
    });
    const first = pool.generate(task);
    workers[0].emit('error', new Error('crashed'));
    // A crashing worker also emits exit; the failed-worker guard must prevent a second failure path.
    workers[0].emit('exit', 1);
    await expect(first).rejects.toThrow('crashed');
    // No queued work: keep the pool below size until generate replenishes it.
    expect(workers).toHaveLength(1);

    const second = pool.generate(task);
    expect(workers).toHaveLength(2);
    workers[1].emit('exit', 0);
    await expect(second).rejects.toThrow('exited with 0');
    expect(workers).toHaveLength(2);

    const third = pool.generate(task);
    const fourth = pool.generate(task);
    // The queued task triggers a replacement for the failed busy worker.
    expect(workers).toHaveLength(3);
    const closePromise = pool.close();
    await expect(third).rejects.toThrow('closed');
    await expect(fourth).rejects.toThrow('closed');
    await closePromise;
  });

  it('creates a reusable singleton and closes it cleanly', async () => {
    const first = getReportWorkbookPool();
    expect(getReportWorkbookPool()).toBe(first);
    await closeReportWorkbookPool();
    expect(getReportWorkbookPool()).not.toBe(first);
    await closeReportWorkbookPool();
    await closeReportWorkbookPool();
  });
});
