import { expect, test } from 'bun:test';
import { askCard, buildFeed, laneState, settledCard, type AskInput, type SettledInput } from './model.ts';
import { bodyBlocks, plainText, redact } from './redact.ts';

const ask = (over: Partial<AskInput> = {}): AskInput => ({
  id: 'demo-pr3', kind: 'approve', question: 'q', body: '', options: [], askedAt: '2026-12-11T00:00:00Z', ...over,
});

const host = { load1: 1, memUsedPct: 40, uptimeDays: 3 };

const settled = (id: string, at: string, outcome: Partial<SettledInput['outcome']> = { answer: { decision: 'approve', reason: '' } }): SettledInput => ({
  id, kind: 'approve', question: `q ${id}`, askedAt: '2026-12-10T00:00:00Z', outcome: { ...outcome, at },
});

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

test('bodyBlocks keeps headings, bullets, bold and code from Slack mrkdwn', () => {
  const blocks = bodyBlocks([
    '*병합 승인 요청* (되돌리기 어려움)',
    '• 올릴 것: 커밋 `a1b2c3d` 하나, *파일 41개*',
    '',
    '- <https://x.io/pr/3|PR #3> &amp; 테스트 통과',
    '그냥 문장',
    '*새 저장소 `demo/kiosk` 만들기*',
  ].join('\n'), 1500);
  expect(blocks).toEqual([
    { kind: 'heading', spans: [{ text: '병합 승인 요청', style: 'bold' }, { text: ' (되돌리기 어려움)' }] },
    { kind: 'bullet', spans: [{ text: '올릴 것: 커밋 ' }, { text: 'a1b2c3d', style: 'code' }, { text: ' 하나, ' }, { text: '파일 41개', style: 'bold' }] },
    { kind: 'bullet', spans: [{ text: 'PR #3 & 테스트 통과' }] },
    { kind: 'text', spans: [{ text: '그냥 문장' }] },
    { kind: 'heading', spans: [{ text: '새 저장소 demo/kiosk 만들기', style: 'bold' }] },
  ]);
});

test('bodyBlocks masks secrets in every span, even when markup splits them', () => {
  const blocks = bodyBlocks([
    '*리뷰어 bob@corp.io*',
    '• 토큰 `Ab3dEf7hIj9lMn2pQr5tUv8x` 주소 <https://ci.io/run/1>',
    '쪼개진 `abcdefghijkl`mnopqrstuvwxyz0123 메일 *bob*@corp.io',
    '```',
    'export KEY=Zz9Yy8Xx7Ww6Vv5Uu4Tt3Ss2', // gitleaks:allow (made-up token the test proves is masked)
    '```',
  ].join('\n'), 1500);
  const text = JSON.stringify(blocks);
  for (const leak of ['corp.io', 'Ab3dEf7h', 'ci.io', 'mnopqrstuvwxyz0123', 'Zz9Yy8']) expect(text).not.toContain(leak);
  expect(text).toContain('[email]');
  expect(text).toContain('[token]');
  expect(text).toContain('[url]');
  expect(blocks.at(-1)).toEqual({ kind: 'text', spans: [{ text: 'export KEY=[token]', style: 'code' }] });
});

test('a 40-hex commit id in a code span shows its short form; plain-text and 64-hex ones stay masked', () => {
  const sha1 = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
  const sha256 = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678a1b2c3d4e5f60718293a4b5c';
  const [code, plain, long, upper, glued] = bodyBlocks([
    `• 커밋 \`${sha1}\``,
    `• 커밋 ${sha1}`,
    `• 해시 \`${sha256}\``,
    `• 대문자 \`${sha1.toUpperCase()}\``,
    `• 붙음 \`${sha1}\`x9`,
  ].join('\n'), 1500);
  expect(code?.spans).toEqual([{ text: '커밋 ' }, { text: 'a1b2c3d…', style: 'code' }]);
  expect(plain?.spans).toEqual([{ text: '커밋 [token]' }]);
  expect(long?.spans.at(-1)).toEqual({ text: '[token]', style: 'code' });
  expect(upper?.spans.at(-1)).toEqual({ text: '[token]', style: 'code' });
  expect(JSON.stringify(glued)).not.toContain('a1b2c3d');
  for (const line of [`• \`ref:\`${sha1}`, `• ref:\`${sha1}\``]) {
    const [joined] = bodyBlocks(line, 1500);
    expect(joined?.spans).toEqual([{ text: 'ref:[token]' }]);
  }
  expect(askCard(ask({ body: `\`${sha1}\`` }))?.body).toBe('[token]');
});

