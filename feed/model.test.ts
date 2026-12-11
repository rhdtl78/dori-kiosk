import { expect, test } from 'bun:test';
import { askCard, buildFeed, laneState, type AskInput } from './model.ts';
import { plainText, redact } from './redact.ts';

const ask = (over: Partial<AskInput> = {}): AskInput => ({
  id: 'demo-pr3', kind: 'approve', question: 'q', body: '', options: [], askedAt: '2026-12-11T00:00:00Z', ...over,
});

const host = { load1: 1, memUsedPct: 40, uptimeDays: 3 };

test('redact masks emails, urls and token-like strings and caps length', () => {
  expect(redact('mail a.b@corp.co.kr now')).toBe('mail [email] now');
  expect(redact('see https://x.io/p?q=1')).toBe('see [url]');
  expect(redact('key abcdefghijklmnopqrstuvwxyz012345')).toBe('key [token]');
  expect(redact('key Ab3dEf7hIj9lMn2pQr5tUv8x')).toBe('key [token]');
  expect(redact('가'.repeat(200)).length).toBe(80);
});

test('redact keeps long hyphenated lane keys and titles', () => {
  for (const name of [
    'kiosk-display-admin-ui2',
    'status-monitor-standalone2',
    'shop-checkout-domain',
    'billing-admin-fe-prodfix',
    'terminal-meter-codex-logo',
  ]) {
    expect(redact(name)).toBe(name);
  }
});

test('laneState precedence: closed > paused > blocker > question > pane status', () => {
  expect(laneState({ key: 'a', title: 't', status: 'closed', paneStatus: 'working' })).toBe('done');
  expect(laneState({ key: 'a', title: 't', status: 'paused', paneStatus: 'working' })).toBe('paused');
  expect(laneState({ key: 'a', title: 't', status: 'open', paneStatus: 'working', lastReport: { kind: 'blocker', at: 'x' } })).toBe('blocked');
  expect(laneState({ key: 'a', title: 't', status: 'open', paneStatus: 'working', lastReport: { kind: 'question', at: 'x' } })).toBe('waiting');
  expect(laneState({ key: 'a', title: 't', status: 'open', paneStatus: 'working' })).toBe('working');
  expect(laneState({ key: 'a', title: 't', status: 'open' })).toBe('idle');
});

test('a settled question no longer keeps the lane waiting', () => {
  const question = { kind: 'question', at: '2026-12-11T01:00:00Z' };
  expect(laneState({ key: 'a', title: 't', status: 'open', paneStatus: 'working', lastReport: question, questionSettled: true })).toBe('working');
  expect(laneState({ key: 'a', title: 't', status: 'open', lastReport: question, questionSettled: false })).toBe('waiting');
});

test('plainText turns Slack mrkdwn into readable text', () => {
  expect(plainText('*Dori 2차*: <https://github.com/x/pull/3|PR #3> 봐줘 <@U012AB3CD>')).toBe('Dori 2차: PR #3 봐줘 @user');
  expect(plainText('&gt; 인용 &amp; _기울임_ ~취소~ `code`')).toBe('인용 & 기울임 취소 code');
  expect(plainText('<#C012AB3CD|general> <!here> <https://x.io/a>')).toBe('#general @here https://x.io/a');
  expect(plainText('a\n\n\n\nb   c')).toBe('a\n\nb c');
});

test('askCard redacts every text field after plain-text conversion', () => {
  const card = askCard(ask({
    question: '<https://ci.io/run/1|https://ci.io/run/1> 통과, 병합할까?',
    body: '리뷰어 bob@corp.io, 토큰 Ab3dEf7hIj9lMn2pQr5tUv8x, ' + '가'.repeat(500),
    options: ['승인 <https://x.io|링크>', 'x@y.io 에게 넘기기'],
  }));
  expect(card.question).toBe('[url] 통과, 병합할까?');
  expect(card.body.startsWith('리뷰어 [email], 토큰 [token], ')).toBe(true);
  expect(card.body.length).toBe(400);
  expect(card.options).toEqual(['승인 링크', '[email] 에게 넘기기']);
});

test('buildFeed redacts lane keys too', () => {
  const feed = buildFeed(new Date(0), host, [{ key: 'x@corp.io', title: 't', status: 'open' }], []);
  expect(feed.lanes[0]?.key).toBe('[email]');
});

test('buildFeed counts lanes and redacts titles', () => {
  const feed = buildFeed(new Date('2026-12-11T00:00:00Z'), host, [
    { key: 'a', title: 'ping bob@x.com', status: 'open', paneStatus: 'working' },
    { key: 'b', title: 'ok', status: 'closed' },
    { key: 'c', title: 'ask', status: 'open', lastReport: { kind: 'question', at: 'x' } },
  ], [ask({ id: 'later', askedAt: '2026-12-11T02:00:00Z', body: 'cc bob@x.com' }), ask({ id: 'earlier', askedAt: '2026-12-11T01:00:00Z' })]);
  expect(feed.counts).toEqual({ working: 1, waiting: 1, idle: 0, blocked: 0, paused: 0, done: 1 });
  expect(feed.lanes.map((l) => l.key)).toEqual(['a', 'c']);
  expect(feed.lanes[0]?.title).toBe('ping [email]');
  expect(feed.asks.pending).toBe(2);
  expect(feed.asks.items.map((a) => a.id)).toEqual(['earlier', 'later']);
  expect(JSON.stringify(feed)).not.toContain('@');
});

test('ask ids pass unchanged, and a card whose id is not an ask id is dropped', () => {
  expect(askCard(ask({ id: 'deploy-mr37-2a222cd' }))?.id).toBe('deploy-mr37-2a222cd');
  expect(askCard(ask({ id: 'docs-pr258-f3f8b0c' }))?.id).toBe('docs-pr258-f3f8b0c');
  expect(askCard(ask({ id: 'x@corp.io' }))).toBeUndefined();
  expect(askCard(ask({ id: '../secrets' }))).toBeUndefined();
  const feed = buildFeed(new Date(0), host, [], [ask({ id: 'web-q7-25bcb8c' }), ask({ id: 'Bad Id' })]);
  expect(feed.asks.items.map((a) => a.id)).toEqual(['web-q7-25bcb8c']);
});

test('unreadable asks give an unknown count and no cards', () => {
  const feed = buildFeed(new Date(0), host, [], null);
  expect(feed.asks).toEqual({ pending: null, items: [] });
});
