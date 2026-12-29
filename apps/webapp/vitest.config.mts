import {defineConfig, mergeConfig} from 'vite-plus';
import baseConfig from '../../vite.shared';
import react from '@vitejs/plugin-react';

// These suites replace shared UI modules or install server globals. Keep their
// module registries private without isolating the entire component suite.
const isolatedSuites = [
  'src/proxy.test.ts',
  'src/**/AllAttachmentsClient.test.tsx',
  'src/**/ApiKeyTable.test.tsx',
  'src/**/UserPreferences.test.tsx',
  'src/**/TransactionAttachments.test.tsx',
  'src/**/useTransactionAttachments.test.tsx',
  'src/**/RecurringPaymentTable.test.tsx',
  'src/**/RecurringPaymentOccurrenceTable.test.tsx',
];
export default mergeConfig(
  baseConfig,
  defineConfig({
    // Only this local React package uses source resolution. A global dev-source
    // condition would also select unpublished source files in Better Auth.
    resolve: {
      tsconfigPaths: true,
      alias: {'@budgetbuddyde/charts': new URL('../../packages/charts/src/index.ts', import.meta.url).pathname},
    },
    plugins: [react()],
    test: {
      projects: [
        {extends: true, test: {name: 'webapp', exclude: ['**/build/**', '**/node_modules/**', ...isolatedSuites]}},
        {extends: true, test: {name: 'webapp-isolated', include: isolatedSuites, isolate: true}},
      ],
      // happy-dom is significantly faster than jsdom for environment setup
      // and DOM operations while remaining fully compatible with @testing-library/react
      environment: 'happy-dom',
      setupFiles: ['./src/vitest.setup.ts'],
      // VM workers exhaust Windows file handles while loading the MUI icon barrel.
      pool: 'forks',
      maxWorkers: 6,
      // Vitest requires a separate execution group for this project's worker limit.
      sequence: {groupOrder: 1},
      deps: {
        optimizer: {
          // Pre-bundle heavy web dependencies (MUI, React, etc.) into fast ESM
          // chunks on first run; subsequent runs reuse the cache and skip
          // per-file re-transformation of node_modules
          client: {
            enabled: true,
            include: ['recharts'],
          },
        },
      },
    },
  }),
);
