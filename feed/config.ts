import { homedir } from 'node:os';
import { join } from 'node:path';

// A kiosk allowed to answer: the tailnet IPv4 address it connects from and the node name `tailscale whois` reports
// for that address. Both must match, so a peer that takes over the address under another name is still refused.
export interface Device {
  name: string;
  ip: string;
}

export interface FeedConfig {
  host: string;
  port: number;
  devices: Device[];
  stateDir: string;
  doriCli: string;
  tailscale: string;
  hc: string;
  actionLog: string;
}

export class ConfigError extends Error {}

// GET /status.json has no authentication of its own; the tailnet is the access control, so the feed listens on
// one address and never on all of them.
const WILDCARD = new Set(['0.0.0.0', '::', '[::]', '*', '']);
const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const NODE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;

// FEED_DEVICES=name=ip[,name=ip...], e.g. `kiosk=100.101.102.103`. Unset or empty means no device may answer.
export function parseDevices(value: string | undefined): Device[] {
  const devices: Device[] = [];
  for (const entry of (value ?? '').split(',').map((e) => e.trim()).filter(Boolean)) {
    const [name = '', ip = '', ...rest] = entry.split('=').map((p) => p.trim());
    if (rest.length > 0 || !NODE.test(name) || !IPV4.test(ip))
      throw new ConfigError(`FEED_DEVICES: "${entry}" is not name=ipv4 (example: kiosk=100.101.102.103)`);
    if (devices.some((d) => d.ip === ip)) throw new ConfigError(`FEED_DEVICES: ${ip} is listed twice`);
    devices.push({ name, ip });
  }
  return devices;
}

export function loadConfig(env: Record<string, string | undefined> = process.env, home = homedir()): FeedConfig {
  const host = env.FEED_HOST ?? '127.0.0.1';
  if (WILDCARD.has(host)) throw new ConfigError(`FEED_HOST: "${host}" listens on every interface; set this host's tailnet address instead`);
  const port = Number(env.FEED_PORT ?? 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new ConfigError(`FEED_PORT: "${env.FEED_PORT}" is not a port number`);
  return {
    host,
    port,
    devices: parseDevices(env.FEED_DEVICES),
    stateDir: env.FEED_STATE_DIR ?? env.DORI_STATE_DIR ?? join(home, '.dori', 'state'),
    doriCli: env.FEED_DORI_CLI ?? join(home, '.dori', 'src', 'skills', 'dori-mode', 'scripts', 'src', 'cli.ts'),
    tailscale: env.FEED_TAILSCALE ?? 'tailscale',
    hc: env.FEED_HC ?? 'hc',
    actionLog: env.FEED_ACTION_LOG ?? join(home, '.local', 'state', 'dori-kiosk', 'answers.jsonl'),
  };
}
