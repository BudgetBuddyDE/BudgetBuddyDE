import path from 'node:path';
import {Worker, type WorkerOptions} from 'node:worker_threads';
import {config} from '../../config';
import type {IReportDataset, IReportLimits} from './types';
import {ReportError} from './types';

export interface IWorkbookTask {
  dataset: IReportDataset;
  generatedAt: string;
  limits: IReportLimits;
  settingsUrl?: string;
}

interface IWorkerResponse {
  id: number;
  buffer?: Uint8Array;
  errorCode?: string;
}

interface IQueueEntry {
  id: number;
  task: IWorkbookTask;
  resolve: (buffer: Buffer) => void;
  reject: (error: Error) => void;
}

export interface IWorkbookPoolOptions {
  size: number;
  queueSize: number;
  workerFactory?: (script: string, options?: WorkerOptions) => Worker;
}

function isSourceRun(): boolean {
  return __filename.endsWith('.ts');
}

function defaultWorkerScript(): string {
  return path.join(__dirname, isSourceRun() ? 'workbook.worker.ts' : 'workbook.worker.js');
}

function defaultWorkerOptions(): WorkerOptions {
  // tsx is available in development; compiled builds run the emitted JavaScript worker directly.
  return {
    ...(isSourceRun() ? {execArgv: ['--import', 'tsx']} : {}),
    resourceLimits: {maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 64},
  };
}

/** Reusable bounded worker pool for CPU-heavy workbook generation. */
export class WorkbookPool {
  private readonly size: number;
  private readonly queueSize: number;
  private readonly workerFactory: (script: string, options?: WorkerOptions) => Worker;
  private readonly workers: Worker[] = [];
  private readonly idle: Worker[] = [];
  private readonly busy = new Map<Worker, number>();
  private readonly failedWorkers = new WeakSet<Worker>();
  private readonly pending = new Map<number, IQueueEntry>();
  private readonly queue: IQueueEntry[] = [];
  private nextId = 1;
  private closed = false;

  constructor(options: IWorkbookPoolOptions) {
    this.size = Math.max(1, options.size);
    this.queueSize = Math.max(0, options.queueSize);
    this.workerFactory = options.workerFactory ?? ((script, workerOptions) => new Worker(script, workerOptions));
  }

  private spawnWorker(): Worker {
    const worker = this.workerFactory(defaultWorkerScript(), defaultWorkerOptions());
    worker.on('message', (message: IWorkerResponse) => this.handleMessage(worker, message));
    worker.on('error', error => this.handleFailure(worker, error));
    worker.on('exit', code => {
      if (this.closed) return;
      if (this.failedWorkers.has(worker)) {
        this.failedWorkers.delete(worker);
        return;
      }
      this.handleFailure(worker, new Error(`Workbook worker exited with ${code}`));
    });
    return worker;
  }

  private ensureWorkers(): void {
    while (this.workers.length < this.size) {
      const worker = this.spawnWorker();
      this.workers.push(worker);
      this.idle.push(worker);
    }
  }

  private handleMessage(worker: Worker, message: IWorkerResponse): void {
    const entry = this.pending.get(message.id);
    if (!entry) return;
    this.pending.delete(message.id);
    this.busy.delete(worker);
    if (message.errorCode) {
      entry.reject(new ReportError(message.errorCode as ReportError['code']));
    } else {
      entry.resolve(Buffer.from(message.buffer ?? new Uint8Array()));
    }
    this.release(worker);
  }

  private handleFailure(worker: Worker, error: Error): void {
    if (this.closed || this.failedWorkers.has(worker)) return;
    this.failedWorkers.add(worker);
    const requestId = this.busy.get(worker);
    this.busy.delete(worker);
    if (requestId !== undefined) {
      const entry = this.pending.get(requestId);
      this.pending.delete(requestId);
      entry?.reject(error);
    }
    const workerIndex = this.workers.indexOf(worker);
    if (workerIndex >= 0) this.workers.splice(workerIndex, 1);
    const idleIndex = this.idle.indexOf(worker);
    if (idleIndex >= 0) this.idle.splice(idleIndex, 1);
    if (!this.closed && this.queue.length > 0) {
      const replacement = this.spawnWorker();
      this.workers.push(replacement);
      this.idle.push(replacement);
      this.dispatch();
    }
  }

  private release(worker: Worker): void {
    if (this.closed) return;
    if (this.queue.length > 0) {
      const entry = this.queue.shift() as IQueueEntry;
      this.assign(worker, entry);
    } else if (!this.idle.includes(worker) && this.workers.includes(worker)) {
      this.idle.push(worker);
    }
  }

  private assign(worker: Worker, entry: IQueueEntry): void {
    this.busy.set(worker, entry.id);
    this.pending.set(entry.id, entry);
    worker.postMessage({
      id: entry.id,
      dataset: entry.task.dataset,
      generatedAt: entry.task.generatedAt,
      limits: entry.task.limits,
      settingsUrl: entry.task.settingsUrl,
    });
  }

  private dispatch(): void {
    while (this.queue.length > 0 && this.idle.length > 0) {
      const worker = this.idle.pop() as Worker;
      const entry = this.queue.shift() as IQueueEntry;
      this.assign(worker, entry);
    }
  }

  generate(task: IWorkbookTask): Promise<Buffer> {
    if (this.closed) return Promise.reject(new Error('Workbook pool is closed'));
    this.ensureWorkers();
    return new Promise<Buffer>((resolve, reject) => {
      const entry: IQueueEntry = {id: this.nextId, task, resolve, reject};
      this.nextId += 1;
      const worker = this.idle.shift();
      if (worker) {
        this.assign(worker, entry);
        return;
      }
      if (this.queue.length >= this.queueSize) {
        reject(new Error('Workbook pool queue is full'));
        return;
      }
      this.queue.push(entry);
    });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    for (const entry of [...this.queue, ...this.pending.values()]) {
      entry.reject(new Error('Workbook pool closed'));
    }
    this.queue.length = 0;
    this.pending.clear();
    this.busy.clear();
    this.idle.length = 0;
    const workers = this.workers.splice(0);
    await Promise.allSettled(workers.map(worker => worker.terminate()));
  }
}

let sharedPool: WorkbookPool | undefined;

export function getReportWorkbookPool(): WorkbookPool {
  sharedPool ??= new WorkbookPool({
    size: config.reports.workerPoolSize,
    queueSize: config.reports.workerQueueSize,
  });
  return sharedPool;
}

export async function closeReportWorkbookPool(): Promise<void> {
  const pool = sharedPool;
  sharedPool = undefined;
  await pool?.close();
}
