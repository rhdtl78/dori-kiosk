// A demo feed for the README media: made-up lanes and questions served in the real feed's shape, so the app can be
// filmed without showing anyone's real work. It is not the feed: it reads no dori state, records answers nowhere,
// and listens on loopback only (reach it from a device with `adb reverse`). Usage:
//   bun docs/media/fixture-feed.ts [--scene asks|demo|working|idle] [--port 8788]
import { buildFeed, type AskInput, type LaneInput, type SettledInput } from '../../feed/model.ts';

interface FakeLane {
  key: string;
  title: string;
  working: boolean;
}

interface FakeAsk extends Omit<AskInput, 'askedAt'> {
  lane: string;
  minutesAgo: number;
}

const LANES: FakeLane[] = [
  { key: 'api-rate-limit', title: 'api: add rate limiting', working: false },
  { key: 'web-dark-mode', title: 'web: dark mode', working: false },
  { key: 'docs-migration', title: 'docs: migration guide for v2', working: false },
  { key: 'ci-cache', title: 'ci: cache dependencies between runs', working: true },
  { key: 'search-reindex', title: 'search: rebuild the index nightly', working: true },
  { key: 'reports-csv', title: 'reports: CSV export', working: false },
  { key: 'mobile-offline', title: 'mobile: offline mode', working: false },
];

const ASKS: FakeAsk[] = [
  {
    id: 'merge-pr128-3f9c2a1',
    lane: 'api-rate-limit',
    kind: 'approve',
    question: 'api: add rate limiting PR #128을 3f9c2a1에서 머지할까?',
    body: [
      'CI 통과, 리뷰 승인 2건. 키마다 분당 120회까지 받고, 넘으면 429를 돌려줘.',
      '*올릴 것*',
      '• 커밋 `3f9c2a1e8b4d7065c1a9f23e4b8d0c6a7e5f1b29` 하나, *파일 6개*',
      '• CI 통과, 리뷰 승인 2건',
      '*바뀌는 동작*',
      '• API 키마다 분당 `120`회까지 받음',
      '• 넘으면 `429`와 `Retry-After` 헤더를 돌려줌',
      '• 내부 헬스 체크는 제한에서 빠짐',
      '*되돌리기*',
      '병합 커밋을 revert하면 바로 예전 동작으로 돌아가.',
    ].join('\n'),
    options: [],
    minutesAgo: 42,
  },
  {
    id: 'dark-mode-scope',
    lane: 'web-dark-mode',
    kind: 'multi',
    question: '다크 모드를 먼저 적용할 화면을 골라줘',
    body: [
      '색 토큰은 준비됐어. 고른 화면부터 바꾸고 나머지는 다음 PR로 넘길게.',
      '*준비된 것*',
      '• 색 토큰 `theme/dark.json`, 대비 검사 *AA* 통과',
      '• 시스템 설정을 따르는 스위치',
    ].join('\n'),
    options: ['대시보드', '설정', '로그인', '결제'],
    minutesAgo: 18,
  },
  {
    id: 'migration-guide-order',
    lane: 'docs-migration',
    kind: 'choice',
    question: 'v2 마이그레이션 가이드는 어떤 순서로 쓸까?',
    body: ['바뀐 점이 많아서 순서에 따라 읽기 난도가 달라져.', '*바뀐 것*', '• 설정 파일이 `kiosk.toml`로 바뀜', '• `--legacy` 옵션 삭제'].join('\n'),
    options: ['바뀐 API부터', '설치·업그레이드부터', '자주 묻는 질문부터'],
    minutesAgo: 6,
  },
];

const SCENES = {
  asks: { asks: ASKS.map((a) => a.id), working: true },
  demo: { asks: [ASKS[0]!.id], working: true },
  working: { asks: [], working: true },
  idle: { asks: [], working: false },
} satisfies Record<string, { asks: string[]; working: boolean }>;
type Scene = keyof typeof SCENES;

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? (process.argv[i + 1] ?? fallback) : fallback;
}

const scene = arg('scene', 'asks');
if (!(scene in SCENES)) throw new Error(`--scene must be one of ${Object.keys(SCENES).join(', ')}`);
const port = Number(arg('port', '8788'));
const started = Date.now();
const minutesAgo = (m: number) => new Date(started - m * 60_000).toISOString();

const { asks: openIds, working } = SCENES[scene as Scene];
const open = new Set<string>(openIds);
// A lane whose question was answered goes back to work, as it would after the owner replies; the answer is listed
// under the open questions like a settled ask.
const answered = new Map<string, SettledInput['outcome']>();

function lanes(): LaneInput[] {
  return LANES.map((l) => {
    const ask = ASKS.find((a) => a.lane === l.key && (open.has(a.id) || answered.has(a.id)));
    const waiting = ask && open.has(ask.id);
    return {
      key: l.key,
      title: l.title,
      status: 'active',
      paneStatus: working && (l.working || (ask && !waiting)) ? 'working' : 'idle',
      lastReport: ask ? { kind: waiting ? 'question' : 'milestone', at: minutesAgo(ask.minutesAgo) } : undefined,
    };
  });
}

function asks(): AskInput[] {
  return ASKS.filter((a) => open.has(a.id)).map(({ lane: _, minutesAgo: m, ...a }) => ({ ...a, askedAt: minutesAgo(m) }));
}

function settled(): SettledInput[] {
  return ASKS.flatMap(({ id, kind, question, minutesAgo: m }) => {
    const outcome = answered.get(id);
    return outcome ? [{ id, kind, question, askedAt: minutesAgo(m), outcome }] : [];
  });
}

const ANSWER_PATH = /^\/asks\/([^/]+)\/answer$/;

Bun.serve({
  hostname: '127.0.0.1',
  port,
  async fetch(req) {
    const url = new URL(req.url);
    const answer = req.method === 'POST' ? ANSWER_PATH.exec(url.pathname) : null;
    if (answer) {
      const id = answer[1] ?? '';
      if (!open.delete(id)) return Response.json({ result: 'no-such-ask' }, { status: 404 });
      const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
      const at = new Date().toISOString();
      const cancel = body?.cancel === true;
      answered.set(id, cancel ? { cancelled: true, by: 'owner', via: 'kiosk', at } : { answer: body, via: 'kiosk', at });
      console.log(`answered ${id}: ${JSON.stringify(body)}`);
      return Response.json({ result: cancel ? 'cancelled' : 'answered' });
    }
    if (req.method !== 'GET' || url.pathname !== '/status.json') return new Response('not found', { status: 404 });
    const feed = buildFeed(new Date(), { load1: 1.42, memUsedPct: 38, uptimeDays: 12 }, lanes(), asks(), settled());
    return Response.json({ ...feed, canAnswer: true, canCancel: true }, { headers: { 'cache-control': 'no-store' } });
  },
});
console.log(`fixture feed (scene ${scene}) on http://127.0.0.1:${port}/status.json`);
