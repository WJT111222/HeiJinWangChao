import { expect, it } from 'vitest';
import { classifyAiAddress } from '../services/ai/address';
import { aiConfigKey, defaultAiConfig, newChannel, readAiConfig, saveAiConfig } from '../services/ai/configuration';
import { validEndpoint } from '../ui/settings/aiPresets';

it.each([
  ['https://api.example.test/v1', 'https'],
  ['https://192.168.10.4:18080/v1', 'https'],
  ['http://localhost:11434/v1', 'loopback'],
  ['http://127.0.0.1', 'loopback'],
  ['http://127.0.0.2:8080/v1', 'loopback'],
  ['http://127.255.255.254', 'loopback'],
  ['http://test.localhost:3000/v1', 'loopback'],
  ['http://Models.LocalHost.', 'loopback'],
  ['http://[0:0:0:0:0:0:0:1]:8080/v1', 'loopback'],
  ['http://10.255.0.1', 'local'],
  ['http://172.16.0.1', 'local'],
  ['http://172.31.255.254', 'local'],
  ['http://192.168.10.4:18080/v1', 'local'],
  ['http://169.254.0.1', 'local'],
  ['http://[fc00::1]', 'local'],
  ['http://[fdff::1]:8080', 'local'],
  ['http://[fe80::1]', 'local'],
  ['http://[febf::1]', 'local'],
  ['http://models.Home.LOCAL.:8080', 'local'],
  ['http://172.15.0.1', 'public-http'],
  ['http://172.32.0.1', 'public-http'],
  ['http://[fec0::1]', 'public-http'],
  ['http://198.51.100.22:3870/v1', 'public-http'],
  ['http://models.local.example.test/v1', 'public-http'],
  ['http://128.0.0.1', 'public-http'],
  ['http://localhost.example.test/v1', 'public-http'],
] as const)('identifies %s as %s in both validation paths', (url, kind) => {
  expect(classifyAiAddress(url)).toBe(kind);
  expect(validEndpoint(url)).toBe(true);
});

it.each([
  'example.test/v1',
  'ftp://example.test/v1',
  'http://name:password@example.test/v1',
  'http://example.test/v1?param=1',
  'https://example.test/v1#fragment',
  'http://192.168.10.4:99999/v1',
])('reports an invalid endpoint for %s in both validation paths', url => {
  expect(classifyAiAddress(url)).toBeUndefined();
  expect(validEndpoint(url)).toBe(false);
});

it.each([
  ['http://192.168.10.4:18080/v1', 'direct'],
  ['http://198.51.100.22:3870/v1', 'direct'],
  ['http://localhost:11434/v1', 'relay'],
  ['https://api.example.test/v1', 'relay'],
] as const)('stores and restores the applicable route for %s', (baseUrl, route) => {
  const channel = { ...newChannel(), baseUrl, generationRoute: 'relay' as const };
  const config = { ...defaultAiConfig(), channels: [channel] };
  const stored = new Map([[aiConfigKey, JSON.stringify(config)]]);
  const storage = { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); } };
  expect(readAiConfig(storage).channels[0]).toMatchObject({ baseUrl, generationRoute: route });
  saveAiConfig(storage, config);
  expect(JSON.parse(stored.get(aiConfigKey)!)).toMatchObject({ channels: [{ baseUrl, generationRoute: route }] });
});
