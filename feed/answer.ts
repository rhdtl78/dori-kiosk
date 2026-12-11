import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Device, FeedConfig } from './config.ts';
import { ASK_ID } from './model.ts';

// `cancel` is the owner declining to answer; dori tells the lead with INBOUND_CANCELLED (docs/dori-asks).
export type Answer = { decision: 'approve' | 'deny'; reason: string } | { choice: string } | { choices: string[] } | { cancel: true };

export type Recorded = { ok: true } | { ok: false; settled: boolean; unknown: boolean; message: string };

// Only a configured device may answer, proven by its tailnet address and the node name `tailscale whois` reports
// for it. There is no PIN; the app asks for confirmation before it sends.
export interface AnswerDeps {
  devices: Device[];
  canAnswer: () => Promise<boolean>;
  canCancel: () => Promise<boolean>;
  whois: (ip: string) => Promise<{ node: string; addresses: string[] } | undefined>;
  record: (id: string, via: string, answer: Answer) => Promise<Recorded>;
  outcome: (id: string) => { answer?: unknown; cancelled?: boolean; via?: string } | undefined;
  log: (entry: Record<string, unknown>) => void;
  now: () => Date;
}

const MAX_REASON = 500;
const PROBE_MS = 60_000;
const MAX_LABEL = 200;

function parseAnswer(body: unknown): Answer | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const b = body as Record<string, unknown>;
  const keys = Object.keys(b).filter((k) => k !== 'reason');
  if (keys.length !== 1) return undefined;
  if ((b.decision === 'approve' || b.decision === 'deny') && (b.reason === undefined || (typeof b.reason === 'string' && b.reason.length <= MAX_REASON)))
    return { decision: b.decision, reason: ((b.reason as string | undefined) ?? '').trim() };
  if (b.reason !== undefined) return undefined;
  if (b.cancel === true) return { cancel: true };
  if (typeof b.choice === 'string' && b.choice.length > 0 && b.choice.length <= MAX_LABEL) return { choice: b.choice };
  if (Array.isArray(b.choices) && b.choices.length > 0 && b.choices.every((c) => typeof c === 'string' && c.length > 0 && c.length <= MAX_LABEL))
    return { choices: b.choices as string[] };
  return undefined;
}

// A double tap sends the same answer twice: the second finds it already settled by this device and gets 200.
function sameAnswer(stored: { answer?: unknown; cancelled?: boolean }, given: Answer): boolean {
  if ('cancel' in given) return stored.cancelled === true;
  if (typeof stored.answer !== 'object' || stored.answer === null) return false;
  const s = stored.answer as Record<string, unknown>;
  if ('decision' in given) return s.decision === given.decision && (s.reason ?? '') === given.reason;
  if ('choice' in given) return s.choice === given.choice && s.other === undefined;
  return Array.isArray(s.choices) && s.choices.length === given.choices.length && given.choices.every((c) => (s.choices as unknown[]).includes(c));
}

function summary(answer: Answer | undefined): Record<string, unknown> {
  if (!answer) return {};
  if ('decision' in answer) return { decision: answer.decision, reasonChars: answer.reason.length };
  if ('cancel' in answer) return { cancel: true };
  return 'choice' in answer ? { choice: answer.choice } : { choices: answer.choices };
}

async function isDevice(ip: string, deps: AnswerDeps): Promise<string | undefined> {
  const device = deps.devices.find((d) => d.ip === ip);
  if (!device) return undefined;
  const who = await deps.whois(ip).catch(() => undefined);
  return who && who.node === device.name && who.addresses.includes(`${ip}/32`) ? who.node : undefined;
}

