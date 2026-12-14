# 自定义天赋的存档兼容与恢复

## 换设备和退回旧版时要注意什么

- 换设备前，请从存档馆导出正式存档。在支持自定义天赋的新版游戏中导入后，即使新设备的天赋库为空，主角也能继续使用建档时的天赋。想让新开局复用某份模板，请另外从天赋库导出它的 JSON。
- 使用新版前，等旧页面的生成结束再关闭旧页面。旧版可能把含自定义天赋的存档列为「无法读取」。遇到这种情况，请保留原记录，回到新版重新打开。不要在旧版删除、覆盖该存档或清除站点数据。若已误删，需要使用事先导出的备份。
- 创角草稿和开局包仍保存在当前站点的本地浏览器中。草稿只有一个位置。在旧版开始新游戏、清空草稿，或在另一页继续填写，都可能覆盖当前草稿。开局包按份保存，旧版不能读取带自定义天赋的包，直接回新版可以重新选择。请留意同名开局包，显式覆盖或删除会影响这份模板。
- 创角未完成时，请先回到新版检查现存草稿。若草稿已经被覆盖，可以套用此前保存的开局包，或从天赋库中重新选择、导入天赋后补填其他资料。正式存档的备份不包含本地创角草稿、开局包或全局天赋库。

## 数据边界

| 位置 | 版本 | 写入与恢复 |
| --- | --- | --- |
| 创角草稿 | V2 | 选择时保存整份定义。V1 仍沿用原来的步骤迁移，未选择的旧草稿不补天赋。 |
| 开局包 | V1 | 保存时复制当前选择。应用时重新生成存档身份，旧包不会继承上一份表单的天赋。 |
| 正式存档 | V16 | 官方天赋沿用 `protagonist.talentId`。自定义天赋用 `protagonist.customTalent` 存储 `custom:<UUIDv4>` 及七个文字字段。两项互斥，均可省略。 |
| 主存档 IndexedDB | V15 | 表、索引及事务结构均不变。已有存档、备份、历史和撤回记录都走严格读取。 |
| 天赋库 | 独立本地库 | 提供创角模板。编辑或删除模板不会修改草稿已选的定义、开局包或正式存档。 |

同一份存档的自定义天赋以建档时的完整定义为准。与本机可读取存档对比备份、回溯或撤回时会核对身份及全部字段。同 ID 改了正文、换成另一份或移除了自定义天赋，都将报告 `TALENT_BINDING_CONFLICT`，原存档不变。新设备首次导入依赖所导入的备份，请保留可信的原始文件。

## 更新前 main 与新版的对照实验

以 `8bd6bc19cfaa34fc49c57f3a499ff07bbf5fe388` 的实际存储和校验代码为旧客户端，在同一进程的同一个 fake-indexeddb 实例中保持两个版本的连接。新版分别建立三份存档，旧版尝试列表、读取及写入普通心情变化，再检查旧版识别新版备份、草稿和开局包的结果。这个实验覆盖数据层，不模拟旧版浏览器界面。

| 新版建立的存档 | 旧版列表和读写 | 旧版解析备份、草稿、开局包 | 新版复查 |
| --- | --- | --- | --- |
| 无天赋 | 正常 | 全部通过 | 读到旧版刚保存的心情 |
| 官方天赋 | 正常 | 全部通过 | 读到旧版刚保存的心情 |
| 自定义天赋 | 列为不可读，读取与更新均返回 `CORRUPT_SAVE` | 三者均拒绝 | 原始记录逐项一致，完整定义仍在 |

旧版主角、表单及开局包采用严格对象校验，遇到不认识的 `customTalent` 就拒绝读取，无法在常规读写中去掉该字段继续提交。因此保留既有版本号，避免改变全部无天赋和官方天赋存档的兼容范围。该行为只保护常规读写，旧版仍提供针对不可读存档的人工删除和确认覆盖操作。

### 复测

使用 Node 24，在已安装锁定依赖的新版仓库根目录运行以下命令。需要本地 Git 已含上述 main 提交。脚本在独立目录运行，所有数据均为测试数据，不使用玩家存档。

```sh
set -e
work=$(mktemp -d)
git archive 8bd6bc19cfaa34fc49c57f3a499ff07bbf5fe388 src prompts package.json | tar -xf - -C "$work"
ln -s "$PWD/node_modules" "$work/node_modules"
ln -s "$PWD" "$work/current"
echo "export default { test: { include: ['compat.test.ts'] }}" > "$work/vitest.config.js"
cat > "$work/compat.test.ts" <<'TS'
import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { SaveRepository as Main } from './src/services/storage/saveRepository';
import { parseBackup as parseOld } from './src/services/storage/backup';
import { CreationDraftSchema as OldDraft } from './src/ui/creation/model';
import { OpeningPackSchema as OldPack } from './src/ui/creation/openingPacks';
import { SaveRepository as New } from './current/src/services/storage/saveRepository';
import { serializeBackup } from './current/src/services/storage/backup';
import { newCreation, createProfileSave } from './current/src/ui/creation/model';
import { OpeningPackSchema, openingSettings } from './current/src/ui/creation/openingPacks';
import { defaultSettings } from './current/src/ui/settings/model';
import { createTalentId } from './current/src/domain/protagonist/customTalent';
import { talentDefinitions } from './current/src/domain/protagonist/talents';

it('同时使用更新前 main 和新版读写三种开局', async () => {
  const factory = new IDBFactory();
  const old = await Main.open('compat', factory);
  const current = await New.open('compat', factory);
  const form = {
    ...newCreation(), worldClock: '2026-10-18T08:00:00+08:00', openingTimePending: undefined,
    customProfession: '教师', person: { name: '程桥', gender: '女性', age: '35', appearance: '', personality: '' },
  };
  const customTalent = { ...talentDefinitions[1], id: createTalentId(), name: '自定天赋' };
  for (const choice of [{}, { talentId: 'golden_edict' }, { customTalent }]) {
    const id = crypto.randomUUID();
    const draft = { ...form, ...choice, saveId: id };
    const created = await createProfileSave(current, draft, defaultSettings());
    const before = await current.exportRaw(id);
    const file = await serializeBackup(await current.exportBackup([id]), 'test');
    const pack = OpeningPackSchema.parse({ version: 1, id: crypto.randomUUID(), name: '包', settings: openingSettings(draft) });
    const listEntry = (await old.list()).find(s => s.saveId === id);
    const custom = 'customTalent' in choice;
    expect((await parseOld(file)).entries[0].ok).toBe(!custom);
    expect(OldDraft.safeParse(draft).success).toBe(!custom);
    expect(OldPack.safeParse(pack).success).toBe(!custom);
    const write = () => old.save(id, created.revision, 'test', [{
      type: 'UpdateProtagonist', commandId: 'test', protagonistId: 'protagonist',
      expectedRevision: 0, changes: { emotionText: '平静' }, evidence: '测试',
    }]);
    if (custom) {
      expect(listEntry.status).toBe('unreadable');
      await expect(old.load(id)).rejects.toMatchObject({ code: 'CORRUPT_SAVE' });
      await expect(write()).rejects.toMatchObject({ code: 'CORRUPT_SAVE' });
      expect(await current.exportRaw(id)).toEqual(before);
      expect((await current.load(id)).protagonist.customTalent).toEqual(customTalent);
    } else {
      expect(listEntry.status).toBe('readable');
      expect(await old.load(id)).toEqual(created);
      await write();
      expect((await current.load(id)).protagonist.emotionText).toBe('平静');
    }
  }
  old.close();
  current.close();
});
TS
(cd "$work" && node_modules/.bin/vitest run)
```
