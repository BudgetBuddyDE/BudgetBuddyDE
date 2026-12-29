import {vi} from 'vite-plus/test';

export const apiClient = {
  auth: {dataExport: {exportArchive: vi.fn()}},
  backend: {
    application: {importArchive: vi.fn(), exportArchive: vi.fn()},
    preference: {get: vi.fn(), update: vi.fn()},
    category: {getAll: vi.fn(), getValueHelp: vi.fn()},
    paymentMethod: {getAll: vi.fn(), getValueHelp: vi.fn()},
    budget: {getAll: vi.fn()},
    insights: {getReport: vi.fn()},
    attachment: {getById: vi.fn(), deleteById: vi.fn()},
    transaction: {
      getAll: vi.fn(),
      getAllTransactionAttachments: vi.fn(),
      getTransactionAttachments: vi.fn(),
      uploadTransactionAttachments: vi.fn(),
      deleteTransactionAttachments: vi.fn(),
    },
    recurringPayment: {getAll: vi.fn(), getOccurrences: vi.fn(), executePayment: vi.fn(), updateById: vi.fn()},
  },
};
export function resetApiClientMock() {
  for (const service of [...Object.values(apiClient.backend), apiClient.auth.dataExport]) {
    for (const method of Object.values(service)) method.mockReset();
  }
}
