import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Answer, type AnswerDeps, defaultAnswerDeps, handleAnswer, type Recorded } from './answer.ts';
import { type Device, loadConfig } from './config.ts';
import { startFeed } from './server.ts';

const DEVICE_IP = '100.101.102.103';
const SECOND_IP = '100.101.102.106';

function fakeDeps(opts: { devices?: Device[]; canAnswer?: boolean; canCancel?: boolean; node?: string; addresses?: string[]; recorded?: Recorded; stored?: { answer?: unknown; cancelled?: boolean; via?: string } } = {}) {
  const records: { id: string; via: string; answer: Answer }[] = [];
  const logs: Record<string, unknown>[] = [];
  const whoisCalls: string[] = [];
  const deps: AnswerDeps = {
    devices: opts.devices ?? [{ name: 'kiosk', ip: DEVICE_IP }],
    canAnswer: async () => opts.canAnswer ?? true,
    canCancel: async () => opts.canCancel ?? true,
    whois: async (ip) => {
      whoisCalls.push(ip);
      return { node: opts.node ?? 'kiosk', addresses: opts.addresses ?? [`${ip}/32`, 'fd7a:115c:a1e0::1/128'] };
    },
    record: async (id, via, answer) => {
      records.push({ id, via, answer });
      return opts.recorded ?? { ok: true };
    },
    outcome: () => opts.stored,
    log: (entry) => logs.push(entry),
    now: () => new Date('2026-12-11T13:00:00Z'),
  };
  return { deps, records, logs, whoisCalls };
}

const answerWith = (ip: string, id: string, body: unknown, deps: AnswerDeps) => handleAnswer(ip, id, async () => body, deps);

const status = async (r: Response) => [r.status, ((await r.json()) as { result: string }).result];

test('only a configured device may answer: other tailnet hosts, loopback and a wrong whois name get 403 and record nothing', async () => {
  for (const [ip, node] of [['127.0.0.1', 'kiosk'], ['100.101.102.104', 'kiosk'], [DEVICE_IP, 'build-server'], ['', 'kiosk']] as const) {
    const f = fakeDeps({ node });
    expect(await status(await answerWith(ip, 'demo-pr7', { decision: 'approve' }, f.deps))).toEqual([403, 'not-the-device']);
    expect(f.records).toEqual([]);
    expect(f.logs).toEqual([expect.objectContaining({ id: 'demo-pr7', remoteIp: ip, node: null, status: 403 })]);
  }
  const elsewhere = fakeDeps({ addresses: ['100.101.102.105/32'] });
  expect(await status(await answerWith(DEVICE_IP, 'demo-pr7', { decision: 'approve' }, elsewhere.deps))).toEqual([403, 'not-the-device']);
  expect(elsewhere.records).toEqual([]);
  const failing = fakeDeps();
  failing.deps.whois = async () => {
    throw new Error('tailscale down');
  };
  expect(await status(await answerWith(DEVICE_IP, 'demo-pr7', { decision: 'approve' }, failing.deps))).toEqual([403, 'not-the-device']);
});

test('the device records approve, choice and multi answers through dori and logs each one without the reason text', async () => {
  const f = fakeDeps();
  expect(await status(await answerWith(DEVICE_IP, 'demo-pr7', { decision: 'deny', reason: ' not on Friday ' }, f.deps))).toEqual([200, 'answered']);
  expect(await status(await answerWith(DEVICE_IP, 'demo-choice', { choice: 'A' }, f.deps))).toEqual([200, 'answered']);
  expect(await status(await answerWith(DEVICE_IP, 'demo-multi', { choices: ['H1', 'H5'] }, f.deps))).toEqual([200, 'answered']);
  expect(f.records).toEqual([
    { id: 'demo-pr7', via: 'kiosk', answer: { decision: 'deny', reason: 'not on Friday' } },
    { id: 'demo-choice', via: 'kiosk', answer: { choice: 'A' } },
    { id: 'demo-multi', via: 'kiosk', answer: { choices: ['H1', 'H5'] } },
  ]);
  expect(f.logs[0]).toEqual({ at: '2026-12-11T13:00:00.000Z', id: 'demo-pr7', remoteIp: DEVICE_IP, node: 'kiosk', decision: 'deny', reasonChars: 13, status: 200, result: 'answered' });
  expect(JSON.stringify(f.logs)).not.toContain('Friday');
});

