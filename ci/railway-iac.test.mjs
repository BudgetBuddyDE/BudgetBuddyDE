import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {delimiter, join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {approved} from './railway-iac.mjs';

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
  const confirmation = step.destructive ? ['--confirm-destructive'] : [];
  assert.deepEqual(args.slice(8), ['--plan', firstPath, '--yes', ...confirmation, '--json']);
  assert.deepEqual(JSON.parse(fs.readFileSync(firstPath, 'utf8')), steps[0].artifact);
}
fs.writeFileSync(process.env.FAKE_RAILWAY_INDEX, String(index + 1));
process.exit(step.status ?? 0);
`;

// Every invocation runs against a fake executable. No Railway credentials or network access are needed.
function run(t, steps, message, status = 1, {version, ...env} = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'railway-iac-test-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const index = join(dir, 'index');
  const cwd = join(dir, 'repository');
  mkdirSync(cwd);
  mkdirSync(join(dir, 'plan-review'));
  if (version) {
    mkdirSync(join(dir, 'railway-plan'));
    writeFileSync(join(dir, 'railway-plan/version'), version);
  }
  writeFileSync(index, '0');
  writeFileSync(join(dir, 'pnpm'), fakePnpm, {mode: 0o700});
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('./railway-iac.mjs', import.meta.url))], {
    cwd,
    env: {
      PATH: `${dir}${delimiter}${process.env.PATH}`,
      TMPDIR: dir,
      IAC_REVISION: 'a'.repeat(40),
      ...env,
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
  if (!status && !env.IAC_MODE) {
    const output = readFileSync(join(dir, 'plan-review/version'), 'utf8');
    assert.match(output, /^(skip-[a-f0-9]{40}|\d{13}:[a-f0-9]{64})$/);
    return output;
  }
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
    run(t, [planning(plan([{...change, kind}]))], /Blocked destructive/, 0));
}

test('reports known service and operation without printing values', t =>
  run(t, [planning(plan([{...change, address: 'service.MCP', kind: 'variable.delete'}]))], /MCP: variable.delete/, 0));

test('blocks a destructive artifact flag', t =>
  run(t, [planning(plan([change], {destructive: true}))], /Blocked destructive/, 0));

test('blocks destructive updates', t =>
  run(t, [planning(plan([{...change, kind: 'resource.update', severity: 'destructive'}]))], /Blocked destructive/, 0));

test('blocks TCP proxy removal marked safe by the CLI', t =>
  run(
    t,
    [planning(plan([{...change, kind: 'resource.update', field: 'networking', after: {tcpProxies: {5432: null}}}]))],
    /Blocked destructive/,
    0,
  ));

const mixed = plan([change, {...change, kind: 'domain.delete', severity: 'destructive'}], {destructive: true});
const manual = {IAC_MODE: 'destructive'};

function approve(t) {
  const version = run(t, [planning(mixed)], /apply-iac-destructive/, 0);
  return {...manual, version};
}

test('only the approved mixed plan receives destructive confirmation and verification', t => {
  const env = approve(t);
  run(t, [planning(mixed), {...applying, destructive: true}, planning(plan())], /verification plan is empty/, 0, env);
});

test('approval is valid only during the 30-minute review window', t => {
  const {version: value} = approve(t);
  const issued = Number(value.split(':')[0]);
  const valid = offset => approved(mixed, 'a'.repeat(40), value, issued + offset);
  assert.equal(valid(-1), false);
  assert.equal(valid(30 * 60_000 - 1), true);
  assert.equal(valid(30 * 60_000), false);
});

test('rejects approval after a revision or plan change', t => {
  const env = approve(t);
  run(t, [planning(mixed)], /mismatched/, 1, {...env, IAC_REVISION: 'b'.repeat(40)});
  for (const patch of [
    {environmentId: 'other'},
    {configEtag: 'changed'},
    {sourceTree: 'other'},
    {changeSetHash: `sha256:${'b'.repeat(64)}`},
    {changeSet: plan([change]).changeSet},
  ]) {
    run(t, [planning({...mixed, ...patch})], /mismatched/, 1, env);
  }
});

test('rejects missing approval, wrong mode and non-destructive manual plans', t => {
  const version = run(t, [planning(plan())], /Skipping apply/, 0);
  run(t, [], /No destructive plan/, 1, {...manual, version});
  run(t, [], /local checks/, 1, manual);
  run(t, [], /Invalid Railway IaC mode/, 1, {IAC_MODE: 'other'});
  run(t, [planning(plan([change]))], /requires a destructive plan/, 1, approve(t));
});

test('rejects unknown changes in a destructive plan in both jobs', t => {
  const unknown = plan([...mixed.changeSet.changes, {...change, kind: 'unknown.delete'}]);
  run(t, [planning(unknown)], /unsupported changes/);
  run(t, [planning(unknown)], /unsupported changes/, 1, approve(t));
});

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
