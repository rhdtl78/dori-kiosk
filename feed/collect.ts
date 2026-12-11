import { readdirSync, readFileSync } from 'node:fs';
import { loadavg, totalmem, freemem, uptime } from 'node:os';
import { join } from 'node:path';
import type { FeedConfig } from './config.ts';
import { buildFeed, type AskInput, type LaneInput, type SettledInput, type StatusFeed } from './model.ts';

export interface Sources {
  stateDir: string;
  listPanes: () => Promise<Map<string, string>>;
}

export function sourcesFrom(config: FeedConfig): Sources {
  return {
    stateDir: config.stateDir,
    async listPanes() {
      const proc = Bun.spawn([config.hc, 'ls'], { stdout: 'pipe', stderr: 'ignore' });
      const out = JSON.parse(await new Response(proc.stdout).text()) as { terminals: { name: string; status?: string }[] };
      return new Map(out.terminals.flatMap((t) => (t.status ? [[t.name, t.status] as const] : [])));
    },
  };
}

// Every source degrades on its own: one bad input must not take the whole feed down.
function soft<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

function lastReport(stateDir: string, key: string): LaneInput['lastReport'] {
  return soft(() => {
    const lines = readFileSync(join(stateDir, 'lanes', key, 'reports.jsonl'), 'utf8').trim().split('\n');
    const last = JSON.parse(lines[lines.length - 1] ?? '') as { kind: string; at: string };
    return { kind: last.kind, at: last.at };
  });
}

interface StoredAsk {
  kind?: string;
  question?: string;
  body?: string;
  options?: string[];
  askedAt?: string;
  threadTs?: string;
}

interface AskState {
  pending: AskInput[];
  // Every settled ask with a readable outcome time; buildFeed keeps the recent ones.
  settled: SettledInput[];
  // Per Slack thread ts: the latest outcome time and whether an ask there is still open.
  threads: Map<string, { settledAt: string; open: boolean }>;
}

// An ask is pending until it has an outcome; `dori ask cancel` writes one too. An unreadable ask file still
// counts as pending, shown with whatever fields it has.
function readAsks(stateDir: string): AskState | undefined {
  return soft(() => {
    const dir = join(stateDir, 'asks');
    const files = readdirSync(dir);
    const outcomes = new Set(files.filter((f) => f.endsWith('.outcome.json')).map((f) => f.slice(0, -'.outcome.json'.length)));
    const state: AskState = { pending: [], settled: [], threads: new Map() };
    for (const f of files) {
      if (!f.endsWith('.json') || f.endsWith('.outcome.json')) continue;
      const id = f.slice(0, -'.json'.length);
      const ask = soft(() => JSON.parse(readFileSync(join(dir, f), 'utf8')) as StoredAsk) ?? {};
      const thread = ask.threadTs ? (state.threads.get(ask.threadTs) ?? { settledAt: '', open: false }) : undefined;
      if (outcomes.has(id)) {
        const outcome = soft(() => JSON.parse(readFileSync(join(dir, `${id}.outcome.json`), 'utf8')) as Partial<SettledInput['outcome']> | null);
        const at = typeof outcome?.at === 'string' ? outcome.at : '';
        if (thread && at > thread.settledAt) thread.settledAt = at;
        if (outcome && at) {
          state.settled.push({ id, kind: ask.kind ?? '', question: ask.question ?? '', askedAt: ask.askedAt ?? null, outcome: { ...outcome, at } });
        }
      } else {
        if (thread) thread.open = true;
        state.pending.push({
          id,
          kind: ask.kind ?? '',
          question: ask.question ?? '',
          body: ask.body ?? '',
          options: Array.isArray(ask.options) ? ask.options.filter((o) => typeof o === 'string') : [],
          askedAt: ask.askedAt ?? null,
        });
      }
      if (thread && ask.threadTs) state.threads.set(ask.threadTs, thread);
    }
    return state;
  });
}

// Lane threads are recorded as `slack:<channel>/<ts>`; asks carry only the ts.
function threadTs(thread: string | undefined): string | undefined {
  return thread?.split('/').pop();
}

function questionSettled(asks: AskState | undefined, thread: string | undefined, report: LaneInput['lastReport']): boolean {
  const t = threadTs(thread);
  const seen = t ? asks?.threads.get(t) : undefined;
  return !!seen && !!report && !seen.open && seen.settledAt >= report.at;
}

export async function collect(sources: Sources, now = new Date()): Promise<StatusFeed> {
  const panes = await sources.listPanes().catch(() => new Map<string, string>());
  const asks = readAsks(sources.stateDir);
  const lanes = (soft(() => readdirSync(join(sources.stateDir, 'lanes'))) ?? [])
    .filter((f) => f.endsWith('.json'))
    .flatMap((f): LaneInput[] => {
      const lane = soft(() => JSON.parse(readFileSync(join(sources.stateDir, 'lanes', f), 'utf8')) as { key: string; title: string; status: string; thread?: string });
      if (!lane) return [];
      const report = lastReport(sources.stateDir, lane.key);
      return [{ key: lane.key, title: lane.title, status: lane.status, paneStatus: panes.get(lane.key), lastReport: report, questionSettled: questionSettled(asks, lane.thread, report) }];
    });
  const total = totalmem();
  const host = {
    load1: Math.round((loadavg()[0] ?? 0) * 100) / 100,
    memUsedPct: Math.round(((total - freemem()) / total) * 100),
    uptimeDays: Math.floor(uptime() / 86400),
  };
  return buildFeed(now, host, lanes, asks?.pending ?? null, asks?.settled);
}