test('with several devices each answers under its own name, and a name swap between their addresses is refused', async () => {
  const devices = [{ name: 'kiosk', ip: DEVICE_IP }, { name: 'hall', ip: SECOND_IP }];
  const hall = fakeDeps({ devices, node: 'hall' });
  expect(await status(await answerWith(SECOND_IP, 'demo-pr7', { decision: 'approve' }, hall.deps))).toEqual([200, 'answered']);
  expect(hall.records).toEqual([{ id: 'demo-pr7', via: 'hall', answer: { decision: 'approve', reason: '' } }]);
  const swapped = fakeDeps({ devices, node: 'kiosk' });
  expect(await status(await answerWith(SECOND_IP, 'demo-pr7', { decision: 'approve' }, swapped.deps))).toEqual([403, 'not-the-device']);
  expect(swapped.records).toEqual([]);
});

test('with no device configured nobody may answer, whatever whois says', async () => {
  const none = fakeDeps({ devices: [] });
  expect(await status(await answerWith(DEVICE_IP, 'demo-pr7', { decision: 'approve' }, none.deps))).toEqual([403, 'not-the-device']);
  expect(none.whoisCalls).toEqual([]);
  expect(none.records).toEqual([]);
});

test('malformed answers and ids are refused before dori is called', async () => {
  for (const body of [undefined, {}, { decision: 'maybe' }, { choice: '' }, { choices: [] }, { choice: 'A', choices: ['A'] }, { choice: 'A', reason: 'x' }, { decision: 'approve', reason: 'x'.repeat(501) }]) {
    const f = fakeDeps();
    expect((await answerWith(DEVICE_IP, 'demo-pr7', body, f.deps)).status).toBe(400);
    expect(f.records).toEqual([]);
  }
  const f = fakeDeps();
  expect(await status(await answerWith(DEVICE_IP, '..%2Fsecrets', { decision: 'approve' }, f.deps))).toEqual([404, 'no-such-ask']);
  expect(f.records).toEqual([]);
});

test('an already answered ask: the same answer from the device again is 200, anything else is 409', async () => {
  const settled: Recorded = { ok: false, settled: true, unknown: false, message: 'dori ask: demo-pr7 is already settled' };
  const tap = fakeDeps({ recorded: settled, stored: { answer: { decision: 'approve', reason: '' }, via: 'kiosk' } });
  expect(await status(await answerWith(DEVICE_IP, 'demo-pr7', { decision: 'approve' }, tap.deps))).toEqual([200, 'already-answered']);
  const other = fakeDeps({ recorded: settled, stored: { answer: { decision: 'approve', reason: '' }, via: 'kiosk' } });
  expect(await status(await answerWith(DEVICE_IP, 'demo-pr7', { decision: 'deny' }, other.deps))).toEqual([409, 'already-settled']);
  const slack = fakeDeps({ recorded: settled, stored: { answer: { decision: 'approve', reason: '' } } });
  expect(await status(await answerWith(DEVICE_IP, 'demo-pr7', { decision: 'approve' }, slack.deps))).toEqual([409, 'already-settled']);
  const multi = fakeDeps({ recorded: settled, stored: { answer: { choices: ['H1', 'H5'] }, via: 'kiosk' } });
  expect(await status(await answerWith(DEVICE_IP, 'demo-multi', { choices: ['H5', 'H1'] }, multi.deps))).toEqual([200, 'already-answered']);
  const unknown = fakeDeps({ recorded: { ok: false, settled: false, unknown: true, message: 'dori ask: no stored question gone' } });
  expect(await status(await answerWith(DEVICE_IP, 'gone', { decision: 'approve' }, unknown.deps))).toEqual([404, 'no-such-ask']);
});

