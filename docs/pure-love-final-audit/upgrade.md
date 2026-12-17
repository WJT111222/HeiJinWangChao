# 正式版旧存档交叉复现脚本

目标是确认正在使用的正式版数据库被新版接管后，旧连接不能删除同版本号的正式进度，已有的后宫数据、草稿、收藏及备份仍可使用。底层使用 `fake-indexeddb`，在同一进程载入两个版本的真实 `SaveRepository`。回合由合成候选经原 `commitTurn` 提交。无需真实模型。

## 运行

在安装了 Node 24 和锁文件依赖的仓库根目录运行。临时目录独立于工作区，只使用合成存档，不修改当前检出分支。首轮采用集成版加日记修补。下列脚本使用最终代码提交直接复验。

```bash
set -eu
copy="$(mktemp -d)"
mkdir -p "$copy/official"
git archive 4ca835c2304a5acbd9f71772ed9cf9ae60a7e6b8 src prompts public experiments announcements docs/tavernhelper-compat package.json tsconfig.json vite.config.ts index.html theater-host.html | tar -xf - -C "$copy"
git archive 82d204d41a50e3498f8520d0bb44c2ffff68a56a src prompts public experiments package.json tsconfig.json | tar -xf - -C "$copy/official"
cp -a node_modules "$copy/"
awk '/^```ts$/{capture=1; next} /^```$/{capture=0} capture' docs/pure-love-final-audit/upgrade.md > "$copy/src/tests/audit-upgrade.test.ts"
(cd "$copy" && node_modules/.bin/vitest run src/tests/audit-upgrade.test.ts --maxWorkers=1 --reporter=verbose)
```

## 测试体

导出时间固定，比较对象为两侧完整的同一份备份文本。每次试验都会新建随机 ID，校验和用于本次样本追溯，无需与下一次运行的校验和相同。

