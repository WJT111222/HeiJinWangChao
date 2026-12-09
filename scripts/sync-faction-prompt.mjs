import { constants } from 'node:fs';
import { access, readFile, realpath, writeFile } from 'node:fs/promises';
import { Buffer } from 'node:buffer';
import { join } from 'node:path';
import process from 'node:process';
import { URL } from 'node:url';
import { TextDecoder } from 'node:util';

const targets = ['org_business', 'org_civil', 'org_gang', 'org_government']
  .map(kind => `prompts/variableGroups/${kind}/update.md`);
const preceding = '与主角关系仍用set organizations[id].protagonistRelation={relation,reason}，未接触可为闻所未闻。';
const following = '只用TEXT_COMMAND_CATALOG，未支持的变化写<说明>，后台行动交给World。';
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const withoutCR = line => line.replace(/\r$/u, '');

function anchor(rows, matches, path) {
  const indices = rows.flatMap((row, index) => matches(withoutCR(row)) ? [index] : []);
  if (indices.length !== 1) throw new Error(`${path} 的区间锚点应唯一（实测 ${indices.length} 处）`);
  return indices[0];
}

async function synchronize(args) {
  const check = args.length === 1 && args[0] === '--check';
  if (args.length && !check) throw new Error('用法：node scripts/sync-faction-prompt.mjs [--check]');
  const root = await realpath(new URL('../', import.meta.url));
  const fragment = 'scripts/prompt-fragments/faction-rule.md';
  const [rule, end, ...extra] = decoder.decode(await readFile(join(root, fragment))).split('\n');
  if (!rule || end !== '' || extra.length || /[\r\uFEFF]/u.test(rule))
    throw new Error(`${fragment} 应是一行 UTF-8 规则并以 LF 结束`);
  if (rule.endsWith(preceding) || rule === following)
    throw new Error(`${fragment} 的规则会与区间锚点冲突`);

  // Plan all changes before writing. Only the single existing rule row between
  // the two anchors is replaceable. Keep its line ending and every other byte.
  const pending = await Promise.all(targets.map(async relative => {
    const path = join(root, relative);
    if (await realpath(path) !== path) throw new Error(`${relative} 必须是工作树中的原始成品路径`);
    const original = await readFile(path);
    const rows = decoder.decode(original).split('\n');
    const start = anchor(rows, line => line.endsWith(preceding), relative);
    const end = anchor(rows, line => line === following, relative);
    if (end !== start + 2 || !withoutCR(rows[start + 1]))
      throw new Error(`${relative} 的两处锚点之间应只有一行共享规则`);
    rows[start + 1] = rule + (rows[start + 1].endsWith('\r') ? '\r' : '');
    const updated = Buffer.from(rows.join('\n'));
    return { path, relative, updated, changed: !original.equals(updated) };
  }));
  const changed = pending.filter(entry => entry.changed);
  if (check && changed.length)
    throw new Error(`共享规则尚未同步，请运行 npm run prompts:faction:refresh\n${changed.map(entry => entry.relative).join('\n')}`);
  if (!check) {
    await Promise.all(changed.map(({ path }) => access(path, constants.W_OK)));
    for (const { path, updated } of changed) await writeFile(path, updated);
  }
  process.stdout.write(changed.length ? `已同步 ${changed.length} 份组织提示词。\n` : '四份组织提示词已同步。\n');
}

try {
  await synchronize(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
