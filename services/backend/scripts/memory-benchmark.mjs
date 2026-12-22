import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';

// Keep local credentials, background jobs and external services out of the measurement.
process.env = {
  NODE_ENV: 'production',
  DOTENV_CONFIG_PATH: process.platform === 'win32' ? 'NUL' : '/dev/null',
  DATABASE_URL: 'postgres://127.0.0.1:1/benchmark',
  BASE_URL: 'https://example.org',
  TRUSTED_ORIGINS: 'https://example.org',
  AUTH_SECRET: randomBytes(32).toString('hex'),
  LOG_USER_PSEUDONYM_KEY: randomBytes(32).toString('hex'),
  MCP_SERVICE_SECRET: randomBytes(32).toString('hex'),
  RESEND_API_KEY: 'benchmark',
  LOG_LEVEL: 'error',
  OTEL_TRACES_EXPORTER: 'otlp',
  OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:1',
};

const require = createRequire(import.meta.url);
function sample(stage) {
  console.log(JSON.stringify({stage, modules: Object.keys(require.cache).length, ...process.memoryUsage()}));
}

sample('node');
const {createApp} = require('../build/src/server.js');
const server = createApp().listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  sample('ready');
  const url = `http://127.0.0.1:${server.address().port}/health`;
  for (let i = 0; i < 20; i++) assert.equal((await fetch(url, {method: 'HEAD'})).status, 200);
  await delay(30_000);
  sample('idle');
  for (const id of ['sharp', '@aws-sdk/client-s3', '@aws-sdk/s3-request-presigner', 'resend']) {
    assert.equal(require.cache[require.resolve(id)], undefined, `${id} loaded at startup`);
    require(id);
  }
  await delay(30_000);
  sample('idle-with-optional-modules');
} finally {
  server.close();
  await require('../build/src/instrumentation.js').stopTelemetry?.();
}
