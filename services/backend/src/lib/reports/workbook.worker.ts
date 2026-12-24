import {parentPort} from 'node:worker_threads';
import type {IReportDataset, IReportLimits} from './types';
import {ReportError} from './types';
import {buildWorkbookBuffer} from './workbook';

interface IWorkbookRequest {
  id: number;
  dataset: IReportDataset;
  generatedAt: string;
  limits: IReportLimits;
  settingsUrl?: string;
}

export interface IWorkbookPort {
  postMessage(message: unknown): void;
}

/** Handles one workbook request and returns a structured, sanitized response. */
export async function handleWorkbookRequest(request: IWorkbookRequest, port: IWorkbookPort): Promise<void> {
  try {
    const buffer = await buildWorkbookBuffer(
      request.dataset,
      request.generatedAt,
      request.limits,
      request.settingsUrl,
    );
    port.postMessage({id: request.id, buffer});
  } catch (error) {
    const code = error instanceof ReportError ? error.code : 'WORKBOOK_GENERATION_FAILED';
    port.postMessage({id: request.id, errorCode: code});
  }
}

const workerPort = parentPort;
if (workerPort) {
  workerPort.on('message', (request: IWorkbookRequest) => {
    void handleWorkbookRequest(request, workerPort);
  });
}
