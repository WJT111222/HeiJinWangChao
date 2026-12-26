import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

const script = 'scripts/sync-command-catalog-fragment.mjs';
const templates = 'scripts/prompt-fragments/planning';
const params = templates + '/modes.json';
const outputs = ['opening', 'regular'].flatMap(turn =>
  ['prompts/planning', 'src/prompts/adventurePlanning'].map(dir => `${dir}/${turn}.md`));
const original = outputs.map(path => readFileSync(path, 'utf8'));
let root: string;
const read = (file: string) => readFileSync(join(root, file), 'utf8');
const write = (file: string, value: string) => writeFileSync(join(root, file), value);
const snapshot = () => outputs.map(read);
const run = (mode: string) => execFileSync(process.execPath, [join(root, script), '--planning', mode],
  { encoding: 'utf8', stdio: 'pipe' });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'story-planning-'));
  for (const file of [script, templates, ...outputs]) cpSync(file, join(root, file), { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('四个产物与仓库完整稿一致，全部移除后可从来源重建，连续同步无漂移', () => {
  run('--check');
  const list = run('--list');
  for (const path of outputs) {
    expect(list).toContain(path);
    rmSync(join(root, path));
  }
  expect(() => run('--check')).toThrow('--sync');
  expect(run('--sync')).toContain('写入 4 个文件');
  for (let i = 0; i < 3; i++) {
    expect(run('--sync')).toContain('写入 0 个文件');
    expect(snapshot()).toEqual(original);
    run('--check');
  }
});

it.each([['opening', 'A01', 0], ['regular', 'A02', 2]] as const)(
  '%s 共用正文和模式参数互不覆盖，检查只读，恢复后四份原文完全相同', (turn, id, start) => {
    const source = `${templates}/${turn}.md`;
    const template = read(source);
    const modes = read(params);
    const prefix = '独立共用段落\n\n';
    write(source, prefix + template);
    expect(() => run('--check')).toThrow('--sync');
    expect(snapshot()).toEqual(original);
    expect(run('--sync')).toContain('写入 2 个文件');
    expect(snapshot()).toEqual(original.map((text, i) => i === start || i === start + 1 ? prefix + text : text));
    write(source, template);
    run('--sync');
    for (const [index, kind] of ['exploration', 'adventure'].entries()) {
      const rules = JSON.parse(modes);
      const from = rules[id][kind];
      rules[id][kind] = '模式独有 $&';
      write(params, JSON.stringify(rules));
      expect(run('--sync')).toContain('写入 1 个文件');
      expect(snapshot()).toEqual(original.map((text, i) => i === start + index
        ? text.replace(from, () => rules[id][kind]) : text));
      write(params, modes);
      run('--sync');
      expect(snapshot()).toEqual(original);
    }
  });

it('第二个模板缺槽、重复或参数空白时，不会部分覆盖第一个模板的产物', () => {
  const source = templates + '/regular.md';
  const template = read(source);
  const first = templates + '/opening.md';
  write(first, '待同步\n' + read(first));
  for (const value of ['', '[[A02]][[A02]]', '[[A01]]']) {
    write(source, template.replace('[[A02]]', value));
    expect(() => run('--sync')).toThrow('插槽');
    expect(snapshot()).toEqual(original);
  }
  write(source, template);
  const rules = JSON.parse(read(params));
  rules.A02.adventure = ' \t　';
  write(params, JSON.stringify(rules));
  expect(() => run('--sync')).toThrow('A02.adventure');
  expect(snapshot()).toEqual(original);
});

it('同目录临时文件短写保留正式稿，重新展开可恢复且不依赖产物内容', () => {
  const source = templates + '/opening.md';
  write(source, '新段落\n' + read(source));
  write('short-write.cjs', `
    const fs = require('node:fs');
    const write = fs.writeFileSync;
    let n = 0;
    fs.writeFileSync = (fd, data) => write(fd, ++n === 2 ? data.slice(0, 8) : data);
    require('node:module').syncBuiltinESMExports();
  `);
  const result = spawnSync(process.execPath, ['--require', join(root, 'short-write.cjs'),
    join(root, script), '--planning', '--sync'], { encoding: 'utf8' });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('临时文件写入不完整');
  expect(snapshot()).toEqual(['新段落\n' + original[0], ...original.slice(1)]);
  expect(() => run('--check')).toThrow('--sync');
  run('--sync');
  expect(snapshot()).toEqual(original.map((text, i) => i < 2 ? '新段落\n' + text : text));
  write(outputs[0], '误改成品');
  expect(() => run('--check')).toThrow('--sync');
  run('--sync');
  expect(read(outputs[0])).toBe('新段落\n' + original[0]);
});
