import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

const script = 'scripts/sync-command-catalog-fragment.mjs';
const fragments = 'scripts/prompt-fragments';
const source = fragments + '/variables';
const modes = source + '/modes.json';
const catalog = fragments + '/command-catalog.md';
const receipt = fragments + '/command-catalog.sha256';
const defaults = 'prompts/variableGroups';
const adventure = 'src/prompts/adventureVariables';
const dirs = { exploration: defaults, adventure };
const targets = {
  A10: ['org_gang/init', 'org_government/init', 'org_civil/init', 'org_business/init'],
  A11: ['npc_ordinary/init', 'npc_special/init', 'items/init'],
  A12: ['protagonist/update', 'npc_ordinary/update', 'npc_special/update', 'items/update', 'economy/update'],
};
const names = Object.values(targets).flat();
const outputs = names.flatMap(name => Object.values(dirs).map(dir => `${dir}/${name}.md`));
const standalone = defaults + '/protagonist/init.md';
const managed = [standalone, ...outputs, receipt];
const original = (file: string) => readFileSync(file, 'utf8');
const rule = original(catalog).slice(0, -1);
const next = '新' + rule.slice(1);
const untouched = [
  fragments + '/offscene.sha256', fragments + '/offscene.md', fragments + '/faction-rule.md',
  defaults + '/npc_ordinary/offscreen.md', defaults + '/org_gang/update.md', 'prompts/stages/regular/world.md',
  ...['opening', 'regular'].flatMap(name => [`prompts/planning/${name}.md`, `src/prompts/adventurePlanning/${name}.md`]),
  ...['opening/entities', 'regular/entities', 'opening/world'].flatMap(name =>
    [`prompts/stages/${name}.md`, `src/prompts/adventureStages/${name}.md`]),
];

let root: string;
const path = (file: string) => join(root, file);
const read = (file: string) => readFileSync(path(file), 'utf8');
const write = (file: string, data: string) => writeFileSync(path(file), data);
const run = (mode: string, group = true) => execFileSync(process.execPath,
  [path(script), ...(group ? ['--variables'] : []), mode], { encoding: 'utf8', stdio: 'pipe' });
