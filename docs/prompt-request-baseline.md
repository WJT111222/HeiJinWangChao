# 完整提示词请求基线

组织域选择和完整请求由两个测试入口维护。

| 入口 | 固定内容 |
| --- | --- |
| `src/tests/organization-domains.test.ts` | 沿用 #339 的四份选择记录。探索和冒险的开局与普通回合各跑 13 个组织场景，逐字节固定域结果、顺序、理由和去重。另用四类组织固定 World 更新、关系记录、新建及缺失组织的权限边界。 |
| `src/tests/prompt-request-baseline.test.ts` | 使用当前生产提示词、组装器和协议序列化器。固定选域结果、模块 ID / 角色 / 顺序、完整 messages、完整请求体和出站参数、Claude 缓存标记路径与内容，以及相邻回合在 messages、请求体、供应商消息中的缓存前缀。 |

完整请求的 24 份记录包含 18 份阶段请求记录（每份 OpenAI、DeepSeek、Claude、Gemini 各一次）和 6 份相邻回合前缀记录。两组测试均随 `npm run check` 运行。完整请求也随 `npm run prompts:check` 运行，提示词 PR 可先跑该专项。文字改动需要复核完整请求基线，组织域测试继续使用独立的选择记录。

## 生成和复核

1. 使用 Node 24 和 `npm ci`。在包含待验收改动的工作树运行以下命令。工具使用固定时钟、UUID、虚拟存档和凭证，注入返回 HTTP 401 的 Mock transport。使用正式序列化后的出站数据，每阶段、每协议验证一次调用。
2. 对照现用基线解压复核改变的记录。先对齐场景、选域、模块、协议和缓存标记，再对齐每条完整消息及请求字段。缓存前缀按实际稳定内容检查。PR 应列出产生每类差异的提示词模块、上下文或协议改动。

```sh
candidate_dir=$(mktemp -d)
npm run prompts:baseline:capture -- "$candidate_dir/candidate.json.br"

node --input-type=module - src/tests/fixtures/prompt-request-baseline.json.br "$candidate_dir/candidate.json.br" <<'NODE'
import { readFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';

const read = path => JSON.parse(brotliDecompressSync(readFileSync(path)));
const [before, after] = process.argv.slice(2).map(read);
for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
  if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) console.log(key);
}
NODE
```

可在上面的脚本中打印对应记录的 `protocols` 中指定协议、消息或请求字段，再用文本 diff 查看完整差异。若更换 Node 小版本或 Brotli 版本，按解压后字节比较。测试不会生成或更新基线，捕获工具要求一个新路径。

3. 跟随有意变更的产品 PR 一并更新 `src/tests/fixtures/prompt-request-baseline.json.br`。只在差异已逐项确认后将候选文件放入现用路径。基于最新 `main` 在合并前重跑 `npm run prompts:check` 和 `npm run check`。行为中立的重构应保留现用基线，并用同一工具对比父提交和重构提交的解压后完整记录。
4. `src/tests/fixtures/organization-domains-baseline.json.br` 是 #339 的原始验收证据，保留其中全部选择与请求记录。日常提示词更新只使用现用基线路径。组织域选择若有单独获批的语义更新，应另建选择基线并记录新旧差异。

## 此次迁移的验证记录

原始文件来自测试先行提交 `c9b2edcb`，固定了 `dc94c84a` 的行为。用 #339 重构提交 `548a2888` 重放，24 份完整请求与缓存前缀记录均与原件逐字节一致。原件 Brotli 文件 SHA-256 为 `05281b68faf8e814bfe296be380af14f08554fc86dd12f89ce3a64875958d33f`。[#339 原始等价验收](https://github.com/WJT111222/HeiJinWangChao/pull/339)

在未经修改的 `main` `77e79a8b` 上运行 `npm exec -- vitest run src/tests/organization-domains.test.ts`，8 项选择及权限测试通过，4 项完整请求测试失败。对 `548a2888`、#338 合并提交 `682fd795`、#340 合并提交 `f9c05d2a` 和 `77e79a8b` 用相同的场景与 Mock transport 依次重放。四项失败的第一个差异如下。

| 用例 | 首个不同的 UTF-8 字节 | 已批准差异 |
| --- | ---: | --- |
| `exploration-opening-empty/world/0` | 58,047 | #338 在 `prompts/shared/08_world_output.md` 加入附近事件规则，并按 `src/prompts/context.ts` 及 `src/services/validation/commandCatalog.ts` 输出附近事件排程和指令结构；#340 无额外差异。 |
| `adventure-opening-candidate/entities/0` | 42,659 | #338 在 `prompts/adventure/entities.md` 加入城市推演与附近事件计划；同场景的 World 请求也加入附近事件规则。#340 无额外差异。 |
| `exploration-regular-all/world/2` | 42,376 | #338 更新 World 的附近事件规则、排程和指令结构；#340 在 `prompts/stages/regular/world.md` 明确正常回合优先补足、无合理变化或纯历史只读时允许空数组。相邻的第 3 回合请求同样变化。 |
| `adventure-regular-mixed/entities/2` | 42,483 | #338 更新 `prompts/adventure/entities.md` 的城市推演，两回合的实体及 World 请求均受影响。#340 只进一步改变同场景的普通 World 模板；实体请求保持 #338 的结果。 |

#338 改变了 9 份阶段请求和 3 份相邻回合前缀，#340 在此基础上改变了 4 份普通 World 阶段请求和 2 份相邻回合前缀。#340 的原生正文节奏另由 `src/tests/story-pacing.test.ts` 保护，当前矩阵覆盖实体、变量和 World 阶段。各阶段的选择结果、模块 ID / 角色 / 顺序、Claude 缓存标记、URL、头和其他出站参数在逐版本对照中均一致。#340 到最新 `main` 的 24 份完整记录也逐字节一致。现用基线由 `77e79a8b` 捕获。[#338 附近事件](https://github.com/WJT111222/HeiJinWangChao/pull/338) · [#340 原生节奏及普通 World 规则](https://github.com/WJT111222/HeiJinWangChao/pull/340)

## 玩家行动显示与 V15 存档

基于 `6a388a0d` 复核。18 份阶段记录的 72 个序列化请求各有一处变化。

```diff
- "SAVE_STATE":{"schemaVersion":14,…}
+ "SAVE_STATE":{"schemaVersion":15,…}
```

只将请求内该字段还原为 `14` 后，消息和完整请求体逐字节匹配。选域、模块顺序、协议参数、缓存标记及 6 份相邻回合前缀记录全部匹配。另用独立的历史行动原文对照实际正文、人物与实体、主角与现场、场外与网络四阶段请求，写入 `journal[].playerAction` 前后的出站请求体完全一致。

系统预算的 8 份消息、缓存测量的 24 份内容，以及天赋对照的 48 份有天赋和 6 份无天赋请求，也逐项将同一字段还原为 `14` 后与各自原 SHA-256 匹配。这些夹具只更新由版本变化派生的摘要值。

六个文学预设的探索和冒险正文分别由浏览器发起。桌面与手机的 24 个请求各只有一处 `SAVE_STATE.schemaVersion` 变化。还原为 `14` 后与各自原始请求摘要匹配。用例保留独立的历史行动标记，并校验该标记和 `playerAction` 字段都未进入出站请求。
