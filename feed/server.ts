import { type AnswerDeps, defaultAnswerDeps, handleAnswer } from './answer.ts';
import { collect, type Sources, sourcesFrom } from './collect.ts';
import { ConfigError, loadConfig } from './config.ts';

const ANSWER_PATH = /^\/asks\/([^/]+)\/answer$/;
// An answer is a few hundred bytes; Bun refuses anything larger before the handler runs.
const MAX_BODY = 4096;

export function startFeed(hostname: string, port: number, sources: Sources, answers: AnswerDeps) {
  return Bun.serve({
    hostname,
    port,
    maxRequestBodySize: MAX_BODY,
    async fetch(req, server) {
      const url = new URL(req.url, 'http://localhost');
      const answer = req.method === 'POST' ? ANSWER_PATH.exec(url.pathname) : null;
      if (answer) {
        const remote = (server.requestIP(req)?.address ?? '').replace(/^::ffff:/, '');
        return handleAnswer(remote, answer[1] ?? '', () => req.json(), answers);
      }
      if (req.method !== 'GET' || url.pathname !== '/status.json') return new Response('not found', { status: 404 });
      const [feed, canAnswer, canCancel] = await Promise.all([
        collect(sources),
        answers.canAnswer().catch(() => false),
        answers.canCancel().catch(() => false),
      ]);
      return Response.json({ ...feed, canAnswer, canCancel: canAnswer && canCancel }, { headers: { 'cache-control': 'no-store' } });
    },
  });
}

if (import.meta.main) {
  let config;
  try {
    config = loadConfig();
  } catch (e) {
    if (!(e instanceof ConfigError)) throw e;
    console.error(`dori-kiosk feed: ${e.message}`);
    process.exit(2);
  }
  startFeed(config.host, config.port, sourcesFrom(config), defaultAnswerDeps(config));
  const devices = config.devices.map((d) => `${d.name}=${d.ip}`).join(', ') || 'none (read-only)';
  console.log(`feed on http://${config.host}:${config.port}/status.json; answering devices: ${devices}`);
}
