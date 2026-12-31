import {fromNodeHeaders} from 'better-auth/node';
import type {RequestHandler} from 'express';
import {writeStoredZip} from './lib/zip';
import {HTTPStatusCode} from './models/HttpStatusCode';

type TExportValue = string | number | boolean | Date | null;
export type TExportRecord = Record<string, TExportValue>;

export type TExportFormat = 'csv' | 'json';

export type TAuthExportData = {
  user: TExportRecord;
  sessions: TExportRecord[];
  accounts: TExportRecord[];
  apiKeys: TExportRecord[];
};

type TExportDependencies = {
  getSession: (headers: Headers) => Promise<{user: {id: string}} | null>;
  getData: (userId: string) => Promise<TAuthExportData>;
};

type TExportResource = keyof Omit<TAuthExportData, 'user'> | 'user';

const exportColumns: Record<TExportResource, string[]> = {
  user: ['id', 'name', 'email', 'emailVerified', 'image', 'createdAt', 'updatedAt'],
  sessions: ['id', 'userId', 'expiresAt', 'createdAt', 'updatedAt', 'ipAddress', 'userAgent'],
  accounts: [
    'id',
    'accountId',
    'providerId',
    'userId',
    'accessTokenExpiresAt',
    'refreshTokenExpiresAt',
    'scope',
    'createdAt',
    'updatedAt',
  ],
  // auth.apikey.key is deliberately never selected or exported.
  apiKeys: [
    'id',
    'name',
    'referenceId',
    'enabled',
    'createdAt',
    'updatedAt',
    'expiresAt',
    'rateLimitEnabled',
    'rateLimitTimeWindow',
    'rateLimitMax',
    'requestCount',
    'remaining',
    'lastRequest',
  ],
};

const resourceFileNames: Record<TExportResource, string> = {
  user: 'user',
  sessions: 'sessions',
  accounts: 'accounts',
  apiKeys: 'api-keys',
};

function createZip(files: Array<{name: string; content: string}>): Buffer {
  // Auth exports historically use zero timestamps in their ZIP metadata.
  return writeStoredZip(
    files.map(({name, content}) => ({name, content: Buffer.from(content, 'utf8')})),
    null,
  );
}

function serializeValue(value: TExportValue): string | number | boolean | null {
  return value instanceof Date ? value.toISOString() : value;
}

function serializeCsvValue(value: TExportValue): string {
  const serialized = serializeValue(value);
  let text = serialized === null ? '' : String(serialized);
  // Prevent spreadsheet applications from interpreting exported account data as a formula.
  if (/^[\t\r\n ]*[=+\-@]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function serializeResource(records: TExportRecord[], columns: string[], format: TExportFormat): string {
  if (format === 'json') {
    return `${JSON.stringify(
      records.map(record =>
        Object.fromEntries(columns.map(column => [column, serializeValue(record[column] ?? null)])),
      ),
      null,
      2,
    )}\n`;
  }

  return `${[columns.join(','), ...records.map(record => columns.map(column => serializeCsvValue(record[column] ?? null)).join(','))].join('\n')}\n`;
}

export function createAuthExportArchive(data: TAuthExportData, format: TExportFormat, exportedAt = new Date()): Buffer {
  const extension = format;
  const resources: Array<[TExportResource, TExportRecord[]]> = [
    ['user', [data.user]],
    ['sessions', data.sessions],
    ['accounts', data.accounts],
    ['apiKeys', data.apiKeys],
  ];
  const files = resources.map(([resource, records]) => ({
    name: `${resourceFileNames[resource]}.${extension}`,
    content: serializeResource(records, exportColumns[resource], format),
  }));
  const manifest = {
    schemaVersion: 1,
    archiveFormat: 'zip',
    format,
    exportedAt: exportedAt.toISOString(),
    resources: resources.map(([resource, records]) => ({
      file: `${resourceFileNames[resource]}.${extension}`,
      records: records.length,
      fields: exportColumns[resource],
    })),
  };

  return createZip([...files, {name: 'manifest.json', content: `${JSON.stringify(manifest, null, 2)}\n`}]);
}

export function createAuthExportHandler({getSession, getData}: TExportDependencies): RequestHandler {
  return async (req, res) => {
    res.set({'Cache-Control': 'no-store', Pragma: 'no-cache'});
    let authenticatedSession: Awaited<ReturnType<TExportDependencies['getSession']>>;
    try {
      authenticatedSession = await getSession(fromNodeHeaders(req.headers));
    } catch {
      res.status(HTTPStatusCode.SERVICE_UNAVAILABLE).json({error: 'Authentication service unavailable'});
      return;
    }
    if (!authenticatedSession) {
      res.status(HTTPStatusCode.UNAUTHORIZED).json({error: 'Unauthorized'});
      return;
    }

    const format = req.query.format;
    if (format !== undefined && format !== 'json' && format !== 'csv') {
      res.status(HTTPStatusCode.BAD_REQUEST).json({error: "format must be either 'json' or 'csv'"});
      return;
    }

    const selectedFormat: TExportFormat = format ?? 'json';
    let archive: Buffer;
    try {
      archive = createAuthExportArchive(await getData(authenticatedSession.user.id), selectedFormat);
    } catch {
      res.status(HTTPStatusCode.INTERNAL_SERVER_ERROR).json({error: 'Failed to export authentication data'});
      return;
    }
    const date = new Date().toISOString().slice(0, 10);

    res
      .status(HTTPStatusCode.OK)
      .set({
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="budgetbuddy-auth-export-${date}.zip"`,
        'X-Content-Type-Options': 'nosniff',
      })
      .send(archive);
  };
}
