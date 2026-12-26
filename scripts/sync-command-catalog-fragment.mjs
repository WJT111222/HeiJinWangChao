import { createHash, randomUUID } from 'node:crypto';
import {
  accessSync, closeSync, constants, fchmodSync, fsyncSync, openSync, readFileSync,
  realpathSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { URL } from 'node:url';
import { TextDecoder } from 'node:util';

// L002. The next nonblank line identifies the slot, even after unrelated edits.
const catalog = {
  protagonist: 'push protagonist.skills',
  items: 'set items[id].quantity',
  npc_ordinary: 'set npc[id].affinityChange',
  npc_special: 'set npc[id].affinityChange',
};
// L001. World uses a separate opening module for each organization.
const world = ['protagonist', 'npc_ordinary', 'npc_special', 'items', 'economy',
  'org_gang', 'org_government', 'org_civil', 'org_business'];
const args = process.argv.slice(2);
const offscene = args[0] === '--offscene';
if (offscene) args.shift();
const group = offscene ? 'L001' : 'L002';
const slots = offscene
  ? world.map(domain => ({ domain, parts: domain.startsWith('org_') ? ['init_world', 'offscreen'] : ['offscreen'],
    anchor: '适用指令：' }))
  : Object.entries(catalog).map(([domain, anchor]) => ({ domain, parts: ['init', 'update'], anchor }));
const stem = offscene ? 'offscene' : 'command-catalog';
const source = `scripts/prompt-fragments/${stem}.md`;
const receipt = `scripts/prompt-fragments/${stem}.sha256`;
const root = realpathSync(new URL('../', import.meta.url));
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const sha = text => createHash('sha256').update(text).digest('hex');

function read(file) {
  const path = join(root, file);
  if (realpathSync(path) !== path) throw Error(`${file} 不能是链接`);
  return utf8.decode(readFileSync(path));
}

// Keep the old module (or receipt) intact until its complete replacement is ready.
function replaceFile(path, content) {
  const temp = `${path}.${randomUUID()}.tmp`;
  const fd = openSync(temp, 'wx', 0o600);
  try {
    try {
      writeFileSync(fd, content);
      fchmodSync(fd, statSync(path).mode & 0o777);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    if (readFileSync(temp, 'utf8') !== content) throw Error(`${path} 临时文件写入不完整`);
    renameSync(temp, path);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

function run(mode) {
  if (args.length !== 1 || !['--list', '--check', '--sync'].includes(mode))
    throw Error('用法：node scripts/sync-command-catalog-fragment.mjs [--offscene] --list | --check | --sync');
  const text = read(source);
  if (!text.trim() || !/^[^\r\n\uFEFF]+\n$/u.test(text))
    throw Error(`${source} 应是一行非空白 UTF-8 原文，以 LF 结束`);
  const rule = text.slice(0, -1);
  const last = read(receipt);
  if (!/^[a-f0-9]{64}\n$/u.test(last)) throw Error(`${receipt} 同步摘要损坏`);
  const next = sha(rule) + '\n';
  const changes = new Map();
  if (mode === '--list') process.stdout.write(`${group}  ${source}\n${text}`);

  // Accept only the last expansion or the new source (also safe after an interrupted sync).
  for (const { domain, parts, anchor } of slots) {
    for (const part of parts) {
      const file = `prompts/variableGroups/${domain}/${part}.md`;
      const rows = read(file).split('\n');
      const lines = rows.map(row => row.replace(/\r$/u, ''));
      const matches = lines.flatMap((line, i) => line === rule || sha(line) + '\n' === last ? [i] : []);
      const [index] = matches;
      const isAnchor = line => offscene ? line.startsWith(anchor) : line.includes(anchor);
      const anchors = lines.flatMap((line, i) => isAnchor(line) ? [i] : []);
      const neighbor = offscene
        ? lines.findLastIndex((line, i) => i < index && line.trim())
        : lines.findIndex((line, i) => i > index && line.trim());
      if (matches.length !== 1 || anchors.length !== 1 || neighbor !== anchors[0] || isAnchor(rule))
        throw Error(`${file} 共享行或${offscene ? '前置' : '后继'}位置缺失、重复或漂移，未写入`);
      if (mode === '--list')
        process.stdout.write(`variableGroups.${domain}.${part.replace('_', '.')}  ${file}:${index + 1}\n`);
      if (lines[index] !== rule) {
        rows[index] = rule + (rows[index].endsWith('\r') ? '\r' : '');
        changes.set(file, rows.join('\n'));
      }
    }
  }
  if (last !== next) changes.set(receipt, next);
  if (mode === '--list') return;
  if (mode === '--check' && changes.size)
    throw Error(`请执行 ${offscene ? '--offscene ' : ''}--sync 同步 ${group}\n${[...changes.keys()].join('\n')}`);
  for (const file of changes.keys()) accessSync(join(root, file), constants.W_OK);
  for (const [file, content] of changes) replaceFile(join(root, file), content);
  process.stdout.write(`${group} ${offscene ? '十三' : '八'}处一致，写入 ${changes.size} 个文件（含同步摘要）。\n`);
}

try {
  run(args[0]);
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
