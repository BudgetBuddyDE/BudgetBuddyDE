import {execFile} from 'node:child_process';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import {promisify} from 'node:util';
import {expect, it} from 'vite-plus/test';

// Each configuration needs fresh global OTel providers. Run the same compiled
// workspace package as the service and capture real protobuf requests.
const fixture = `
const {startTelemetry,stopTelemetry}=require('@budgetbuddyde/logger/instrumentation');
startTelemetry('backend','test');
startTelemetry('backend','test');
const {requestScope,operation,identify,pseudonym}=require('@budgetbuddyde/logger/node');
delete require.cache[require.resolve('@budgetbuddyde/logger/node')];
const {createServiceLogger:secondInstance}=require('@budgetbuddyde/logger/node');
const logger=secondInstance({service:'test',version:'1',runtime:'test'});
async function run(id){
 await requestScope(async()=>{
 identify(pseudonym(id));
 await operation('auth.session',async()=>{
 await new Promise(resolve=>setImmediate(resolve));
 logger.info('Request completed',{userId:id,email:'secret@example.test',cookie:'private-value',durationMs:12});
 logger.error(new Error('private-value'));
 logger.warn('Bearer privatecredential');
 logger.error('Error handling /error route: %o',new Error('private-value'),{operation:'localOnly'});
 });
 });
}
Promise.all([run('test-one'),run('test-two')]).then(()=>stopTelemetry()).catch(()=>process.exitCode=1);
`;
it.each([
  [false, false],
  [false, true],
  [true, false],
  [true, true],
])(
  'isolates logs=%s and traces=%s',
  async (logging, tracing) => {
    const seen: Record<string, Buffer[]> = {};
    const receiver = createServer((req, res) => {
      const parts: Buffer[] = [];
      req.on('data', chunk => parts.push(chunk));
      req.on('end', () => {
        (seen[req.url!] ??= []).push(Buffer.concat(parts));
        res.writeHead(200, {'content-type': 'application/x-protobuf'});
        res.end();
      });
    });
    await new Promise<void>(resolve => receiver.listen(0, '127.0.0.1', resolve));
    try {
      const {stdout} = await promisify(execFile)(process.execPath, ['-e', fixture], {
        timeout: 12000,
        env: {
          ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('OTEL_'))),
          LOG_USER_PSEUDONYM_KEY: 'x'.repeat(32),
          LOG_LEVEL: 'info',
          OTEL_LOGS_EXPORTER: logging ? 'otlp' : 'none',
          OTEL_TRACES_EXPORTER: tracing ? 'otlp' : 'none',
          OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:' + (receiver.address() as AddressInfo).port,
        },
      });
      const rows = stdout
        .trim()
        .split('\n')
        .map(line => JSON.parse(line));
      expect(rows).toHaveLength(8);
      expect(rows.filter(row => row.msg === 'Error handling /error route' && row.err.type === 'Error')).toHaveLength(2);
      expect(new Set(rows.map(r => r.requestId)).size).toBe(2);
      expect(new Set(rows.map(r => r.user_pseudonym)).size).toBe(2);
      expect(rows.every(r => !!r.trace_id === tracing)).toBe(true);
      expect(seen['/v1/logs']?.length ?? 0).toBe(Number(logging));
      expect(seen['/v1/traces']?.length ?? 0).toBe(Number(tracing));
      const bytes = Buffer.concat(Object.values(seen).flat());
      if (logging) expect(bytes.includes('Error handling /error route')).toBe(true);
      expect(bytes.includes('localOnly')).toBe(false);
      expect(stdout + bytes.toString()).not.toMatch(/secret@example|private-value|privatecredential|test-one|test-two/);
      for (const row of rows) {
        expect(row.user_pseudonym).toMatch(/^usr_[0-9a-f]{64}$/);
        if (logging || tracing) expect(bytes.includes(row.user_pseudonym)).toBe(true);
        if (tracing) expect(seen['/v1/traces'][0].includes(Buffer.from(row.trace_id, 'hex'))).toBe(true);
        if (tracing && logging) expect(seen['/v1/logs'][0].includes(Buffer.from(row.span_id, 'hex'))).toBe(true);
      }
    } finally {
      receiver.closeAllConnections();
      receiver.close();
    }
  },
  20000,
);

it.each(['disabled', 'missing', 'unreachable'])(
  'keeps logging when the collector is %s',
  async mode => {
    const {stdout} = await promisify(execFile)(process.execPath, ['-e', fixture], {
      timeout: 15000,
      env: {
        ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('OTEL_'))),
        LOG_LEVEL: 'info',
        LOG_USER_PSEUDONYM_KEY: '',
        OTEL_SDK_DISABLED: String(mode === 'disabled'),
        OTEL_EXPORTER_OTLP_ENDPOINT: mode === 'missing' ? '' : 'http://127.0.0.1:1',
        OTEL_LOGS_EXPORTER: 'otlp',
        OTEL_TRACES_EXPORTER: 'otlp',
      },
    });
    expect(stdout).toContain('Request completed');
    expect(stdout).not.toMatch(/user_pseudonym|private-value|privatecredential|test-one|test-two/);
    if (mode !== 'unreachable') expect(stdout).not.toContain('trace_id');
  },
  20000,
);