test('a non-device POST is refused without reading its body, and nothing is answered while dori cannot answer', async () => {
  let reads = 0;
  const readBody = async () => {
    reads++;
    return { decision: 'approve' };
  };
  const stranger = fakeDeps();
  expect(await status(await handleAnswer('100.101.102.104', 'demo-pr7', readBody, stranger.deps))).toEqual([403, 'not-the-device']);
  const old = fakeDeps({ canAnswer: false });
  expect(await status(await handleAnswer(DEVICE_IP, 'demo-pr7', readBody, old.deps))).toEqual([503, 'dori-cannot-answer']);
  expect(reads).toBe(0);
  expect(old.records).toEqual([]);
  expect(await status(await handleAnswer(DEVICE_IP, 'demo-pr7', readBody, fakeDeps().deps))).toEqual([200, 'answered']);
  expect(reads).toBe(1);
});

test('the device may decline an ask: recorded as a cancel through dori, a repeat is 200, a settled ask 409', async () => {
  const f = fakeDeps();
  expect(await status(await answerWith(DEVICE_IP, 'demo-pr7', { cancel: true }, f.deps))).toEqual([200, 'cancelled']);
  expect(f.records).toEqual([{ id: 'demo-pr7', via: 'kiosk', answer: { cancel: true } }]);
  expect(f.logs[0]).toMatchObject({ id: 'demo-pr7', node: 'kiosk', cancel: true, status: 200, result: 'cancelled' });
  const settled: Recorded = { ok: false, settled: true, unknown: false, message: 'dori ask: demo-pr7 is already settled' };
  const again = fakeDeps({ recorded: settled, stored: { cancelled: true, via: 'kiosk' } });
  expect(await status(await answerWith(DEVICE_IP, 'demo-pr7', { cancel: true }, again.deps))).toEqual([200, 'already-cancelled']);
  for (const stored of [{ cancelled: true }, { answer: { decision: 'approve', reason: '' }, via: 'kiosk' }]) {
    const other = fakeDeps({ recorded: settled, stored });
    expect(await status(await answerWith(DEVICE_IP, 'demo-pr7', { cancel: true }, other.deps))).toEqual([409, 'already-settled']);
  }
  const answered = fakeDeps({ recorded: settled, stored: { cancelled: true, via: 'kiosk' } });
  expect(await status(await answerWith(DEVICE_IP, 'demo-pr7', { decision: 'approve' }, answered.deps))).toEqual([409, 'already-settled']);
  for (const body of [{ cancel: false }, { cancel: 'yes' }, { cancel: true, reason: 'x' }, { cancel: true, choice: 'A' }]) {
    const bad = fakeDeps();
    expect((await answerWith(DEVICE_IP, 'demo-pr7', body, bad.deps)).status).toBe(400);
    expect(bad.records).toEqual([]);
  }
  const old = fakeDeps({ canCancel: false });
  expect(await status(await answerWith(DEVICE_IP, 'demo-pr7', { cancel: true }, old.deps))).toEqual([503, 'dori-cannot-cancel']);
  expect(old.records).toEqual([]);
  const stranger = fakeDeps();
  expect(await status(await answerWith('100.101.102.104', 'demo-pr7', { cancel: true }, stranger.deps))).toEqual([403, 'not-the-device']);
  expect(stranger.records).toEqual([]);
});