// The body is read only after the caller is known to be the device, so no other peer can make the feed parse anything.
export async function handleAnswer(remoteIp: string, id: string, readBody: () => Promise<unknown>, deps: AnswerDeps): Promise<Response> {
  const node = await isDevice(remoteIp, deps);
  let answer: Answer | undefined;
  const reply = (status: number, result: string) => {
    deps.log({ at: deps.now().toISOString(), id, remoteIp, node: node ?? null, ...summary(answer), status, result });
    return Response.json({ result }, { status });
  };
  if (!node) return reply(403, 'not-the-device');
  if (!ASK_ID.test(id)) return reply(404, 'no-such-ask');
  if (!(await deps.canAnswer())) return reply(503, 'dori-cannot-answer');
  answer = parseAnswer(await readBody().catch(() => undefined));
  if (!answer) return reply(400, 'bad-answer');
  const cancel = 'cancel' in answer;
  if (cancel && !(await deps.canCancel())) return reply(503, 'dori-cannot-cancel');
  const recorded = await deps.record(id, node, answer);
  if (recorded.ok) return reply(200, cancel ? 'cancelled' : 'answered');
  if (recorded.unknown) return reply(404, 'no-such-ask');
  if (!recorded.settled) return reply(400, recorded.message);
  const stored = deps.outcome(id);
  if (stored?.via !== node || !sameAnswer(stored, answer)) return reply(409, 'already-settled');
  return reply(200, cancel ? 'already-cancelled' : 'already-answered');
}

function cliArgs(answer: Answer): string[] {
  if ('cancel' in answer) return ['--cancel'];
  if ('decision' in answer) return ['--decision', answer.decision, ...(answer.reason ? ['--reason', answer.reason] : [])];
  return ('choice' in answer ? [answer.choice] : answer.choices).flatMap((c) => ['--choice', c]);
}

export function defaultAnswerDeps(config: FeedConfig): AnswerDeps {
  const { doriCli: cli, actionLog: logFile, stateDir } = config;
  // dori must settle answers in the state directory the feed reads its asks from.
  const doriEnv = { ...process.env, DORI_STATE_DIR: stateDir };
  let probe: { at: number; usage: string } | undefined;
  // Not every dori has `dori ask answer --via` or its `--cancel`; until the installed one does, the device must not be
  // offered what would be refused. The usage is re-read every minute, so upgrading dori turns them on without a restart.
  const usage = async () => {
    if (config.devices.length === 0) return '';
    if (probe && Date.now() - probe.at < PROBE_MS) return probe.usage;
    const proc = Bun.spawn([process.execPath, cli], { env: doriEnv, stdout: 'pipe', stderr: 'ignore' });
    const [text] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
    probe = { at: Date.now(), usage: text };
    return text;
  };
  return {
    devices: config.devices,
    canAnswer: async () => (await usage()).includes('ask answer <id>'),
    canCancel: async () => /ask answer <id> .*\| --cancel\)/.test(await usage()),
    async whois(ip) {
      const proc = Bun.spawn([config.tailscale, 'whois', '--json', ip], { stdout: 'pipe', stderr: 'ignore' });
      const [text, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
      if (code !== 0) return undefined;
      const node = (JSON.parse(text) as { Node?: { ComputedName?: string; Addresses?: string[] } }).Node;
      return node?.ComputedName ? { node: node.ComputedName, addresses: node.Addresses ?? [] } : undefined;
    },
    async record(id, via, answer) {
      const proc = Bun.spawn([process.execPath, cli, 'ask', 'answer', id, '--via', via, ...cliArgs(answer)], { env: doriEnv, stdout: 'pipe', stderr: 'pipe' });
      const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
      if (code === 0) return { ok: true };
      const message = stderr.trim().split('\n').pop() ?? `dori exited ${code}`;
      return { ok: false, settled: /already settled/.test(message), unknown: /no stored question|not an ask id/.test(message), message };
    },
    outcome(id) {
      try {
        return JSON.parse(readFileSync(join(stateDir, 'asks', `${id}.outcome.json`), 'utf8')) as { answer?: unknown; cancelled?: boolean; via?: string };
      } catch {
        return undefined;
      }
    },
    log(entry) {
      mkdirSync(dirname(logFile), { recursive: true });
      appendFileSync(logFile, JSON.stringify(entry) + '\n');
    },
    now: () => new Date(),
  };
}