```ts
import { expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { SaveRepository as Old, saveDatabaseVersion as oldVersion } from '../../official/src/services/storage/saveRepository';
import { serializeBackup as saveOld } from '../../official/src/services/storage/backup';
import { completeDraft as oldDraft, elapsedVariables as oldElapsed, submission as oldSubmission } from '../../official/src/tests/fixtures/turn';
import { householdFixture } from '../../official/src/tests/fixtures/harem';
import { SaveRepository, saveDatabaseVersion } from '../services/storage/saveRepository';
import { parseBackup, serializeBackup } from '../services/storage/backup';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';

it('main v16 → integration v18', async () => {
  const db = 'audit-v16', id = 'save-a', factory = new IDBFactory();
  const old = await Old.open(db, factory);
  const state = householdFixture(12);
  state.haremGenderPreference = 'any';
  await old.importBackup({ state }, (await old.compareBackup({ state })).confirmation);
  for (let i = 0; i < 2; i++) {
    const variables = await oldElapsed(old, '走了一分钟', 60);
    const draft = await oldDraft(old, { variables, narrative: '林舟在河岸散步。' });
    await old.commitTurn(oldSubmission(draft, '下一回合行动'));
  }
  const bookmark = await old.history.create(id, '正式版手动记录');
  const prior = await old.loadGame(id);
  const before = await saveOld(await old.exportBackup([id]), '1.4.2', new Date(0));
  const modern = await SaveRepository.open(db, factory);
  expect(oldVersion).toBe(16);
  expect(saveDatabaseVersion).toBe(18);
  expect(modern.upgradedFrom).toBe(16);
  await expect(old.delete(id, prior.state.revision, prior.instance)).rejects.toMatchObject({ name: 'InvalidStateError' });
  await expect(Old.open(db, factory)).rejects.toMatchObject({ name: 'VersionError' });
  const after = await modern.loadGame(id);
  expect(after).toEqual(prior);
  expect(after.draft?.userInput).toBe('下一回合行动');
  expect(await serializeBackup(await modern.exportBackup([id]), '1.4.2', new Date(0))).toBe(before);
  const parsed = await parseBackup(before);
  expect(parsed.checksum).toBe('valid');
  const [entry] = parsed.entries;
  if (!entry.ok) throw Error(entry.error);
  expect(entry.state).toEqual(prior.state);
  const history = await modern.history.preview(id, { kind: 'manual', id: bookmark.id });
  expect(history.state).toEqual(prior.state);
  modern.history.release(history.confirmation);
  const auto = (await modern.history.list(id)).nodes.find(n => n.kind === 'automatic');
  expect(auto).toMatchObject({ turnNumber: 1 });
  const preview = await modern.history.preview(id, { kind: 'automatic', id: auto!.id });
  expect(preview.state.harem).toEqual(prior.state.harem);
  modern.history.release(preview.confirmation);
  const variables = await elapsedVariables(modern, '再走一分钟', 60);
  const draft = await completeDraft(modern, { variables, narrative: '林舟回到了家。' });
  const accepted = await modern.commitTurn(submission(draft, ''));
  expect(accepted.state.turnNumber).toBe(3);
  expect(accepted.state.harem).toEqual(prior.state.harem);
  expect(accepted.state).not.toHaveProperty('pureLove');
  expect(accepted.state).not.toHaveProperty('relationshipMode');
  const undo = await modern.undoTurn({ saveId: id, operationId: 'back', expectedRevision: accepted.state.revision,
    expectedDraft: accepted.draft });
  expect(undo.state.journal).toEqual(prior.state.journal);
  expect(undo.state.harem).toEqual(prior.state.harem);
  await modern.importBackup(entry, (await modern.compareBackup(entry)).confirmation, { overwrite: true });
  expect(await modern.load(id)).toEqual(prior.state);
  console.log(JSON.stringify({ oldVersion, saveDatabaseVersion, turns: prior.state.turnNumber,
    backupBytes: Buffer.byteLength(before), checksum: JSON.parse(before).checksum,
    members: Object.keys(prior.state.harem!.members).length, automaticTurn: auto!.turnNumber,
    manualTurn: history.state.turnNumber, continuedTurn: accepted.state.turnNumber, undoTurn: undo.state.turnNumber }));
  old.close();
  modern.close();
});
```


## 最终代码复测

独立副本中的旧连接删除报 `InvalidStateError`，以旧版重新打开报 `VersionError`。新库 18，旧库 16。两端 12 名后宫成员，备份均为 12,014 字节，原始字符串相等。自动节点、手动收藏、继续与撤回分别是第 1、2、3、2 回合，最终覆盖后完整状态与覆盖前所选备份相同。此次样本校验和为 `sha256:7f6793389f8c806e83a585b54a9456f488e47e04c8ccf98bd3f94aa259e40123`。测试体耗时 909 毫秒。

另对同一提交运行 [纪念物测试](../../src/tests/pure-love-keepsakes.test.ts) 并在该副本文件末尾追加下列一次性出售案例。使用物品转移和实际收款两条正式命令表达这次出售。出让物品后现金从 10,000 到 10,520，纪念物同名且同 ID，整个伴侣档案与出售前相等。和上面的跨版本验证合计 2 文件 9 项通过，12.71 秒，包含原有的消耗、遗失、转移、删除和历史恢复。

```typescript
it('出售同名背包物品并收款不改档案', async () => {
  const repo = await seed(true);
  const before = await repo.load(saveId);
  const evidence = '转售收藏车票得到现金';
  await turn(repo, [
    { type: 'TransferItem', commandId: 'out', evidence, itemId: item.id, from: owner, to: recipient },
    { type: 'ReceiveIncome', commandId: 'sale', evidence, income: { id: 'ticket-sale', account: 'cash',
      amount: 520, source: '卖出旧车票', receivedAt: gameTime, status: 'received' } },
  ]);
  const next = await repo.load(saveId);
  expect(next.items.ticket.ownerRef).toEqual(recipient);
  expect(next.economy.cash).toBe(10520);
  expect(next.pureLove).toEqual(before.pureLove);
});
```
