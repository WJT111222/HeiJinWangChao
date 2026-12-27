import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

const script = 'scripts/sync-command-catalog-fragment.mjs';
const source = 'scripts/prompt-fragments/command-catalog.md';
const receipt = 'scripts/prompt-fragments/command-catalog.sha256';
const targets = ['protagonist', 'items', 'npc_ordinary', 'npc_special'].flatMap(domain =>
  ['init', 'update'].map(part => `prompts/variableGroups/${domain}/${part}.md`));
const independent = 'prompts/variableGroups/org_business/update.md';
const adventures = targets.slice(1).map(file => file.replace('prompts/variableGroups', 'src/prompts/adventureVariables'));
const files = [...targets, ...adventures, independent, source, receipt, script];
const rule = readFileSync(source, 'utf8').slice(0, -1);
const edited = (rule.startsWith('仅') ? '只' : '仅') + rule.slice(1);
let root: string;
const read = (file: string) => readFileSync(join(root, file), 'utf8');
const write = (file: string, value: string) => writeFileSync(join(root, file), value);
const snapshot = () => files.map(file => readFileSync(join(root, file)));
const run = (mode: string) => execFileSync(process.execPath, [join(root, script), mode],
  { encoding: 'utf8', stdio: 'pipe' });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'l002-'));
  for (const file of files) {
    mkdirSync(join(root, dirname(file)), { recursive: true });
    copyFileSync(file, join(root, file));
  }
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('L002 原件、只读清单及连续三次展开均保持逐字节一致', () => {
  const before = snapshot();
  const list = run('--list');
  expect(list).toContain(rule);
  for (const file of targets) {
    expect(list).toContain(file + ':');
    expect(read(file).split(rule)).toHaveLength(2);
  }
  run('--check');
  expect(snapshot()).toEqual(before);
  for (let i = 0; i < 3; i++) {
    run('--sync');
    expect(snapshot()).toEqual(before);
  }
});

it('仅改源中一个字，八处随之变化并可还原，保留局部编辑、行位、混合换行和文件尾', () => {
  const path = targets[0];
  write(path, '\uFEFF独立修改\n\n' + read(path).replace(rule + '\n', '\n' + rule + '\r\n').slice(0, -1));
  const before = snapshot();
  write(source, edited + '\n');
  const pending = snapshot();
  expect(() => run('--check')).toThrow('--sync');
  expect(snapshot()).toEqual(pending);
  run('--sync');
  for (const [i, file] of targets.entries())
    expect(read(file)).toBe(before[i].toString('utf8').replace(rule, edited));
  expect(read(independent)).toBe(readFileSync(independent, 'utf8'));
  run('--check');
  const after = snapshot();
  run('--sync');
  expect(snapshot()).toEqual(after);
  write(source, rule + '\n');
  run('--sync');
  expect(snapshot()).toEqual(before);
});

it.each(['   ', '\t', '\u3000', ' \t\u3000'])('拒绝纯空白来源 %j，成品和摘要均不变', blank => {
  write(source, blank + '\n');
  const before = snapshot();
  for (const mode of ['--list', '--check', '--sync']) {
    expect(() => run(mode)).toThrow(source);
    expect(snapshot()).toEqual(before);
  }
});

it('非空来源保留首尾空白', () => {
  const text = ' \t' + rule + '\u3000';
  write(source, text + '\n');
  run('--sync');
  run('--check');
  for (const file of targets)
    expect(read(file)).toBe(readFileSync(file, 'utf8').replace(rule, text));
});

it.each([
  [3, 3002, 'exit'],
  [3, 3002, 'throw'],
  [3, 3002, 'short'],
  [9, 10, 'exit'],
  [16, 10, 'exit'],
] as const)('第 %i 次写入只完成 %i 字节后 %s，重跑保留所有独立内容', (nth, bytes, fault) => {
  const before = targets.map(read);
  const after = before.map(text => text.replace(rule, edited));
  const oldReceipt = read(receipt);
  write(source, edited + '\n');
  // Only the child doing the real sync sees the interrupted write.
  write('interrupt.cjs', `
    const fs = require('node:fs');
    const write = fs.writeFileSync;
    let count = 0;
    fs.writeFileSync = (file, data, ...options) => {
      if (++count !== ${nth}) return write(file, data, ...options);
      write(file, Buffer.from(data).subarray(0, ${bytes}), ...options);
      if ('${fault}' === 'exit') process.exit(86);
      if ('${fault}' === 'throw') throw Error('simulated write failure');
    };
    require('node:module').syncBuiltinESMExports();
  `);
  const paths = () => readdirSync(root, { recursive: true }).sort();
  const originalPaths = paths();
  const result = spawnSync(process.execPath, ['--require', join(root, 'interrupt.cjs'), join(root, script), '--sync'],
    { encoding: 'utf8' });
  if (fault === 'exit') expect(result.status).toBe(86);
  else {
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(fault === 'throw' ? 'simulated write failure' : '临时文件写入不完整');
    expect(paths()).toEqual(originalPaths);
  }
  expect(read(receipt)).toBe(oldReceipt);
  expect(targets.map(read)).toEqual(before.map((text, i) => i < nth - 1 ? after[i] : text));
  expect(() => run('--check')).toThrow('--sync');
  run('--sync');
  run('--check');
  expect(targets.map(read)).toEqual(after);
  write(source, rule + '\n');
  run('--sync');
  expect(targets.map(read)).toEqual(before);
  expect(read(receipt)).toBe(oldReceipt);
});

it.each([
  ['缺行', ''],
  ['重复', rule + '\n' + rule],
  ['新旧行并存', rule + '\n' + edited],
  ['意外改字', rule + '！'],
  ['后继位置不唯一', rule + '\nset npc[id].affinityChange'],
  ['原文被挪走', rule + '\n其他段落'],
])('最后一份输出%s，写入前停止且不动其他模块', (_, replacement) => {
  write(source, edited + '\n');
  const file = targets[7];
  write(file, read(file).replace(rule, replacement));
  const before = snapshot();
  for (const mode of ['--check', '--sync']) {
    expect(() => run(mode)).toThrow(file);
    expect(snapshot()).toEqual(before);
  }
});