test('dori is run in the feed\'s state directory with the device name as --via, and its refusals are mapped', async () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'kiosk-dori-'));
  const calls = join(stateDir, 'calls.jsonl');
  const fake = join(stateDir, 'dori.ts');
  await Bun.write(fake, `import { appendFileSync } from 'node:fs';
const args = process.argv.slice(2);
if (args.length === 0) { console.log('usage:\\n  ask answer <id> --via NAME (--decision approve|deny [--reason TEXT] | --choice LABEL ... | --text TEXT | --cancel)'); process.exit(0); }
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ args, stateDir: process.env.DORI_STATE_DIR }) + '\\n');
if (args[2] === 'done') { console.error('dori ask: done is already settled'); process.exit(1); }
if (args[2] === 'gone') { console.error('dori ask: no stored question gone'); process.exit(1); }
`);
  try {
    const deps = defaultAnswerDeps(loadConfig({ FEED_STATE_DIR: stateDir, FEED_DORI_CLI: fake, FEED_DEVICES: `kiosk=${DEVICE_IP}`, FEED_ACTION_LOG: join(stateDir, 'log.jsonl') }));
    expect([await deps.canAnswer(), await deps.canCancel()]).toEqual([true, true]);
    expect(await deps.record('demo-pr7', 'kiosk', { decision: 'deny', reason: 'later' })).toEqual({ ok: true });
    expect(await deps.record('demo-x', 'kiosk', { cancel: true })).toEqual({ ok: true });
    expect(await deps.record('done', 'kiosk', { choice: 'A' })).toMatchObject({ ok: false, settled: true, unknown: false });
    expect(await deps.record('gone', 'kiosk', { choices: ['A', 'B'] })).toMatchObject({ ok: false, settled: false, unknown: true });
    const seen = (await Bun.file(calls).text()).trim().split('\n').map((l) => JSON.parse(l) as { args: string[]; stateDir: string });
    expect(seen.map((c) => c.stateDir)).toEqual([stateDir, stateDir, stateDir, stateDir]);
    expect(seen.map((c) => c.args)).toEqual([
      ['ask', 'answer', 'demo-pr7', '--via', 'kiosk', '--decision', 'deny', '--reason', 'later'],
      ['ask', 'answer', 'demo-x', '--via', 'kiosk', '--cancel'],
      ['ask', 'answer', 'done', '--via', 'kiosk', '--choice', 'A'],
      ['ask', 'answer', 'gone', '--via', 'kiosk', '--choice', 'A', '--choice', 'B'],
    ]);
    const none = defaultAnswerDeps(loadConfig({ FEED_STATE_DIR: stateDir, FEED_DORI_CLI: fake }));
    expect([await none.canAnswer(), await none.canCancel()]).toEqual([false, false]);
  } finally {
    rmSync(stateDir, { recursive: true, force: true });
  }
});

let dir: string;
let server: ReturnType<typeof startFeed>;
let served: ReturnType<typeof fakeDeps>;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'kiosk-ans-'));
  mkdirSync(join(dir, 'lanes'));
  served = fakeDeps();
  server = startFeed('127.0.0.1', 0, { stateDir: dir, listPanes: async () => new Map() }, served.deps);
});
afterAll(() => {
  void server.stop(true);
  rmSync(dir, { recursive: true, force: true });
});

test('through the real server a loopback POST is refused as not the device, and other POSTs stay 404', async () => {
  const base = `http://127.0.0.1:${server.port}`;
  const r = await fetch(`${base}/asks/demo-pr7/answer`, { method: 'POST', body: JSON.stringify({ decision: 'approve' }) });
  expect(await status(r)).toEqual([403, 'not-the-device']);
  expect(served.logs[0]).toMatchObject({ remoteIp: '127.0.0.1', status: 403 });
  expect(served.whoisCalls).toEqual([]);
  expect(served.records).toEqual([]);
  expect((await fetch(`${base}/asks/demo-pr7`, { method: 'POST' })).status).toBe(404);
  expect((await fetch(`${base}/asks/demo-pr7/answer`)).status).toBe(404);
  const big = await fetch(`${base}/asks/demo-pr7/answer`, { method: 'POST', body: JSON.stringify({ decision: 'approve', reason: 'x'.repeat(5000) }) });
  expect(big.status).toBe(413);
  expect(served.logs).toHaveLength(1);
});

test('the status feed says whether the device may answer and decline', async () => {
  const base = `http://127.0.0.1:${server.port}`;
  const flags = async () => {
    const feed = (await (await fetch(`${base}/status.json`)).json()) as { canAnswer: boolean; canCancel: boolean };
    return [feed.canAnswer, feed.canCancel];
  };
  expect(await flags()).toEqual([true, true]);
  served.deps.canCancel = async () => false;
  expect(await flags()).toEqual([true, false]);
  served.deps.canCancel = async () => true;
  served.deps.canAnswer = async () => false;
  expect(await flags()).toEqual([false, false]);
});
