import {defineConfig, mergeConfig} from 'vite-plus';
import baseConfig from '../../vite.shared';

export default mergeConfig(
  baseConfig,
  defineConfig({
    test: {
      name: 'mcp',
      isolate: true,
      passWithNoTests: false,
      exclude: ['**/lib/**', '**/node_modules/**'],
    },
  }),
);
