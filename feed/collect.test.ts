import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collect } from './collect.ts';

let dir: string;
const panes = async () => new Map([['alpha', 'working']]);

function lane(key: string, status = 'open', thread?: string) {
  writeFileSync(join(dir, 'lanes', `${key}.json`), JSON.stringify({ key, title: `title ${key}`, status, thread }));
}

function report(key: string, kind: string, at: string) {
  mkdirSync(join(dir, 'lanes', key), { recursive: true });
  writeFileSync(join(dir, 'lanes', key, 'reports.jsonl'), JSON.stringify({ kind, at }) + '\n');
}

function storedAsk(id: string, threadTs: string, outcomeAt?: string) {
  mkdirSync(join(dir, 'asks'), { recursive: true });
  writeFileSync(join(dir, 'asks', `${id}.json`), JSON.stringify({ id, kind: 'approve', question: `q ${id}`, options: [], threadTs, askedAt: '2026-12-11T01:30:00Z' }));
  if (outcomeAt) writeFileSync(join(dir, 'asks', `${id}.outcome.json`), JSON.stringify({ answer: { decision: 'approve', reason: '' }, user: 'U1', at: outcomeAt }));
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'kiosk-'));
  mkdirSync(join(dir, 'lanes'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test('a malformed reports.jsonl line only drops that lane\'s last report', async () => {
  lane('alpha');
  lane('beta');
  mkdirSync(join(dir, 'lanes', 'alpha'));
  writeFileSync(join(dir, 'lanes', 'alpha', 'reports.jsonl'), '{"kind":"milestone","at":"2026-12-11T00:00:00Z"}\n{not json');
  mkdirSync(join(dir, 'lanes', 'beta'));
  writeFileSync(join(dir, 'lanes', 'beta', 'reports.jsonl'), '{"kind":"question","at":"2026-12-11T01:00:00Z"}\n');
  const feed = await collect({ stateDir: dir, listPanes: panes });
  const byKey = Object.fromEntries(feed.lanes.map((l) => [l.key, l]));
  expect(byKey.alpha).toMatchObject({ state: 'working', lastReportKind: null });
  expect(byKey.beta).toMatchObject({ state: 'waiting', lastReportKind: 'question' });
});

test('a missing asks dir yields unknown pending asks, not a failure', async () => {
  lane('alpha');
  const feed = await collect({ stateDir: dir, listPanes: panes });
  expect(feed.asks.pending).toBeNull();
});

test('a failing hc ls leaves lanes listed as idle', async () => {
  lane('alpha');
  const feed = await collect({ stateDir: dir, listPanes: async () => { throw new Error('hc down'); } });
  expect(feed.lanes[0]).toMatchObject({ key: 'alpha', state: 'idle' });
});

test('answered and cancelled asks are not pending', async () => {
  lane('alpha');
  mkdirSync(join(dir, 'asks'));
  for (const f of ['open.json', 'answered.json', 'answered.outcome.json', 'cancelled.json', 'cancelled.outcome.json']) {
    writeFileSync(join(dir, 'asks', f), '{}');
  }
  const feed = await collect({ stateDir: dir, listPanes: panes });
  expect(feed.asks.pending).toBe(1);
  expect(feed.asks.items).toEqual([{ id: 'open', kind: '', question: '', body: '', blocks: [], summary: '', options: [], askedAt: null }]);
});

test('settled asks come from their outcome files, newest first, and stay out of pending', async () => {
  lane('alpha');
  storedAsk('still-open', '100.1');
  storedAsk('approved', '100.1', '2026-12-11T10:00:00Z');
  storedAsk('lead-old', '100.1', '2026-12-09T10:00:00Z');
  storedAsk('no-time', '100.1');
  writeFileSync(join(dir, 'asks', 'no-time.outcome.json'), '{"cancelled":true}');
  storedAsk('declined', '100.1');
  writeFileSync(join(dir, 'asks', 'declined.outcome.json'), JSON.stringify({ cancelled: true, by: 'owner', user: 'kiosk', via: 'kiosk', at: '2026-12-11T11:00:00Z' }));
  const feed = await collect({ stateDir: dir, listPanes: panes }, new Date('2026-12-11T12:00:00Z'));
  expect(feed.asks.pending).toBe(1);
  expect(feed.asks.items.map((a) => a.id)).toEqual(['still-open']);
  expect(feed.asks.settled.map((a) => [a.id, a.result, a.decision, a.via])).toEqual([
    ['declined', 'declined', null, 'kiosk'],
    ['approved', 'answered', 'approve', null],
  ]);
  expect(feed.asks.settled[1]).toMatchObject({ question: 'q approved', settledAt: '2026-12-11T10:00:00Z', askedAt: '2026-12-11T01:30:00Z' });
});

test('an ask settled in the lane thread after its question clears waiting; an open one keeps it', async () => {
  lane('alpha', 'open', 'slack:C1/100.1');
  lane('beta', 'open', 'slack:C1/200.2');
  lane('gamma', 'open', 'slack:C1/300.3');
  for (const key of ['alpha', 'beta', 'gamma']) report(key, 'question', '2026-12-11T01:00:00Z');
  storedAsk('a-answered', '100.1', '2026-12-11T02:00:00Z');
  storedAsk('b-answered', '200.2', '2026-12-11T02:00:00Z');
  storedAsk('b-open', '200.2');
  storedAsk('g-old', '300.3', '2026-12-11T00:30:00Z');
  const feed = await collect({ stateDir: dir, listPanes: panes });
  const byKey = Object.fromEntries(feed.lanes.map((l) => [l.key, l.state]));
  expect(byKey).toEqual({ alpha: 'working', beta: 'waiting', gamma: 'waiting' });
  expect(feed.asks.items.map((a) => a.id)).toEqual(['b-open']);
});
