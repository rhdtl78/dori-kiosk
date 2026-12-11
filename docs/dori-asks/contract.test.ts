import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultAnswerDeps, handleAnswer } from '../../feed/answer.ts';
import { collect } from '../../feed/collect.ts';
import { loadConfig } from '../../feed/config.ts';

// Acceptance test for your dori against the kiosk feed, run as
//   KIOSK_DORI_CLI=/path/to/your/dori/cli.ts bun test docs/dori-asks/contract.test.ts
// The feed, unchanged, drives your CLI on a temporary state directory holding asks written as README.md specifies.
const cli = process.env.KIOSK_DORI_CLI;
let dir: string;

beforeAll(() => {
  if (!cli) throw new Error('set KIOSK_DORI_CLI to your dori CLI (e.g. ~/.dori/src/skills/dori-mode/scripts/src/cli.ts)');
  dir = mkdtempSync(join(tmpdir(), 'kiosk-contract-'));
  mkdirSync(join(dir, 'asks'));
  for (const [id, askedAt] of [['c-1', '2026-01-01T00:00:00.000Z'], ['c-2', '2026-01-01T00:01:00.000Z'], ['c-3', '2026-01-01T00:02:00.000Z']]) {
    const ask = { id, kind: 'approve', question: `Merge ${id}?`, options: [], allowOther: false, askedAt, posted: { channel: 'C1', ts: '100.1' } };
    writeFileSync(join(dir, 'asks', `${id}.json`), JSON.stringify(ask));
  }
});
afterAll(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function deps() {
  const config = loadConfig({
    FEED_STATE_DIR: dir,
    FEED_DEVICES: 'kiosk=100.101.102.103',
    FEED_DORI_CLI: cli,
    FEED_ACTION_LOG: join(dir, 'answers.jsonl'),
  });
  return { ...defaultAnswerDeps(config), whois: async (ip: string) => ({ node: 'kiosk', addresses: [`${ip}/32`] }) };
}

const post = async (id: string, body: unknown) => {
  const response = await handleAnswer('100.101.102.103', id, async () => body, deps());
  return [response.status, ((await response.json()) as { result: string }).result];
};

const openIds = async () => (await collect({ stateDir: dir, listPanes: async () => new Map() })).asks.items.map((a) => a.id);

test('the feed detects answer support, and an answer through your CLI settles the ask and clears its card', async () => {
  expect(await deps().canAnswer()).toBe(true);
  expect(await openIds()).toEqual(['c-1', 'c-2', 'c-3']);
  expect(await post('c-1', { decision: 'approve' })).toEqual([200, 'answered']);
  expect(JSON.parse(readFileSync(join(dir, 'asks', 'c-1.outcome.json'), 'utf8'))).toMatchObject({ via: 'kiosk', answer: { decision: 'approve', reason: '' } });
  expect(await openIds()).toEqual(['c-2', 'c-3']);
});

test('a repeated tap is already-answered, a different answer conflicts, and an unknown ask is 404', async () => {
  expect(await post('c-2', { decision: 'deny', reason: 'later' })).toEqual([200, 'answered']);
  expect(await post('c-2', { decision: 'deny', reason: 'later' })).toEqual([200, 'already-answered']);
  expect(await post('c-2', { decision: 'approve' })).toEqual([409, 'already-settled']);
  expect(await post('nope', { decision: 'approve' })).toEqual([404, 'no-such-ask']);
});

test('the optional decline: with --cancel in your usage it settles as the owner\'s cancel, without it the feed refuses with 503', async () => {
  if (await deps().canCancel()) {
    expect(await post('c-3', { cancel: true })).toEqual([200, 'cancelled']);
    expect(JSON.parse(readFileSync(join(dir, 'asks', 'c-3.outcome.json'), 'utf8'))).toMatchObject({ cancelled: true, by: 'owner', via: 'kiosk' });
    expect(await post('c-3', { cancel: true })).toEqual([200, 'already-cancelled']);
    expect(await openIds()).toEqual([]);
  } else {
    expect(await post('c-3', { cancel: true })).toEqual([503, 'dori-cannot-cancel']);
    expect(await openIds()).toEqual(['c-3']);
  }
});
