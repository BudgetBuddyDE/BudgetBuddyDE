import {gunzipSync} from 'node:zlib';
import z from 'zod';
import {writeStoredZip} from '../lib/zip';

export const applicationExportResources = [
  'categories',
  'payment-methods',
  'transactions',
  'recurring-payments',
  'budgets',
  'attachments',
] as const;

export type TApplicationExportResource = (typeof applicationExportResources)[number];

export const applicationExportQuerySchema = z.object({
  format: z.enum(['csv', 'json']),
  resources: z
    .union([z.enum(applicationExportResources), z.array(z.enum(applicationExportResources))])
    .transform(value => (Array.isArray(value) ? value : [value]))
    .pipe(z.array(z.enum(applicationExportResources)).min(1))
    .transform(resources => [...new Set(resources)]),
});

export type TApplicationExportRow = Record<string, unknown>;

/** Raised when a generated export would exceed the configured size limit. */
export class ExportSizeLimitExceededError extends Error {
  constructor() {
    super('The export exceeds the maximum size');
    this.name = 'ExportSizeLimitExceededError';
  }
}

type TransformableObjectBody = {
  transformToByteArray: () => Promise<Uint8Array>;
};

function isTransformableObjectBody(body: unknown): body is TransformableObjectBody {
  return typeof body === 'object' && body !== null && 'transformToByteArray' in body;
}

function isAsyncIterableObjectBody(body: unknown): body is AsyncIterable<Uint8Array | string> {
  return typeof body === 'object' && body !== null && Symbol.asyncIterator in body;
}

/** Converts an S3 object body into its original uploaded bytes. */
export async function objectBodyToBuffer(body: unknown, contentEncoding?: string): Promise<Buffer> {
  let buffer: Buffer;

  if (body instanceof Uint8Array) {
    buffer = Buffer.from(body);
  } else if (isTransformableObjectBody(body)) {
    buffer = Buffer.from(await body.transformToByteArray());
  } else if (isAsyncIterableObjectBody(body)) {
    const chunks: Buffer[] = [];
    for await (const chunk of body) chunks.push(Buffer.from(chunk));
    buffer = Buffer.concat(chunks);
  } else {
    throw new Error('Attachment object body is unavailable');
  }

  return contentEncoding?.split(',').some(encoding => encoding.trim().toLowerCase() === 'gzip')
    ? gunzipSync(buffer)
    : buffer;
}

/** Keeps original file names readable while keeping archive paths independent of object-store keys. */
export function attachmentExportPath(attachmentId: string, fileName: string): string {
  const safeFileName =
    [...fileName]
      .map(character => (character === '/' || character === '\\' || character.charCodeAt(0) < 32 ? '_' : character))
      .join('')
      .replace(/^\.+/, '') || 'attachment';
  return `attachments/${Buffer.from(attachmentId, 'utf8').toString('base64url')}/${safeFileName}`;
}

const csvFormulaPrefix = /^[\t\r\n ]*[=+\-@]/;

function formatExportValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function escapeCsvValue(value: unknown): string {
  let text = formatExportValue(value);
  // Prevent spreadsheet applications from treating exported text as a formula.
  if (csvFormulaPrefix.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

export function serializeCsv(rows: TApplicationExportRow[], columns: readonly string[]): string {
  const header = columns.map(escapeCsvValue).join(',');
  const records = rows.map(row => columns.map(column => escapeCsvValue(row[column])).join(','));
  return `${[header, ...records].join('\r\n')}\r\n`;
}

export async function createZipArchive(entries: {name: string; content: Buffer}[], createdAt = new Date()) {
  return writeStoredZip(entries, createdAt);
}
