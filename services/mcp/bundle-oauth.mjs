import {Rolldown} from 'vite-plus/pack';

// Keep the resource server verifier without loading Better Auth's provider and plugin graph.
await Rolldown.build({
  input: 'src/oauth.ts',
  platform: 'node',
  external: ['./config', 'zod', 'zod/v4'],
  output: {file: 'build/src/oauth.js', format: 'cjs', codeSplitting: false, sourcemap: true},
});
