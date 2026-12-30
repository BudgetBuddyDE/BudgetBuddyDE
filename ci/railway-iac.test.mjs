import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {delimiter, join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const secret = 'fixture-sensitive-payload';
const change = {kind: 'variable.set', severity: 'safe', address: secret, after: {value: secret}, summary: secret};
const plan = (changes = [], extra = {}) => ({
  kind: 'railway.config.plan',
  version: 1,
  cliVersion: '5.91.2',
  environmentId: 'environment-id',
  configEtag: 'etag',
  sourceTree: 'source-tree',
  changeSetHash: `sha256:${'a'.repeat(64)}`,
  changeSet: {version: 1, changes, diagnostics: []},
  destructive: false,
  diff: secret,
  ...extra,
});

const fakePnpm = `#!${process.execPath}
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
assert.deepEqual(args.slice(0, 3), ['dlx', '@railway/cli@5.91.2', 'config']);
assert.deepEqual(args.slice(4, 8), ['--project', '8674d031-2d42-49d5-b756-bcc2cfcc2b47', '--environment', 'production']);
const steps = JSON.parse(process.env.FAKE_RAILWAY_STEPS);
const index = Number(fs.readFileSync(process.env.FAKE_RAILWAY_INDEX, 'utf8'));
const step = steps[index];
assert.equal(args[3], step?.command);
if (step.result) process.stdout.write(JSON.stringify(step.result));
else console.log('${secret}');
console.error('${secret}');
if (args[3] === 'plan') {
  assert.deepEqual(args.slice(8, 10), ['--json', '--out']);
  if (index === 0) fs.writeFileSync(process.env.FAKE_RAILWAY_PLAN, args[10]);
  if ('artifact' in step) fs.writeFileSync(args[10], JSON.stringify(step.artifact));
  assert.equal(fs.statSync(path.dirname(args[10])).mode & 0o777, 0o700);
} else {
  const firstPath = fs.readFileSync(process.env.FAKE_RAILWAY_PLAN, 'utf8');
  assert.deepEqual(args.slice(8), ['--plan', firstPath, '--yes', '--json']);
  assert.deepEqual(JSON.parse(fs.readFileSync(firstPath, 'utf8')), steps[0].artifact);
}
fs.writeFileSync(process.env.FAKE_RAILWAY_INDEX, String(index + 1));
process.exit(step.status ?? 0);
`;

// Every invocation runs against a fake executable. No Railway credentials or network access are needed.
function run(t, steps, message, status = 1) {
  const dir = mkdtempSync(join(tmpdir(), 'railway-iac-test-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const index = join(dir, 'index');
  writeFileSync(index, '0');
  writeFileSync(join(dir, 'pnpm'), fakePnpm, {mode: 0o700});
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('./railway-iac.mjs', import.meta.url))], {
    env: {
      PATH: `${dir}${delimiter}${process.env.PATH}`,
      TMPDIR: dir,
      FAKE_RAILWAY_STEPS: JSON.stringify(steps),
      FAKE_RAILWAY_INDEX: index,
      FAKE_RAILWAY_PLAN: join(dir, 'first-plan'),
    },
    encoding: 'utf8',
  });
  const logs = result.stdout + result.stderr;
  assert.doesNotMatch(logs, new RegExp(secret));
  assert.equal(result.status, status, logs);
  assert.match(logs, message);
  assert.equal(readdirSync(dir).filter(name => name.startsWith('railway-iac-')).length, 0);
  assert.equal(Number(readFileSync(index, 'utf8')), steps.length);
}

const planning = artifact => ({command: 'plan', artifact});
const applying = {command: 'apply', result: {status: 'applied', changes: [{status: 'applied', outputs: secret}]}};

test('skips apply for an empty plan', t => run(t, [planning(plan())], /Skipping apply/, 0));

test('applies exactly the checked artifact and verifies convergence', t =>
  run(t, [planning(plan([change])), applying, planning(plan())], /verification plan is empty/, 0));

test('fails on residual drift without applying again', t =>
  run(t, [planning(plan([change])), applying, planning(plan([change]))], /drift remains/));

for (const kind of ['resource.delete', 'variable.delete', 'resource.replace']) {
  test(`blocks ${kind} even with safe severity and a false destructive flag`, t =>
    run(t, [planning(plan([{...change, kind}]))], /Blocked destructive/));
}

test('reports known service and operation without printing values', t =>
  run(t, [planning(plan([{...change, address: 'service.MCP', kind: 'variable.delete'}]))], /MCP: variable.delete/));

test('blocks a destructive artifact flag', t =>
  run(t, [planning(plan([change], {destructive: true}))], /Blocked destructive/));

test('blocks destructive updates', t =>
  run(t, [planning(plan([{...change, kind: 'resource.update', severity: 'destructive'}]))], /Blocked destructive/));

test('blocks TCP proxy removal marked safe by the CLI', t =>
  run(
    t,
    [planning(plan([{...change, kind: 'resource.update', field: 'networking', after: {tcpProxies: {5432: null}}}]))],
    /Blocked destructive/,
  ));

test('blocks unknown operations without logging their names', t =>
  run(t, [planning(plan([{...change, kind: secret}]))], /unsupported changes/));

test('rejects malformed, unsupported, or missing artifacts', async t => {
  await t.test('missing', st => run(st, [{command: 'plan'}], /Invalid or unsupported/));
  await t.test('wrong version', st => run(st, [planning(plan([], {version: 2}))], /Invalid or unsupported/));
  await t.test('invalid change', st => run(st, [planning(plan([null]))], /Invalid or unsupported/));
  await t.test('ownership claim', st => run(st, [planning(plan([], {claim: true}))], /Invalid or unsupported/));
});

test('suppresses planning failure output', t => run(t, [{command: 'plan', status: 1}], /planning failed/));

test('rejects a failed apply result even when CLI exits zero', t =>
  run(
    t,
    [
      planning(plan([change])),
      {command: 'apply', result: {status: 'applied', changes: [{status: 'failed', summary: secret}]}},
    ],
    /did not report a successful apply/,
  ));

test('fails when the verification plan fails', t =>
  run(t, [planning(plan([change])), applying, {command: 'plan', status: 1}], /verification plan failed/));
