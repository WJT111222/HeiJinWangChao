# 08 · 能证明哪些内容没有变

**结论。** 现有完整请求基线对原生三个后续阶段很强。Story、文学预设、Vertex、有玩家覆盖和独立任务另有证据，强度不一。不能用「全部测试通过」推导所有模式的 HTTP 请求逐字节不变。

## 基准复跑

在临时完整副本执行，检出与审计分支的源提交相同。Node 24.19.0，使用相同锁文件已安装依赖，Chromium 使用系统可执行文件。没有修改断言、时限、正式快照、重试及跳过项。以下运行有重叠，不能相加计算测试总数。

|命令或入口|本次结果|实际检查对象|
|---|---|---|
|`npm run prompts:check`|通过，6 文件、141 项|势力片段检查、prompts、prompt-runtime、prompt-inspector、prompt-request-baseline、faction-prompt-baseline、faction-prompt-sync|
|`npm run prompts:budget`|通过，78 条[变量样本](evidence/budget.csv)、48 条[系统样本](evidence/system-budget.csv)|[scripts/measure-variable-prompts.mjs:39](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/scripts/measure-variable-prompts.mjs#L39) 计算专属段，含相关模块、目录、部分手机和城市规则及末尾。三阶段场景峰值 59,527，原上限 60,000，余量 473。18 条超过 20% 的阶段差异提醒，未消除。[scripts/measure-system-flow.mjs:80](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/scripts/measure-system-flow.mjs#L80) 还核对未绑定消息哈希和绑定增量|
|`npm run check`|通过，430 文件、9,058 项，无失败或跳过。Vitest 274.46 秒，Vite 6.59 秒|文件名、ESLint、势力片段、预算、单元与集成、构建包含命令目录一致性、TypeScript、生产打包。构建警告见[独立复核](evidence/roadmap-status.md)，未改配置|
|定向 Vitest|通过，17 文件、210 项，17.59 秒|见下方命令。覆盖模式、域、覆盖键、关系、系统、时间、书、格式、缓存、协议、续写与重试|
|管理中心及普通预设 Playwright|通过，桌面 5、手机视口 5，共 10 项，零重试，约 2 分钟|[e2e/prompt-manager-v2.spec.ts:52](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/e2e/prompt-manager-v2.spec.ts#L52) 编辑、空覆盖、导入、跨标签、真实组装与 Mock 传输、窄屏及商城。[e2e/registered-preset.spec.ts:6](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/e2e/registered-preset.spec.ts#L6) 编辑、持久化、组装和恢复。均为 Chromium，手机采用 Pixel 7 模拟，非真机|
|独立审计 Mock|原生四阶段 96、模式配对与覆盖 64、文学首轮 360、再测 360、固定随机源对照 80|见 [04](04-mode-differences.md)、[05](05-adventure-replacements.md)、[06](06-literary-compatibility.md)、[07](07-request-composition.md)。只有临时捕获，既非正式新增用例，也未测真实供应商|

临时实验未成功的初次输入也有记录。04 章说明纯爱空档案和确认历史参数，07 章说明东京待定时间。它们发生于构造审计样本时，不计为仓库测试失败。没有发起全量浏览器工作流、真实模型或付费渠道调用。WebKit、真机、限流与复杂长会话的真实使用均没有在本次重新验证。

```bash
npx --no-install vitest run src/tests/{adventure-text,adventure-mode,organization-domains,prompt-overrides,pure-love-request-baseline,system-flow-template-prompts,global-worldbook-wire,main-worldbook-wire,global-time-wire,format-tail,prompt-cache-ordering,literary-entries,literary-delivery-compat,protocol-reliability,vertex-presets,story-continuation-coordinator,failure-auto-retry}.test.ts
CHROMIUM_PATH=/usr/bin/chromium npm run test:e2e -- e2e/prompt-manager-v2.spec.ts e2e/registered-preset.spec.ts --output=/tmp/hj-audit/pw-output
npm run prompts:baseline:capture -- /tmp/hj-audit/candidate.json.br
```

复跑时应选未占用的临时输出名。[scripts/capture-prompt-request-baseline.mjs:22](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/scripts/capture-prompt-request-baseline.mjs#L22) 固定 Date、UUID 和请求夹具，使用独占文件创建。对比对象为 `src/tests/fixtures/prompt-request-baseline.json.br`。本次两个压缩文件均为 577,764 字节，SHA-256 均为 `cbc0ea428f3553b11050bce51a64c2eff43d9be1ede0ece3fc58f895120bc2e0`。Brotli 解压后用 Buffer.equals 对比，**31,897,265 字节完全相同**，SHA-256 为 `747153a1811901edb1f0013316127dc20a6ae3e709c4171e126b078b70fb5c73`。仅提交[分项摘要](evidence/baseline.csv)，未提交捕获原文或请求头。

## 证据强度

[测试检索表](evidence/test-index.csv) 从 src、e2e 的 test.ts、test.tsx、spec.ts 按组装、请求、协议、世界书、预设、管理、基线、目录的直接标识搜索，记录首处。命中 202 个源码测试文件和 57 个浏览器文件。包含间接材料、测试描述和普通 baseline 文件名。用于定位，不代表所有命中的文件都断言了请求，未命中的间接调用也不能判定为无覆盖。

|证据|覆盖内容|不能推出|
|---|---|---|
|固定完整请求|[src/tests/prompt-request-baseline.test.ts:24](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/tests/prompt-request-baseline.test.ts#L24) 用 [src/tests/fixtures/promptBaselineBytes.ts:9](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/tests/fixtures/promptBaselineBytes.ts#L9) 将每条期望和实际记录序列化后比较 UTF-8。[src/tests/fixtures/promptRequestScenarios.ts:18](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/tests/fixtures/promptRequestScenarios.ts#L18) 两种玩法，各有开局和普通，普通取相邻两轮。三阶段各 6 个切面，18 个 request × OpenAI、DeepSeek、Anthropic、Gemini 共 72 体，6 个 prefix × 4 共 24 组前缀。保留选择理由、角色、模块、参数、缓存标记和最终实体|不含 Story 固定记录、Vertex、文学、流式、纯爱伴侣实档、全部系统与动态手机、玩家长指令、自定义助手、城市切换及跨区全排列。开局两玩法的组织构成不同，不能直接当作模式净差|
|正文和关系专项|同一文件 31 行起对四阶段已存历史行动做成对 body 比较。[src/tests/pure-love-request-baseline.test.ts:22](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/tests/pure-love-request-baseline.test.ts#L22) 开局/普通 × 两种关系 × 四阶段，对 OpenAI 实体长度与 SHA-256 存快照|固定夹具的哈希能抓整体漂移，但不能还原差异，亦未锁全协议全模式|
|组织域|[src/tests/organization-domains.test.ts:14](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/tests/organization-domains.test.ts#L14) 的 13 个组织组合 × 两玩法 × 两种回合，逐字节比较选择集合、理由和顺序。[src/tests/faction-prompt-baseline.test.ts:49](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/tests/faction-prompt-baseline.test.ts#L49) 还核对原文、角色、插槽与覆盖|组织域 .br 保存选择结果，非 52 份 HTTP 体|
|资源、运行和管理|[src/tests/prompt-runtime.test.ts:94](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/tests/prompt-runtime.test.ts#L94) 原文与哈希。[src/tests/prompt-overrides.test.ts:67](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/tests/prompt-overrides.test.ts#L67) 空覆盖、撤销、预览与出站消息相等、冻结书和独立入口。prompt-inspector、prompts、v10-prompt-load 覆盖清单与显示|消息比较不能锁工具、采样或脚本最后一次改写。移动文件可能影响 glob、显式路径、清单、来源锁和管理中心定位|
|模式和天赋|[src/tests/adventure-text.test.ts:5](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/tests/adventure-text.test.ts#L5) 唯一命中、原句消失、重复只换首处、某锚失效仍处理其余。[src/tests/talent-context.test.ts:107](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/tests/talent-context.test.ts#L107) 部分对照采用 priorPromptLayout，再核消息、模块和上下文哈希|模块重命名、排序及源句调整都可能失败，即使最终消息不变。还原旧布局后的摘要不能单证实际排列|
|世界书与全球化|[src/tests/global-worldbook-wire.test.ts:97](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/tests/global-worldbook-wire.test.ts#L97) 五协议、四阶段、探索开局与冒险纯爱绑定势力普通档，V2 和 V3 同次对比只替换官方书的完整 body，另核预览和检查器。global-time-wire、main-worldbook-wire、worldbook-wire-capacity 补充时间、玩家书和容量|这是同次版本差分。双方共同改变仍可能通过。多书触发、容量回退和自定义历史深度没有全量固定字节矩阵|
|缓存、预算及协议|[scripts/measure-prompt-cache.mjs:28](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/scripts/measure-prompt-cache.mjs#L28) 的摘要合并上下文并排序，[src/tests/prompt-cache-measurement.test.ts:30](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/tests/prompt-cache-measurement.test.ts#L30) 另比相邻前缀与标记。[src/tests/catalog-wire-acceptance.test.ts:21](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/tests/catalog-wire-acceptance.test.ts#L21) 与 format-tail-wire 检查真实消息结构及解析。catalog:check 核对生成物|排序后的内容哈希不能代替顺序证据。预算通过不代表请求总量受上限约束。前缀不等于实际命中|
|文学|[src/tests/literary-entries.test.ts:11](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/tests/literary-entries.test.ts#L11) 保护组装消息。native-story-pacing 的六套历史样本有版本处理，global-worldbook-literary 测五协议书的进入位置。详见 [06 的逐套边界](06-literary-compatibility.md)|缺七套默认设置和玩家改词、各协议脚本后工具与最终序列化的统一金样。1203 需区分随机输入和实现变化|

## 现有 CI 与后续验收建议

[.github/workflows/ci.yml:41](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/.github/workflows/ci.yml#L41) 先分析影响。[scripts/ci-impact.mjs:317](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/scripts/ci-impact.mjs#L317) 将未参与运行的常规文档与其他文件分开，本次 CSV/JSON 证据会使第一级 check 和 core 有运行条件。文档轻量路径见工作流 125 行，工程与核心见 162、201 行，专项按影响选择，汇总见 668 行。第三级有独立触发、八分片和汇总，见 [现状复核](evidence/roadmap-status.md)。未手动派发。实际 PR 状态应读取该提交的 Actions 页面。

建议在获批后先补对照证据，再考虑源码组织变化。把路径、清单行号、ID 和生成源摘要的变化与实际 messages、序列化 body 和相邻前缀的变化分栏。按既有测试继续比较，出现差异先定位最早偏移、协议、角色、上下文字段或工具。对可变脚本同时保存自然运行统计与固定输入的受控对照。不能先刷新金样再以新金样证明旧行为未变。