const snapshot = () => managed.map(file => [read(file), statSync(path(file)).mtimeMs]);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'adventure-variables-'));
  for (const file of [script, source, catalog, ...managed, ...untouched])
    cpSync(file, path(file), { recursive: true });
});
afterEach(() => {
  try {
    expect(untouched.map(read)).toEqual(untouched.map(original));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('只读清单与检查，成品全部删除后重建，重复三次不写盘，漂移修复保留权限', () => {
  const before = snapshot();
  const list = run('--list');
  for (const file of outputs) expect(list).toContain('→ ' + file + '\n');
  run('--check');
  expect(snapshot()).toEqual(before);
  rmSync(path(adventure), { recursive: true });
  for (const name of names) rmSync(path(`${defaults}/${name}.md`));
  expect(() => run('--check')).toThrow('--sync');
  expect(run('--sync')).toContain('写入 24 个文件');
  expect(managed.map(read)).toEqual(managed.map(original));
  const rebuilt = snapshot();
  for (let i = 0; i < 3; i++) expect(run('--sync')).toContain('写入 0 个文件');
  expect(snapshot()).toEqual(rebuilt);
  const file = outputs[7];
  write(file, '漂移');
  chmodSync(path(file), 0o640);
  expect(() => run('--check')).toThrow(file);
  expect(read(file)).toBe('漂移');
  expect(run('--sync')).toContain('写入 1 个文件');
  expect(statSync(path(file)).mode & 0o777).toBe(0o640);
  expect(managed.map(read)).toEqual(managed.map(original));
});

it('一份共同正文只影响这一对成品，保留混合换行和独立内容', () => {
  const name = targets.A11[0];
  const file = `${source}/${name}.md`;
  const prefix = '保留独立修改 \t\r\n\n';
  write(file, prefix + read(file));
  expect(run('--sync')).toContain('写入 2 个文件');
  for (const output of managed)
    expect(read(output)).toBe((output.endsWith('/' + name + '.md') ? prefix : '') + original(output));
});

for (const [id, group] of Object.entries(targets)) for (const [kind, dir] of Object.entries(dirs)) {
  it(`${id} ${kind} 仅影响 ${group.length} 份成品`, () => {
    const variants = JSON.parse(read(modes));
    const from = variants[id][kind];
    variants[id][kind] = '新' + from;
    write(modes, JSON.stringify(variants));
    expect(run('--sync')).toContain(`写入 ${group.length} 个文件`);
    const affected = group.map(name => `${dir}/${name}.md`);
    for (const file of managed) expect(read(file)).toBe(affected.includes(file)
      ? original(file).replace(from, '新' + from) : original(file));
  });
}

it('只同步 L002 时不覆盖任一版的局部编辑，变量组模板不保留共享行副本', () => {
  const shared = names.filter(name => read(`${source}/${name}.md`).includes('[[L002]]'));
  expect(shared).toHaveLength(7);
  for (const name of names) expect(read(`${source}/${name}.md`)).not.toContain(rule);
  const files = [standalone, ...outputs];
  for (const file of files) write(file, '独立内容\r\n' + read(file));
  write(catalog, next + '\n');
  expect(run('--sync', false)).toContain('写入 16 个文件');
  for (const file of files) expect(read(file)).toBe('独立内容\r\n' + original(file).replace(rule, next));
  run('--check', false);
  expect(() => run('--check')).toThrow('--sync');
});

it('L002 与模式参数同时变化，两种同步顺序逐字节一致，可通过任一路径收尾', () => {
  const variants = JSON.parse(read(modes));
  const from = variants.A11.adventure;
  variants.A11.adventure = '新' + from;
  const catalogFirst = [false, true];
  let previous: string[] | undefined;
  for (const order of [catalogFirst, [true, false]]) {
    write(catalog, next + '\n');
    write(modes, JSON.stringify(variants));
    for (const group of order) run('--sync', group);
    for (const group of order) run('--check', group);
    for (const file of [standalone, ...outputs])
      expect(read(file)).toBe(original(file).replace(rule, next).replace(from, '新' + from));
    if (previous) expect(managed.map(read)).toEqual(previous);
    previous = managed.map(read);
    write(catalog, original(catalog));
    write(modes, original(modes));
    run('--sync');
    run('--check', false);
    expect(managed.map(read)).toEqual(managed.map(original));
  }
});

it('缺失、纯空白、插槽错误、新旧共享行并存或末项参数损坏均不提前写入', () => {
  const before = snapshot();
  write(catalog, next + '\n');
  const last = source + '/economy/update.md';
  rmSync(path(last));
  expect(() => run('--sync')).toThrow(last);
  for (const invalid of [' \t　', '[[A12]][[A12]]', original(last).replace('[[A12]]', '[[A11]]'), '无槽位']) {
    write(last, invalid);
    expect(() => run('--sync')).toThrow('插槽');
    expect(snapshot()).toEqual(before);
  }
  write(last, original(last));
  const shared = source + '/items/update.md';
  write(shared, rule + '\n' + original(shared));
  expect(() => run('--sync')).toThrow('重复');
  write(shared, original(shared));
  const variants = JSON.parse(read(modes));
  variants.A12.adventure = '\t　';
  write(modes, JSON.stringify(variants));
  expect(() => run('--sync')).toThrow('A12.adventure');
  write(modes, original(modes));
  write(catalog, '　\n');
  expect(() => run('--sync')).toThrow(catalog);
  expect(snapshot()).toEqual(before);
});

it.each(['short', 'throw', 'exit'])('模拟 %s，正式文件只有完整新旧两版，摘要最后推进', fault => {
  for (const name of names) {
    const file = `${source}/${name}.md`;
    write(file, '共同修改\n' + read(file));
  }
  write(catalog, next + '\n');
  write('interrupt.cjs', `
    const fs = require('node:fs');
    const write = fs.writeFileSync;
    let n = 0;
    fs.writeFileSync = (fd, text) => {
      if (++n !== Number(process.env.INTERRUPT)) return write(fd, text);
      write(fd, text.slice(0, 4));
      if ('${fault}' === 'exit') process.exit(86);
      if ('${fault}' === 'throw') throw Error('写入异常');
    };
    require('node:module').syncBuiltinESMExports();
  `);
  for (const nth of [10, 11, managed.length]) {
    for (const file of managed) write(file, original(file));
    const result = spawnSync(process.execPath, ['--require', path('interrupt.cjs'), path(script), '--variables', '--sync'],
      { encoding: 'utf8', env: { ...process.env, INTERRUPT: String(nth) } });
    expect(result.status).toBe(fault === 'exit' ? 86 : 1);
    if (fault !== 'exit') {
      expect(result.stderr).toContain(fault === 'throw' ? '写入异常' : '临时文件写入不完整');
      expect(readdirSync(root, { recursive: true }).filter(file => String(file).endsWith('.tmp'))).toEqual([]);
    }
    expect(read(receipt)).toBe(original(receipt));
    const after = [standalone, ...outputs].map(file =>
      (file === standalone ? '' : '共同修改\n') + original(file).replace(rule, next));
    expect([standalone, ...outputs].map(read)).toEqual(after.map((text, i) => i < nth - 1 ? text : original(managed[i])));
    expect(() => run('--check')).toThrow('--sync');
    run('--sync');
    run('--check', false);
    run('--check');
    expect([standalone, ...outputs].map(read)).toEqual(after);
  }
});
