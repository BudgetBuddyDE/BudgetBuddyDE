import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const version = '5.91.2';
const target = ['--project', '8674d031-2d42-49d5-b756-bcc2cfcc2b47', '--environment', 'production'];
const safeKinds = new Set(['resource.create', 'resource.update', 'variable.set', 'domain.create']);
const services = new Set([
  'Backend',
  'MCP',
  'Webapp',
  'Website',
  'Documentation',
  'Postgres',
  'Postgres (Test)',
  'Cache',
  'Drizzle Gateway',
]);
const actions = new Set([...safeKinds, 'variable.delete', 'resource.delete', 'resource.replace', 'domain.delete']);

// Print only known public identifiers. Railway summaries and arbitrary names can contain private data.
function describe(changes) {
  return [
    ...new Set(
      changes.map(({address, kind}) => {
        const service = address.startsWith('service.') ? address.slice(8).trim() : '';
        return `${services.has(service) ? service : 'resource'}: ${actions.has(kind) ? kind : 'unknown operation'}`;
      }),
    ),
  ].join(', ');
}
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.trim().length > 0;

function destructive(change) {
  if (
    change.severity === 'destructive' ||
    change.severity === 'replacement' ||
    /(?:^|\.)(?:delete|remove|replace|replacement|recreate)(?:\.|$)/.test(change.kind)
  ) {
    return true;
  }
  // The pinned CLI reports explicit TCP proxy deletions as safe networking updates.
  const proxies = change.after?.tcpProxies;
  return (
    change.kind === 'resource.update' &&
    change.field === 'networking' &&
    object(proxies) &&
    Object.values(proxies).includes(null)
  );
}

export function inspect(plan) {
  const set = plan?.changeSet;
  if (
    plan?.kind !== 'railway.config.plan' ||
    plan.version !== 1 ||
    plan.cliVersion !== version ||
    !text(plan.environmentId) ||
    !text(plan.configEtag) ||
    !text(plan.sourceTree) ||
    typeof plan.changeSetHash !== 'string' ||
    !/^sha256:[a-f0-9]{64}$/.test(plan.changeSetHash) ||
    typeof plan.destructive !== 'boolean' ||
    (plan.claim !== undefined && plan.claim !== false) ||
    set?.version !== 1 ||
    !Array.isArray(set.changes) ||
    !Array.isArray(set.diagnostics) ||
    set.diagnostics.some(item => item?.severity !== 'warning') ||
    set.changes.some(change => !object(change) || !text(change.address) || !text(change.kind) || !text(change.severity))
  ) {
    return {error: 'Invalid or unsupported Railway pinned plan.'};
  }

  const unknown = set.changes.filter(
    change => !actions.has(change.kind) || !['safe', 'destructive', 'replacement'].includes(change.severity),
  ).length;
  if (unknown) return {error: `Blocked Railway plan with ${unknown} unsupported changes.`};
  if (plan.destructive && !set.changes.length) return {error: 'Inconsistent destructive Railway plan.'};
  return {
    count: set.changes.length,
    description: describe(set.changes),
    destructive: plan.destructive || set.changes.some(destructive),
  };
}

// Concourse pairs this version with the repository from the same successful build.
function fingerprint(plan, revision, issued) {
  const {environmentId, configEtag, sourceTree, changeSetHash, changeSet, destructive} = plan;
  const data = [
    issued,
    revision,
    target,
    version,
    environmentId,
    configEtag,
    sourceTree,
    changeSetHash,
    changeSet.changes,
    destructive,
  ];
  return `${issued}:${createHash('sha256').update(JSON.stringify(data)).digest('hex')}`;
}

export function approved(plan, revision, approval, now) {
  const issued = Number(approval.split(':')[0]);
  return (
    Number.isSafeInteger(issued) &&
    issued <= now &&
    now - issued < 30 * 60_000 &&
    approval === fingerprint(plan, revision, issued)
  );
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

function railway(args, output) {
  const fd = output ? openSync(output, 'wx', 0o600) : undefined;
  try {
    return spawnSync('pnpm', ['dlx', `@railway/cli@${version}`, 'config', ...args], {
      stdio: ['ignore', fd ?? 'ignore', 'ignore'],
    }).status;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function run() {
  const {IAC_MODE: mode = 'safe', IAC_REVISION: revision} = process.env;
  if (!['safe', 'destructive'].includes(mode)) return 'Invalid Railway IaC mode.';
  const manual = mode === 'destructive';
  const review = '../plan-review/version';
  const approval = manual ? readFileSync('../railway-plan/version', 'utf8').trim() : '';
  if (manual && !/^\d{13}:[a-f0-9]{64}$/.test(approval)) return 'No destructive plan to approve.';
  const dir = mkdtempSync(join(tmpdir(), 'railway-iac-'));
  try {
    const planPath = join(dir, 'plan.json');
    const resultPath = join(dir, 'result.json');
    const afterPath = join(dir, 'after.json');
    const plan = path => railway(['plan', ...target, '--json', '--out', path]);

    console.log(`Planning Railway changes with CLI ${version}.`);
    if (plan(planPath) !== 0) return 'Railway planning failed. Check CLI setup, access, and the target environment.';
    const artifact = readJson(planPath);
    const before = inspect(artifact);
    if (before.error) return before.error;
    if (!manual && !before.destructive) writeFileSync(review, `skip-${revision}`);
    if (manual && !before.destructive) return 'Manual apply requires a destructive plan.';
    if (before.destructive) {
      if (!/^[a-f0-9]{40}$/.test(revision)) return 'Missing or invalid Git revision.';
      const now = Date.now();
      if (!manual) {
        console.log(`Blocked destructive Railway apply (${before.count} changes). ${before.description}`);
        console.log(`Review ${revision} before triggering apply-iac-destructive.`);
        const value = fingerprint(artifact, revision, now);
        writeFileSync(review, value);
        console.log(`Pin railway-plan to this version before triggering (30 minutes): ${value}`);
        return;
      }
      if (!approved(artifact, revision, approval, now)) {
        return 'Missing, expired or mismatched Railway approval. Review a new plan.';
      }
    }
    if (before.count === 0) {
      console.log('No Railway changes. Skipping apply.');
      return;
    }

    console.log(`Applying pinned Railway plan (${before.count} changes).`);
    const confirmation = manual ? ['--confirm-destructive'] : [];
    if (railway(['apply', ...target, '--plan', planPath, '--yes', ...confirmation, '--json'], resultPath) !== 0) {
      return 'Railway apply command failed. Inspect the live environment before retrying.';
    }
    const result = readJson(resultPath);
    if (
      !['applied', 'staged'].includes(result?.status) ||
      !Array.isArray(result.changes) ||
      result.changes.some(change => !['applied', 'noop'].includes(change?.status))
    ) {
      return 'Railway did not report a successful apply. Inspect the live environment before retrying.';
    }

    if (plan(afterPath) !== 0) return 'Railway verification plan failed. Inspect the live environment before retrying.';
    const after = inspect(readJson(afterPath));
    if (after.error) return `Railway verification failed. ${after.error}`;
    if (after.count > 0) return `Railway drift remains after apply (${after.count} changes). ${after.description}`;
    console.log('Railway verification plan is empty.');
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
}

if (import.meta.main) {
  // Plan and apply payloads can contain secrets even when CLI display redaction is enabled.
  process.umask(0o077);
  try {
    const error = run();
    if (error) {
      console.error(error);
      process.exitCode = 1;
    }
  } catch {
    console.error('Railway IaC could not complete its local checks. Inspect the live environment before retrying.');
    process.exitCode = 1;
  }
}
