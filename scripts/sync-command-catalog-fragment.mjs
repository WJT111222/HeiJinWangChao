import { createHash, randomUUID } from 'node:crypto';
import {
  accessSync, closeSync, constants, fchmodSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync,
  realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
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
const planning = args[0] === '--planning';
const stages = args[0] === '--stages';
const variables = args[0] === '--variables';
const shared = args[0] === '--shared';
if (offscene || planning || stages || variables || shared) args.shift();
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
function replaceFile(path, content, permissions) {
  const temp = `${path}.${randomUUID()}.tmp`;
  const fd = openSync(temp, 'wx', 0o600);
  try {
    try {
      writeFileSync(fd, content);
      fchmodSync(fd, permissions);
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

const variableTemplates = [
  ['org_gang/init', ['A10']],
  ['org_government/init', ['A10']],
  ['org_civil/init', ['A10']],
  ['org_business/init', ['A10']],
  ['npc_ordinary/init', ['A11', 'L002']],
  ['npc_special/init', ['A11', 'L002']],
  ['items/init', ['A11', 'L002']],
  ['protagonist/update', ['A12', 'L002']],
  ['npc_ordinary/update', ['A12', 'L002']],
  ['npc_special/update', ['A12', 'L002']],
  ['items/update', ['A12', 'L002']],
  ['economy/update', ['A12']],
];
const adventureVariables = 'src/prompts/adventureVariables';
const paired = new Set(variableTemplates.filter(([, ids]) => ids.includes('L002')).map(([name]) => name));

// Each template owns both complete outputs. Slots are ordered and may share a rule across modules.
const versions = {
  planning: { adventure: 'src/prompts/adventurePlanning', templates: [['opening', ['A01']], ['regular', ['A02']]] },
  stages: { adventure: 'src/prompts/adventureStages', templates: [
    ['opening/entities', ['A03', 'A04']],
    ['regular/entities', ['A03']],
    ['opening/world', ['A07', 'A08', 'A09']],
  ] },
  variables: { adventure: adventureVariables, templates: variableTemplates },
  shared: { adventure: 'src/prompts/adventureShared', templates: [
    ['01_agency', ['A13']],
    ['04_state_authority', ['A05', 'A15']],
    ['entity_output', ['A06', 'A14']],
  ] },
};

function planVersions(mode, changes, catalogRule, last) {
  const group = shared ? 'shared' : variables ? 'variables' : stages ? 'stages' : 'planning';
  const folder = `scripts/prompt-fragments/${group}`;
  const { adventure, templates } = versions[group];
  const variants = JSON.parse(read(`${folder}/modes.json`));
  const defaults = variables ? 'prompts/variableGroups' : `prompts/${group}`;
  for (const [name, ids] of templates) {
    const source = `${folder}/${name}.md`;
    const parts = read(source).split(/\[\[(A\d+|L002)\]\]/u);
    if (parts.length !== ids.length * 2 + 1 || ids.some((id, i) => parts[2 * i + 1] !== id)
      || parts.some(part => !part.trim() || part.includes('[[')))
      throw Error(`${source} 须依次各含一个插槽 ${ids.join('、')}`);
    for (const [kind, dir] of [['exploration', defaults], ['adventure', adventure]]) {
      const file = `${dir}/${name}.md`;
      const content = parts.map((part, index) => {
        if (index % 2 === 0) return part;
        if (part === 'L002') return catalogRule;
        const rule = variants[part]?.[kind];
        if (typeof rule !== 'string' || !rule.trim() || rule.includes('[['))
          throw Error(`${folder}/modes.json 中 ${part}.${kind} 无效`);
        return rule;
      }).join('');
      if (ids.includes('L002')) {
        const domain = name.split('/')[0];
        locate(file, content.split('\n'), catalog[domain], catalogRule, last);
      }
      if (mode === '--list') {
        const params = ids.map(id => id === 'L002' ? 'L002' : `${id}.${kind}`).join('、');
        process.stdout.write(`${source} + modes.json ${params} → ${file}\n`);
        continue;
      }
      if (!lstatSync(join(root, file), { throwIfNoEntry: false }) || read(file) !== content)
        changes.set(file, content);
    }
  }
}

function locate(file, rows, anchor, rule, last) {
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
  return { index, current: lines[index] };
}

function planFragment(mode, changes) {
  const text = read(source);
  if (!text.trim() || !/^[^\r\n\uFEFF]+\n$/u.test(text))
    throw Error(`${source} 应是一行非空白 UTF-8 原文，以 LF 结束`);
  const rule = text.slice(0, -1);
  const last = read(receipt);
  if (!/^[a-f0-9]{64}\n$/u.test(last)) throw Error(`${receipt} 同步摘要损坏`);
  const next = sha(rule) + '\n';
  if (mode === '--list') process.stdout.write(`${group}  ${source}\n${text}`);

  // Accept only the last expansion or the new source (also safe after an interrupted sync).
  // The catalog command edits only the shared line in both editions. Full generation
  // owns the paired files and must also advance protagonist/init before the receipt.
  function planLine(file, id, anchor) {
    const rows = read(file).split('\n');
    const { index, current } = locate(file, rows, anchor, rule, last);
    if (mode === '--list') process.stdout.write(`${id}  ${file}:${index + 1}\n`);
    if (current !== rule) {
      rows[index] = rule + (rows[index].endsWith('\r') ? '\r' : '');
      changes.set(file, rows.join('\n'));
    }
  }
  for (const { domain, parts, anchor } of slots) {
    for (const part of parts) {
      const name = `${domain}/${part}`;
      if (variables && paired.has(name)) continue;
      planLine(`prompts/variableGroups/${name}.md`, `variableGroups.${domain}.${part.replace('_', '.')}`, anchor);
    }
  }
  if (variables) planVersions(mode, changes, rule, last);
  else if (!offscene) {
    for (const name of paired) {
      const [domain, part] = name.split('/');
      planLine(`${adventureVariables}/${name}.md`, `variableGroups.${domain}.${part} (冒险)`, catalog[domain]);
    }
  }
  if (last !== next) changes.set(receipt, next);
}

function run(mode) {
  if (args.length !== 1 || !['--list', '--check', '--sync'].includes(mode))
    throw Error('用法：node scripts/sync-command-catalog-fragment.mjs [--offscene | --planning | --stages | --variables | --shared] --list | --check | --sync');
  const changes = new Map();
  if (planning || stages || shared) planVersions(mode, changes);
  else planFragment(mode, changes);
  if (mode === '--list') return;
  const label = shared ? 'A05/A06/A13–A15 六份共享协议稿'
    : variables ? 'A10–A12 二十四份变量稿及 L002' : stages ? 'A03/A04/A07–A09 六份阶段稿'
    : planning ? 'A01/A02 四份正文规划' : offscene ? 'L001 十三处' : 'L002 八处及七份冒险稿';
  if (mode === '--check' && changes.size)
    throw Error(`请执行 ${process.argv.slice(2, -1).join(' ')} --sync 同步 ${label}\n${[...changes.keys()].join('\n')}`);
  const permissions = new Map();
  for (const file of changes.keys()) {
    const path = join(root, file);
    const existing = lstatSync(path, { throwIfNoEntry: false });
    let parent = dirname(path);
    while (!lstatSync(parent, { throwIfNoEntry: false })) parent = dirname(parent);
    if (realpathSync(parent) !== parent) throw Error(`${file} 目录不能是链接`);
    accessSync(existing ? path : parent, constants.W_OK);
    permissions.set(file, existing ? existing.mode & 0o777 : 0o644);
  }
  for (const [file, content] of changes) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    replaceFile(join(root, file), content, permissions.get(file));
  }
  process.stdout.write(`${label}一致，写入 ${changes.size} 个文件。\n`);
}

try {
  run(args[0]);
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
