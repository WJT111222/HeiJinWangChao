import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import rules from '../../scripts/prompt-fragments/shared/modes.json';

const script = 'scripts/sync-command-catalog-fragment.mjs';
const fragments = 'scripts/prompt-fragments';
const folder = fragments + '/shared';
const modes = folder + '/modes.json';
const slots = {
  '01_agency': ['A13'],
  '04_state_authority': ['A05', 'A15'],
  entity_output: ['A06', 'A14'],
} as const;
const dirs = { exploration: 'prompts/shared', adventure: 'src/prompts/adventureShared' };
const templates = Object.keys(slots).map(name => `${folder}/${name}.md`);
const files = Object.keys(slots).flatMap(name => Object.values(dirs).map(dir => `${dir}/${name}.md`));
const original = files.map(file => readFileSync(file, 'utf8'));
let root: string;
const path = (file: string) => join(root, file);
const read = (file: string) => readFileSync(path(file), 'utf8');
const write = (file: string, text: string) => writeFileSync(path(file), text);
const run = (mode: string, group = '--shared') => execFileSync(process.execPath,
  [path(script), ...group ? [group] : [], mode], { encoding: 'utf8', stdio: 'pipe' });
const snapshot = () => files.map(file => [read(file), statSync(path(file)).ino, statSync(path(file)).mtimeMs]);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'adventure-shared-'));
  for (const file of [script, folder, ...files]) cpSync(file, path(file), { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('六稿可重建，重复同步零写入，列出和检查不修改漂移稿，修复保留权限', () => {
  run('--check');
  for (const file of files) rmSync(path(file));
  expect(() => run('--check')).toThrow('--sync');
  expect(run('--sync')).toContain('写入 6 个文件');
  expect(files.map(read)).toEqual(original);
  const before = snapshot();
  for (let n = 0; n < 3; n++) expect(run('--sync')).toContain('写入 0 个文件');
  expect(snapshot()).toEqual(before);
  const file = files[5];
  write(file, '漂移');
  chmodSync(path(file), 0o640);
  const drift = snapshot();
  const listing = run('--list');
  for (const target of files) expect(listing).toContain(target);
  expect(() => run('--check')).toThrow(file);
  expect(snapshot()).toEqual(drift);
  expect(run('--sync')).toContain('写入 1 个文件');
  expect(statSync(path(file)).mode & 0o777).toBe(0o640);
  expect(files.map(read)).toEqual(original);
});

it.each(templates)('%s 的共同修改仅进入对应两稿，保留字面量和换行', file => {
  const prefix = '$& $1 $$ \\ 测试\t\r\n\n';
  write(file, prefix + read(file));
  expect(run('--sync')).toContain('写入 2 个文件');
  expect(files.map(read)).toEqual(files.map((out, i) =>
    (out.endsWith(file.slice(folder.length)) ? prefix : '') + original[i]));
});

for (const [name, ids] of Object.entries(slots)) {
  for (const kind of ['exploration', 'adventure'] as const) {
    const target = `${dirs[kind]}/${name}.md`;
    for (const keys of [...ids.map(key => [key]), ...ids.length > 1 ? [ids] : []]) {
      it(`${kind} ${keys.join('+')} 只改变 ${target} 的指定位置`, () => {
        const edited = structuredClone(rules);
        const expected = original.slice();
        const index = files.indexOf(target);
        for (const key of keys) {
          const text = edited[key][kind] += ' $& $$ $1 ' + key;
          expected[index] = expected[index].replace(rules[key][kind], () => text);
        }
        write(modes, JSON.stringify(edited));
        expect(run('--sync')).toContain('写入 1 个文件');
        expect(files.map(read)).toEqual(expected);
        if (name === '01_agency') expect(read(target).endsWith('。\n')).toBe(true);
      });
    }
  }
}

it('末项缺失、空白、重复、逆序、未完成或参数损坏均不提前写入其他稿', () => {
  const before = snapshot();
  write(templates[0], '共同修改\n' + read(templates[0]));
  const last = templates[2];
  const text = read(last);
  rmSync(path(last));
  expect(() => run('--sync')).toThrow(last);
  for (const invalid of [' \t　', text + '[[A14]]', text.replace('[[A06]]', '[[A06]'),
    text.replace('[[A06]]', '[[A05]]'), '文[[A14]]文[[A06]]文']) {
    write(last, invalid);
    expect(() => run('--sync')).toThrow('插槽');
  }
  write(last, text);
  for (const value of [' \t　', '[[A06]]', undefined]) {
    write(modes, JSON.stringify({ ...rules, A14: { ...rules.A14, adventure: value } }));
    expect(() => run('--sync')).toThrow('A14.adventure');
  }
  expect(snapshot()).toEqual(before);
});

it.each(files)('%s 短写、异常和进程中断只留下完整正式稿，重跑可恢复', file => {
  for (const template of templates) write(template, '共同修改\n' + read(template));
  const nth = files.indexOf(file) + 1;
  const updated = original.map(text => '共同修改\n' + text);
  write('interrupt.cjs', `
    const fs = require('node:fs');
    const write = fs.writeFileSync;
    let n = 0;
    fs.writeFileSync = (fd, text) => {
      if (++n !== ${nth}) return write(fd, text);
      write(fd, text.slice(0, 4));
      if (process.env.FAULT === 'exit') process.exit(86);
      if (process.env.FAULT === 'throw') throw Error('写入异常');
    };
    require('node:module').syncBuiltinESMExports();
  `);
  for (const fault of ['short', 'throw', 'exit']) {
    files.forEach((out, i) => write(out, original[i]));
    const result = spawnSync(process.execPath, ['--require', path('interrupt.cjs'), path(script), '--shared', '--sync'],
      { encoding: 'utf8', env: { ...process.env, FAULT: fault } });
    expect(result.status).toBe(fault === 'exit' ? 86 : 1);
    if (fault !== 'exit') {
      expect(result.stderr).toContain(fault === 'throw' ? '写入异常' : '临时文件写入不完整');
      expect(readdirSync(root, { recursive: true }).filter(f => String(f).endsWith('.tmp'))).toEqual([]);
    }
    expect(files.map(read)).toEqual([...updated.slice(0, nth - 1), ...original.slice(nth - 1)]);
    expect(() => run('--check')).toThrow(file);
    run('--sync');
    run('--check');
    expect(files.map(read)).toEqual(updated);
  }
});

it('六组交错同步不污染其他成品或摘要，反序同步后完整还原', () => {
  for (const dir of [fragments, 'prompts', 'src/prompts']) cpSync(dir, path(dir), { recursive: true });
  const tracked = readdirSync(root, { recursive: true }).map(String).filter(f => statSync(path(f)).isFile());
  const contents = () => tracked.map(read);
  const start = contents();
  const groups = ['', '--offscene', '--planning', '--stages', '--variables', '--shared'];
  const sources = [fragments + '/command-catalog.md', fragments + '/offscene.md',
    ...['planning', 'stages', 'variables', 'shared'].map(dir => `${fragments}/${dir}/modes.json`)];
  for (const file of sources) {
    if (file.endsWith('.md')) write(file, '改' + read(file).slice(1));
    else {
      const values = JSON.parse(read(file));
      values[Object.keys(values)[0]].adventure += '改';
      write(file, JSON.stringify(values));
    }
  }
  const changed = contents();
  const sync = (order: string[]) => { for (const group of order) run('--sync', group); };
  sync(groups);
  const forward = contents();
  for (const group of groups) run('--check', group);
  const restore = (texts: string[]) => tracked.forEach((f, i) => { if (read(f) !== texts[i]) write(f, texts[i]); });
  restore(changed);
  sync([...groups].reverse());
  expect(contents()).toEqual(forward);
  for (const file of sources) write(file, readFileSync(file, 'utf8'));
  sync(groups);
  expect(contents()).toEqual(start);
});
