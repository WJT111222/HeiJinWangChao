import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

const script = 'scripts/sync-command-catalog-fragment.mjs';
const sources = 'scripts/prompt-fragments/stages';
const modes = sources + '/modes.json';
const names = ['opening/entities', 'regular/entities', 'opening/world'];
const outputs = names.flatMap(name =>
  ['prompts/stages', 'src/prompts/adventureStages'].map(dir => `${dir}/${name}.md`));
const untouched = ['prompts/stages/regular/world.md', ...['opening', 'regular'].flatMap(turn =>
  ['prompts/planning', 'src/prompts/adventurePlanning'].map(dir => `${dir}/${turn}.md`))];
const original = outputs.map(path => readFileSync(path, 'utf8'));
let root: string;
const read = (file: string) => readFileSync(join(root, file), 'utf8');
const write = (file: string, text: string) => writeFileSync(join(root, file), text);
const run = (mode: string) => execFileSync(process.execPath, [join(root, script), '--stages', mode],
  { encoding: 'utf8', stdio: 'pipe' });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'adventure-stages-'));
  for (const file of [script, sources, ...outputs, ...untouched]) cpSync(file, join(root, file), { recursive: true });
});
afterEach(() => {
  try {
    for (const file of untouched) expect(read(file)).toBe(readFileSync(file, 'utf8'));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it('六稿均可重建，连续同步幂等，列出和检查均不修复被改写的成品', () => {
  run('--check');
  for (const file of outputs) rmSync(join(root, file));
  expect(() => run('--check')).toThrow('--sync');
  expect(run('--sync')).toContain('写入 6 个文件');
  for (let i = 0; i < 3; i++) {
    expect(run('--sync')).toContain('写入 0 个文件');
    expect(outputs.map(read)).toEqual(original);
  }
  write(outputs[3], '误改');
  const list = run('--list');
  for (const file of outputs) expect(list).toContain(file);
  expect(() => run('--check')).toThrow(outputs[3]);
  expect(read(outputs[3])).toBe('误改');
  expect(run('--sync')).toContain('写入 1 个文件');
  expect(outputs.map(read)).toEqual(original);
});

it.each(names)('%s 只同步同一模板的两稿，完整保留空白和原有段落', name => {
  const source = `${sources}/${name}.md`;
  const prefix = ' 共用说明 \n\n';
  write(source, prefix + read(source));
  expect(() => run('--check')).toThrow('--sync');
  expect(outputs.map(read)).toEqual(original);
  expect(run('--sync')).toContain('写入 2 个文件');
  expect(outputs.map(read)).toEqual(original.map((text, i) =>
    outputs[i].endsWith('/' + name + '.md') ? prefix + text : text));
});

it.each([['A03', [0, 2]], ['A04', [0]], ['A07', [4]], ['A08', [4]], ['A09', [4]]] as const)(
  '%s 双模式独立展开到指定位置，可从单源还原', (id, targets) => {
    const source = read(modes);
    for (const [offset, kind] of ['exploration', 'adventure'].entries()) {
      const rules = JSON.parse(source);
      const old = rules[id][kind];
      rules[id][kind] = '新规则 $&';
      write(modes, JSON.stringify(rules));
      expect(run('--sync')).toContain(`写入 ${targets.length} 个文件`);
      expect(outputs.map(read)).toEqual(original.map((text, i) => targets.some(n => i === n + offset)
        ? text.replace(old, () => rules[id][kind]) : text));
      write(modes, source);
      run('--sync');
      expect(outputs.map(read)).toEqual(original);
    }
  });

it('末份来源丢失、纯空白、乱序、重复、缺槽或参数为空均不部分写入', () => {
  const first = sources + '/opening/entities.md';
  write(first, '待同步\n' + read(first));
  const last = sources + '/opening/world.md';
  const source = read(last);
  rmSync(join(root, last));
  expect(() => run('--sync')).toThrow(last);
  for (const text of [' \t　', source.replace('[[A09]]', ''), source + '[[A09]]',
    source.replace('[[A07]]', '#swap#').replace('[[A08]]', '[[A07]]').replace('#swap#', '[[A08]]')]) {
    write(last, text);
    expect(() => run('--sync')).toThrow('插槽');
  }
  write(last, source);
  const rules = JSON.parse(read(modes));
  rules.A09.adventure = ' \t　';
  write(modes, JSON.stringify(rules));
  expect(() => run('--sync')).toThrow('A09.adventure');
  expect(outputs.map(read)).toEqual(original);
});

it.each(outputs)('%s 写入中断时正式稿完整，可安全重跑', file => {
  for (const name of names) {
    const source = `${sources}/${name}.md`;
    write(source, '新增\n' + read(source));
  }
  const index = outputs.indexOf(file);
  write('interrupt.cjs', `
    const fs = require('node:fs');
    const write = fs.writeFileSync;
    let n = 0;
    fs.writeFileSync = (fd, text) => {
      if (n++ !== ${index}) return write(fd, text);
      write(fd, text.slice(0, 8));
      if (process.env.SHORT_WRITE !== '1') process.exit(86);
    };
    require('node:module').syncBuiltinESMExports();
  `);
  const args = ['--require', join(root, 'interrupt.cjs'), join(root, script), '--stages', '--sync'];
  const partial = spawnSync(process.execPath, args, { env: { ...process.env, SHORT_WRITE: '1' }, encoding: 'utf8' });
  expect(partial.status).toBe(1);
  expect(partial.stderr).toContain('临时文件写入不完整');
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' });
  expect(files.filter(path => path.endsWith('.tmp'))).toEqual([]);
  const interrupted = original.map((text, i) => i < index ? '新增\n' + text : text);
  expect(outputs.map(read)).toEqual(interrupted);
  outputs.forEach((path, i) => write(path, original[i]));
  expect(spawnSync(process.execPath, args, { env: { ...process.env, SHORT_WRITE: '0' } }).status).toBe(86);
  expect(outputs.map(read)).toEqual(interrupted);
  expect(() => run('--check')).toThrow('--sync');
  run('--sync');
  run('--check');
  expect(outputs.map(read)).toEqual(original.map(text => '新增\n' + text));
});
