import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { afterEach, beforeEach, expect, it } from 'vitest';

const tool = 'scripts/sync-faction-prompt.mjs';
const fragment = 'scripts/prompt-fragments/faction-rule.md';
const targets = ['business', 'civil', 'gang', 'government'].map(kind => `prompts/variableGroups/org_${kind}/update.md`);
const unrelated = 'prompts/stages/regular/variables.md';
const checkout = new URL('../../', import.meta.url);
const originalRule = readFileSync(new URL(fragment, checkout), 'utf8').slice(0, -1);
const nextRule = '共享样例：新规则，UTF-8 城市 🏙️，保留尾空格。  ';
let fixture: string;

const path = (relative: string) => join(fixture, relative);
const read = (relative: string) => readFileSync(path(relative));
const write = (relative: string, bytes: string | Buffer) => writeFileSync(path(relative), bytes);
const run = (...args: string[]) => spawnSync(process.execPath, [path(tool), ...args], {
  cwd: tmpdir(), encoding: 'utf8',
});
const successful = (result: ReturnType<typeof run>) => expect(result.status, result.stderr).toBe(0);
const datedTargets = () => targets.map(target => {
  const old = new Date('2001-01-01T00:00:00Z');
  utimesSync(path(target), old, old);
  return statSync(path(target), { bigint: true }).mtimeNs;
});
const times = () => targets.map(target => statSync(path(target), { bigint: true }).mtimeNs);

beforeEach(() => {
  fixture = mkdtempSync(join(tmpdir(), 'faction-prompt-'));
  for (const relative of [tool, fragment, ...targets, unrelated]) {
    mkdirSync(dirname(path(relative)), { recursive: true });
    copyFileSync(new URL(relative, checkout), path(relative));
  }
});
afterEach(() => { rmSync(fixture, { recursive: true, force: true }); });

it('四份初始成品按字节一致，只读检查与连续生成都不重写文件', () => {
  const original = targets.map(read);
  const dated = datedTargets();
  successful(run('--check'));
  successful(run());
  successful(run());
  expect(targets.map(read)).toEqual(original);
  expect(times()).toEqual(dated);
});

it('新规则只替换四份成品的指定区域，保留独有内容、UTF-8、现有换行和非目标文件', () => {
  // Shift the region and use another line ending without changing the rule itself.
  write(targets[0], '额外的组织说明\n' + read(targets[0]).toString('utf8'));
  write(targets[1], read(targets[1]).toString('utf8').replace(/\n$/u, '').replace(/\n/g, '\r\n'));
  const before = targets.map(read);
  const sentinel = read(unrelated);
  const sentinelTime = statSync(path(unrelated), { bigint: true }).mtimeNs;
  write(fragment, nextRule + '\n');

  const dated = datedTargets();
  const stale = run('--check');
  expect(stale.status).toBe(1);
  for (const target of targets) expect(stale.stderr).toContain(target);
  expect(targets.map(read)).toEqual(before);
  expect(times()).toEqual(dated);

  successful(run());
  expect(targets.map(read)).toEqual(before.map(bytes =>
    Buffer.from(bytes.toString('utf8').replace(originalRule, nextRule))));
  successful(run('--check'));
  expect(read(unrelated)).toEqual(sentinel);
  expect(statSync(path(unrelated), { bigint: true }).mtimeNs).toBe(sentinelTime);
});

it('仅一份成品手动漂移时只报告和修复该文件', () => {
  const original = targets.map(read);
  const target = targets.at(-1)!;
  write(target, read(target).toString('utf8').replace(originalRule, '手动改过的规则'));
  const dated = datedTargets();
  const stale = run('--check');
  expect(stale.status).toBe(1);
  expect(stale.stderr).toContain(target);
  for (const unaffected of targets.slice(0, -1)) expect(stale.stderr).not.toContain(unaffected);
  expect(times()).toEqual(dated);
  successful(run());
  expect(times().slice(0, -1)).toEqual(dated.slice(0, -1));
  expect(targets.map(read)).toEqual(original);
});

it.each([
  ['前锚点缺失', (rows: string[]) => { rows.splice(3, 1); }],
  ['后锚点缺失', (rows: string[]) => { rows.splice(5, 1); }],
  ['前锚点重复', (rows: string[]) => { rows.unshift(rows[3]); }],
  ['后锚点重复', (rows: string[]) => { rows.push(rows[5]); }],
  ['共享行缺失', (rows: string[]) => { rows.splice(4, 1); }],
  ['区间内有两行规则', (rows: string[]) => { rows.splice(4, 0, rows[4]); }],
] as const)('%s 时两种模式均失败，并且所有成品保持原字节', (_label, tamper) => {
  const target = targets.at(-1)!;
  const rows = read(target).toString('utf8').split('\n');
  tamper(rows);
  write(target, rows.join('\n'));
  write(fragment, nextRule + '\n');
  const before = targets.map(read);
  for (const args of [[], ['--check']]) {
    const invalid = run(...args);
    expect(invalid.status).toBe(1);
    expect(invalid.stderr).toContain(target);
    expect(targets.map(read)).toEqual(before);
  }
});

it('目标文件缺失时不更新已存在的成品', () => {
  const target = targets.at(-1)!;
  const existing = targets.slice(0, -1);
  const original = existing.map(read);
  unlinkSync(path(target));
  write(fragment, nextRule + '\n');
  const missing = run();
  expect(missing.status).toBe(1);
  expect(missing.stderr).toContain(target);
  expect(existing.map(read)).toEqual(original);
});

it.each([
  Buffer.from([0xff, 0x0a]),
  Buffer.from('缺少末尾换行'),
  Buffer.from('超过一行\n还有一行\n'),
  Buffer.from('只用TEXT_COMMAND_CATALOG，未支持的变化写<说明>，后台行动交给World。\n'),
])('无效片段 %j 被拒绝且各成品保持原字节', bytes => {
  const original = targets.map(read);
  write(fragment, bytes);
  expect(run().status).toBe(1);
  expect(targets.map(read)).toEqual(original);
});
