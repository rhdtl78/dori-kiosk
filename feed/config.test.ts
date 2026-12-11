import { expect, test } from 'bun:test';
import { ConfigError, loadConfig, parseDevices } from './config.ts';

test('defaults: loopback, port 8787, no answering device, dori paths under the home directory', () => {
  expect(loadConfig({}, '/home/me')).toEqual({
    host: '127.0.0.1',
    port: 8787,
    devices: [],
    stateDir: '/home/me/.dori/state',
    doriCli: '/home/me/.dori/src/skills/dori-mode/scripts/src/cli.ts',
    tailscale: 'tailscale',
    hc: 'hc',
    actionLog: '/home/me/.local/state/dori-kiosk/answers.jsonl',
  });
});

test('every value comes from the environment, and DORI_STATE_DIR is used when FEED_STATE_DIR is unset', () => {
  const env = {
    FEED_HOST: '100.101.102.104',
    FEED_PORT: '9000',
    FEED_DEVICES: 'kiosk=100.101.102.103, hall=100.101.102.106',
    FEED_DORI_CLI: '/opt/dori/cli.ts',
    FEED_TAILSCALE: '/usr/bin/tailscale',
    FEED_HC: '/usr/local/bin/hc',
    FEED_ACTION_LOG: '/var/log/kiosk.jsonl',
  };
  expect(loadConfig({ ...env, DORI_STATE_DIR: '/srv/dori' }, '/home/me')).toMatchObject({
    host: '100.101.102.104',
    port: 9000,
    devices: [{ name: 'kiosk', ip: '100.101.102.103' }, { name: 'hall', ip: '100.101.102.106' }],
    stateDir: '/srv/dori',
    doriCli: '/opt/dori/cli.ts',
    tailscale: '/usr/bin/tailscale',
    hc: '/usr/local/bin/hc',
    actionLog: '/var/log/kiosk.jsonl',
  });
  expect(loadConfig({ FEED_STATE_DIR: '/a', DORI_STATE_DIR: '/b' }).stateDir).toBe('/a');
});

test('a wildcard bind is refused', () => {
  for (const host of ['0.0.0.0', '::', '[::]', '']) {
    expect(() => loadConfig({ FEED_HOST: host })).toThrow(ConfigError);
  }
});

test('a bad port is refused', () => {
  for (const port of ['0', '65536', 'http', '80.5']) {
    expect(() => loadConfig({ FEED_PORT: port })).toThrow(/FEED_PORT/);
  }
});

test('malformed or duplicate devices are refused instead of being skipped', () => {
  expect(parseDevices(undefined)).toEqual([]);
  expect(parseDevices(' ')).toEqual([]);
  for (const value of ['kiosk', 'kiosk=', '=100.101.102.103', 'kiosk=100.101.102', 'kiosk=300.1.1.1', 'kiosk=fd7a::1', 'ki osk=100.101.102.103', 'a=b=c', 'kiosk=100.101.102.103,hall=100.101.102.103']) {
    expect(() => parseDevices(value)).toThrow(/FEED_DEVICES/);
  }
});
