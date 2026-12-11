import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultAnswerDeps } from './answer.ts';
import { loadConfig } from './config.ts';
import { startFeed } from './server.ts';

let dir: string;
let server: ReturnType<typeof startFeed>;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'kiosk-srv-'));
  mkdirSync(join(dir, 'lanes'));
  server = startFeed('127.0.0.1', 0, { stateDir: dir, listPanes: async () => new Map() }, defaultAnswerDeps(loadConfig({ FEED_STATE_DIR: dir }, dir)));
});
afterAll(() => {
  void server.stop(true);
  rmSync(dir, { recursive: true, force: true });
});

function rawRequest(request: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const socket = connect(server.port as number, '127.0.0.1', () => socket.write(request));
    socket.on('data', (c) => chunks.push(c));
    socket.on('end', () => resolve(Buffer.concat(chunks).toString()));
    socket.on('error', reject);
  });
}

test('a Host-less HTTP/1.0 request still gets the feed', async () => {
  const response = await rawRequest('GET /status.json HTTP/1.0\r\n\r\n');
  expect(response.startsWith('HTTP/1.1 200')).toBe(true);
  expect(response).toContain('"generatedAt"');
});

test('without a configured device the feed says nobody can answer', async () => {
  const response = await fetch(`http://127.0.0.1:${server.port}/status.json`);
  expect(((await response.json()) as { canAnswer: boolean }).canAnswer).toBe(false);
});

test('other paths and methods are 404', async () => {
  expect((await rawRequest('GET /other HTTP/1.0\r\n\r\n')).startsWith('HTTP/1.1 404')).toBe(true);
  expect((await rawRequest('POST /status.json HTTP/1.0\r\n\r\n')).startsWith('HTTP/1.1 404')).toBe(true);
});
