import {beforeEach, describe, expect, it, vi} from 'vite-plus/test';
import {db} from './mocks/db';
import {createZipArchive} from '../router/applicationExport';
import {
  ApplicationImportFormatError,
  importApplicationArchive,
  parseApplicationImportArchive,
} from '../router/applicationImport';

const transaction = db.transaction;

async function categoriesArchive(categories: Array<{id: string; name: string; description: null}>) {
  return createZipArchive([
    {name: 'categories.json', content: Buffer.from(JSON.stringify(categories))},
    {
      name: 'manifest.json',
      content: Buffer.from(
        JSON.stringify({
          archiveFormat: 'zip',
          attachmentsIncluded: false,
          format: 'json',
          resources: [{file: 'categories.json', resource: 'categories', rowCount: categories.length}],
          schemaVersion: 1,
        }),
      ),
    },
  ]);
}

describe('application import archive parsing', () => {
  it('reads the JSON archive format emitted by application export', async () => {
    const archive = await createZipArchive([
      {
        name: 'categories.json',
        content: Buffer.from('[{"id":"0199d24e-aa34-7f5a-8a9f-5c1bcd4b9e53","name":"Food","description":null}]\n'),
      },
      {
        name: 'manifest.json',
        content: Buffer.from(
          JSON.stringify({
            archiveFormat: 'zip',
            attachmentsIncluded: false,
            format: 'json',
            resources: [{file: 'categories.json', resource: 'categories', rowCount: 1}],
            schemaVersion: 1,
          }),
        ),
      },
    ]);

    expect(parseApplicationImportArchive(archive)).toEqual({
      categories: [
        {
          row: 1,
          value: {id: '0199d24e-aa34-7f5a-8a9f-5c1bcd4b9e53', name: 'Food', description: null},
        },
      ],
    });
  });

  it('rejects archive entries that are not declared by the manifest', async () => {
    const archive = await createZipArchive([
      {name: 'unexpected.json', content: Buffer.from('[]')},
      {
        name: 'manifest.json',
        content: Buffer.from(
          JSON.stringify({
            archiveFormat: 'zip',
            attachmentsIncluded: false,
            format: 'json',
            resources: [],
            schemaVersion: 1,
          }),
        ),
      },
    ]);

    expect(() => parseApplicationImportArchive(archive)).toThrow('unexpected files');
  });

  it('restores CSV values escaped by the exporter', async () => {
    const archive = await createZipArchive([
      {
        name: 'categories.csv',
        content: Buffer.from('"id","ownerId","name","description"\r\n"id-1","owner","\'=SUM(A1:A2)",""\r\n'),
      },
      {
        name: 'manifest.json',
        content: Buffer.from(
          JSON.stringify({
            archiveFormat: 'zip',
            attachmentsIncluded: false,
            format: 'csv',
            resources: [{file: 'categories.csv', resource: 'categories', rowCount: 1}],
            schemaVersion: 1,
          }),
        ),
      },
    ]);

    expect(parseApplicationImportArchive(archive).categories?.[0]?.value).toMatchObject({
      description: null,
      name: '=SUM(A1:A2)',
    });
  });
});