test('bodyBlocks shares one character budget and marks the cut', () => {
  const blocks = bodyBlocks(Array.from({ length: 30 }, (_, i) => `• 항목 ${i} ${'가'.repeat(40)}`).join('\n'), 300);
  const chars = blocks.flatMap((b) => b.spans).reduce((n, s) => n + s.text.length, 0);
  expect(chars).toBeLessThanOrEqual(301);
  expect(blocks.at(-1)?.spans.at(-1)?.text.endsWith('…')).toBe(true);
  expect(bodyBlocks(Array.from({ length: 60 }, (_, i) => `${i}`).join('\n'), 1500)).toHaveLength(40);
  expect(bodyBlocks('', 1500)).toEqual([]);
});

test('the card summary skips a leading heading and joins the body lines', () => {
  expect(askCard(ask({ body: '*병합 승인 요청*\n• CI 통과, 리뷰 2건\n• cc bob@x.com\n*다음*\n그냥 문장' }))?.summary)
    .toBe('CI 통과, 리뷰 2건 · cc [email] · 그냥 문장');
  expect(askCard(ask({ body: '첫 줄 `a1b2c3d`\n둘째 줄' }))?.summary).toBe('첫 줄 a1b2c3d · 둘째 줄');
  expect(askCard(ask({ body: '*제목만 있음*' }))?.summary).toBe('제목만 있음');
  expect(askCard(ask({ body: '' }))?.summary).toBe('');
  const long = askCard(ask({ body: Array.from({ length: 20 }, (_, i) => `• 항목 ${i} ${'가'.repeat(20)}`).join('\n') }))?.summary ?? '';
  expect(long.length).toBe(200);
  expect(long.endsWith('…')).toBe(true);
});

test('askCard carries the body as redacted blocks', () => {
  const card = askCard(ask({ body: '*제목*\n• cc bob@x.com' }));
  expect(card?.blocks).toEqual([
    { kind: 'heading', spans: [{ text: '제목', style: 'bold' }] },
    { kind: 'bullet', spans: [{ text: 'cc [email]' }] },
  ]);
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
  expect(feed.asks).toEqual({ pending: null, items: [], settled: [] });
});

test('settled asks from the last 24 h follow the open ones newest first, at most 10, without changing pending', () => {
  const now = new Date('2026-12-11T12:00:00Z');
  const recent = Array.from({ length: 12 }, (_, i) => settled(`done-${i}`, new Date(now.getTime() - (i + 1) * 60_000).toISOString()));
  const feed = buildFeed(now, host, [], [ask({ id: 'open-1' })], [
    settled('too-old', '2026-12-10T11:59:00Z'),
    settled('bad-time', 'yesterday'),
    settled('future', '2026-12-11T12:05:00Z'),
    settled('Bad Id', '2026-12-11T11:59:30Z'),
    ...recent.reverse(),
  ]);
  expect(feed.asks.pending).toBe(1);
  expect(feed.asks.items.map((a) => a.id)).toEqual(['open-1']);
  expect(feed.asks.settled.map((a) => a.id)).toEqual(Array.from({ length: 10 }, (_, i) => `done-${i}`));
  expect(feed.asks.settled.map((a) => a.id)).not.toContain('too-old');
  expect(buildFeed(now, host, [], [], [settled('edge', '2026-12-10T12:00:00Z')]).asks.settled.map((a) => a.id)).toEqual(['edge']);
});

test('settledCard summarizes the outcome: redacted answer, approve without its reason, declined, withdrawn, checked via', () => {
  const at = '2026-12-11T00:00:00Z';
  expect(settledCard({ ...settled('a1', at, { answer: { decision: 'deny', reason: 'ask bob@corp.io first' }, via: 'kiosk' }), question: '<https://x.io|https://x.io> 병합할까?' }))
    .toEqual({ id: 'a1', kind: 'approve', question: '[url] 병합할까?', askedAt: '2026-12-10T00:00:00Z', settledAt: at, result: 'answered', decision: 'deny', answer: '', via: 'kiosk' });
  expect(settledCard(settled('c1', at, { answer: { choice: '<https://x.io|링크> 먼저' } }))).toMatchObject({ result: 'answered', decision: null, answer: '링크 먼저', via: null });
  expect(settledCard(settled('m1', at, { answer: { choices: ['설정', 'x@y.io'] } }))?.answer).toBe('설정, [email]');
  expect(settledCard(settled('t1', at, { answer: { text: 'key Ab3dEf7hIj9lMn2pQr5tUv8x' } }))?.answer).toBe('key [token]');
  expect(settledCard(settled('d1', at, { cancelled: true, by: 'owner', via: 'kiosk', answer: { text: 'ignored' } })))
    .toMatchObject({ result: 'declined', decision: null, answer: '', via: 'kiosk' });
  expect(settledCard(settled('w1', at, { cancelled: true }))).toMatchObject({ result: 'withdrawn', answer: '' });
  expect(settledCard(settled('v1', at, { answer: { choice: 'a' }, via: 'Bad Via!' }))?.via).toBeNull();
  expect(settledCard(settled('x@corp.io', at))).toBeUndefined();
});
