import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, readdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { promptManifest } from '../prompts/manifest';

const script = 'scripts/sync-command-catalog-fragment.mjs';
const source = 'scripts/prompt-fragments/offscene.md';
const receipt = 'scripts/prompt-fragments/offscene.sha256';
const catalog = 'scripts/prompt-fragments/command-catalog.md';
const catalogReceipt = 'scripts/prompt-fragments/command-catalog.sha256';
const modules = promptManifest.modules.filter(m => /^variableGroups\.\w+\.(offscreen|init\.world)$/u.test(m.id));
const targets = modules.map(m => 'prompts/' + m.path);
const files = readdirSync('prompts', { recursive: true, withFileTypes: true }).filter(f => f.isFile())
  .map(f => join(f.parentPath, f.name).replaceAll('\\', '/'));
const rule = readFileSync(source, 'utf8').slice(0, -1);
const edited = (rule[0] === '共' ? '同' : '共') + rule.slice(1);
let root: string;
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const write = (path: string, value: string) => writeFileSync(join(root, path), value);
const run = (mode: string, world = true) => execFileSync(process.execPath,
  [join(root, script), ...(world ? ['--offscene'] : []), mode], { encoding: 'utf8', stdio: 'pipe' });
const snapshot = () => [...files, source, receipt, catalog, catalogReceipt].map(read);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'l001-'));
  for (const path of ['prompts', 'scripts/prompt-fragments', 'src/prompts/adventureVariables', script])
    cpSync(path, join(root, path), { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('L001 清单对应十三个注册模块，检查与三轮同步零写入', () => {
  const before = snapshot();
  const list = run('--list');
  expect(list).toContain(rule);
  expect(modules).toHaveLength(13);
  modules.forEach(({ id }, i) => {
    expect(list).toContain(`${id}  ${targets[i]}:`);
    expect(read(targets[i]).split(rule)).toHaveLength(2);
  });
  run('--check');
  for (let i = 0; i < 3; i++) expect(run('--sync')).toContain('写入 0 个文件');
  expect(snapshot()).toEqual(before);
});

it('只改源中一个字，保留独立改动、相对位置、混合换行、BOM 和文件尾', () => {
  const path = targets[0];
  write(path, '\uFEFF独立段落\n\n' + read(path).replace(rule, '\n' + rule + '\r').slice(0, -1) + '\n后记');
  const before = snapshot();
  write(source, edited + '\n');
  const pending = snapshot();
  expect(() => run('--check')).toThrow('--sync');
  expect(snapshot()).toEqual(pending);
  expect(run('--sync')).toContain('写入 14 个文件');
  files.forEach((file, i) => {
    expect(read(file), file).toBe(targets.includes(file) ? before[i].replace(rule, edited) : before[i]);
  });
  run('--check');
  write(source, rule + '\n');
  run('--sync');
  expect(snapshot()).toEqual(before);
});

it('L001 与 L002 独立检查，任一同步顺序均逐字节一致且可还原', () => {
  const original = snapshot();
  const other = read(catalog);
  const changed = (other[0] === '只' ? '仅' : '只') + other.slice(1);
  function expand(first: boolean) {
    write(source, edited + '\n');
    write(catalog, changed);
    run('--sync', first);
    run('--check', first);
    expect(() => run('--check', !first)).toThrow('--sync');
    files.forEach((file, i) => expect(read(file), file).toBe(first
      ? original[i].replace(rule, edited) : original[i].replace(other, changed)));
    run('--sync', !first);
    run('--check', true);
    run('--check', false);
    const both = snapshot();
    files.forEach((file, i) => expect(both[i], file).toBe(original[i].replace(rule, edited).replace(other, changed)));
    write(source, rule + '\n');
    write(catalog, other);
    run('--sync', !first);
    run('--sync', first);
    expect(snapshot()).toEqual(original);
    return both;
  }
  expect(expand(true)).toEqual(expand(false));
});

it.each(['  ', '\t', '\u3000', ' \t\u3000'])('L001 拒绝纯空白 %j', blank => {
  write(source, blank + '\n');
  const before = snapshot();
  for (const mode of ['--list', '--check', '--sync']) expect(() => run(mode)).toThrow(source);
  expect(snapshot()).toEqual(before);
});

it.each([
  ['缺失', ''], ['重复', rule + '\n' + rule], ['新旧并存', rule + '\n' + edited],
  ['漂移', rule + '！'], ['错位', '其他段落\n' + rule], ['前置段重复', '适用指令：\n' + rule],
])('L001 最后一个位置%s，预检阻止部分更新', (_, replacement) => {
  const file = targets.at(-1)!;
  write(source, edited + '\n');
  write(file, read(file).replace(rule, replacement));
  const before = snapshot();
  for (const mode of ['--check', '--sync']) expect(() => run(mode)).toThrow(file);
  expect(snapshot()).toEqual(before);
});

it.each([...targets, receipt])('写入 %s 一半时强制退出，重跑可完整恢复', file => {
  const before = snapshot();
  write(source, edited + '\n');
  // Interrupt the real child CLI, including when writing the last receipt.
  write('interrupt.cjs', `
    const fs = require('node:fs');
    const write = fs.writeFileSync;
    let n = 0;
    fs.writeFileSync = (fd, text, ...opts) => {
      if (++n !== ${[...targets, receipt].indexOf(file) + 1}) return write(fd, text, ...opts);
      const bytes = Buffer.from(text);
      write(fd, bytes.subarray(0, Math.floor(bytes.length / 2)), ...opts);
      process.exit(86);
    };
    require('node:module').syncBuiltinESMExports();
  `);
  const result = spawnSync(process.execPath,
    ['--require', join(root, 'interrupt.cjs'), join(root, script), '--offscene', '--sync']);
  expect(result.status).toBe(86);
  const index = [...targets, receipt].indexOf(file);
  expect(read(receipt)).toBe(readFileSync(receipt, 'utf8'));
  targets.forEach((path, i) => expect(read(path)).toBe(readFileSync(path, 'utf8').replace(rule, i < index ? edited : rule)));
  expect(() => run('--check')).toThrow('--sync');
  run('--sync');
  run('--check');
  targets.forEach(path => expect(read(path)).toBe(readFileSync(path, 'utf8').replace(rule, edited)));
  write(source, rule + '\n');
  run('--sync');
  expect(snapshot()).toEqual(before);
});