describe('application import commit', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('persists commit-mode imports in a single transaction', async () => {
    const insertValues = vi.fn().mockResolvedValue(undefined);
    const txInsert = vi.fn().mockReturnValue({values: insertValues});
    transaction.mockImplementation(async (callback: (tx: {insert: typeof txInsert}) => Promise<unknown>) =>
      callback({insert: txInsert}),
    );

    const result = await importApplicationArchive(
      await categoriesArchive([{id: '0199d24e-aa34-7f5a-8a9f-5c1bcd4b9e53', name: 'Food', description: null}]),
      'user-1',
      'commit',
    );

    expect(transaction).toHaveBeenCalledOnce();
    expect(txInsert).toHaveBeenCalledOnce();
    expect(result.summary.created).toBe(1);
  });

  it('propagates a write failure so the transaction rolls back', async () => {
    transaction.mockImplementation(async (callback: (tx: unknown) => Promise<unknown>) =>
      callback({insert: () => ({values: vi.fn().mockRejectedValue(new Error('write failed'))})}),
    );

    await expect(
      importApplicationArchive(
        await categoriesArchive([{id: '0199d24e-aa34-7f5a-8a9f-5c1bcd4b9e53', name: 'Food', description: null}]),
        'user-1',
        'commit',
      ),
    ).rejects.toThrow('write failed');
  });

  it('chunks large resource inserts', async () => {
    const insertValues = vi.fn().mockResolvedValue(undefined);
    const txInsert = vi.fn().mockReturnValue({values: insertValues});
    transaction.mockImplementation(async (callback: (tx: {insert: typeof txInsert}) => Promise<unknown>) =>
      callback({insert: txInsert}),
    );

    const categories = Array.from({length: 1500}, () => ({
      id: crypto.randomUUID(),
      name: 'Category',
      description: null,
    }));

    await importApplicationArchive(await categoriesArchive(categories), 'user-1', 'commit');

    expect(txInsert).toHaveBeenCalledTimes(2);
    expect(insertValues).toHaveBeenCalledTimes(2);
  });

  it('rejects malformed archives as format errors', async () => {
    await expect(importApplicationArchive(Buffer.from('not a zip'), 'user-1', 'commit')).rejects.toBeInstanceOf(
      ApplicationImportFormatError,
    );
  });
  it.each(['preview', 'commit'] as const)('checks ownership and category links in a mixed %s', async mode => {
    const [fresh, owned, foreign, external, unknown, valid, invalid, missing] = Array.from(
      {length: 8},
      (_, index) => '0199d24e-aa34-7f5a-8a9f-5c1bcd4b9e5' + index,
    );
    const categories = [fresh, fresh, owned, foreign].map(id => ({
      id,
      name: 'Category',
      description: null,
      ownerId: 'untrusted',
    }));
    const budgets = [
      [valid, [fresh, owned, external]],
      [invalid, [foreign]],
      [missing, [unknown]],
    ].map(([id, categoryIds]) => ({id, categoryIds, type: 'e', name: 'Budget', budget: 50}));
    const files = Object.entries({categories, budgets});
    const resources = files.map(([resource, rows]) => ({resource, file: resource + '.json', rowCount: rows.length}));
    const archive = await createZipArchive([
      ...files.map(([resource, rows]) => ({name: resource + '.json', content: Buffer.from(JSON.stringify(rows))})),
      {
        name: 'manifest.json',
        content: Buffer.from(
          JSON.stringify({
            archiveFormat: 'zip',
            attachmentsIncluded: false,
            format: 'json',
            schemaVersion: 1,
            resources,
          }),
        ),
      },
    ]);
    db.query.categories.findMany
      .mockResolvedValueOnce([
        {id: owned, ownerId: 'me'},
        {id: foreign, ownerId: 'other'},
      ])
      .mockResolvedValueOnce([
        {id: external, ownerId: 'me'},
        {id: foreign, ownerId: 'other'},
      ]);
    const values = vi.fn().mockResolvedValue(undefined);
    if (mode === 'commit')
      transaction.mockImplementationOnce(async (callback: (tx: unknown) => Promise<void>) =>
        callback({insert: () => ({values})}),
      );
    const result = await importApplicationArchive(archive, 'me', mode);
    expect(result.summary).toEqual({received: 7, created: 2, failed: 4, skipped: 1});
    expect(result.resources.categories.failed.map(row => row.code)).toEqual(['duplicate', 'conflict']);
    expect(result.resources.categories.skipped).toMatchObject([{sourceId: owned}]);
    expect(result.resources.budgets.failed).toMatchObject([
      {sourceId: invalid, code: 'reference'},
      {sourceId: missing, code: 'reference'},
    ]);
    if (mode === 'preview') {
      expect(transaction).not.toHaveBeenCalled();
      expect(values).not.toHaveBeenCalled();
    } else {
      expect(transaction).toHaveBeenCalledOnce();
      expect(values.mock.calls).toMatchObject([
        [[{id: fresh, ownerId: 'me'}]],
        [[{id: valid, ownerId: 'me'}]],
        [[fresh, owned, external].map(categoryId => ({budgetId: valid, categoryId}))],
      ]);
    }
  });
});
