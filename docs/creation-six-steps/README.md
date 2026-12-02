# 六步创角验收

以下截图来自桌面和手机 Chromium 的实际开局。日间使用探索模式、未绑定系统，夜间使用冒险模式、绑定打卡签到系统。两种开局均选用杭州，回顾修改后显式创建存档并完成首回合。

| 步骤 | 桌面日间 | 手机日间 | 桌面夜间 | 手机夜间 |
| --- | --- | --- | --- | --- |
| 1 · 玩法 | [桌面](desktop-day-01.jpg) | [手机](mobile-day-01.jpg) | [桌面](desktop-night-01.jpg) | [手机](mobile-night-01.jpg) |
| 2 · 城市与世界 | [桌面](desktop-day-02.jpg) | [手机](mobile-day-02.jpg) | [桌面](desktop-night-02.jpg) | [手机](mobile-night-02.jpg) |
| 3 · 主角 | [桌面](desktop-day-03.jpg) | [手机](mobile-day-03.jpg) | [桌面](desktop-night-03.jpg) | [手机](mobile-night-03.jpg) |
| 4 · 职业与能力 | [桌面](desktop-day-04.jpg) | [手机](mobile-day-04.jpg) | [桌面](desktop-night-04.jpg) | [手机](mobile-night-04.jpg) |
| 5 · 同伴 | [桌面](desktop-day-05.jpg) | [手机](mobile-day-05.jpg) | [桌面](desktop-night-05.jpg) | [手机](mobile-night-05.jpg) |
| 6 · 确认与开局 | [桌面](desktop-day-06.jpg) | [手机](mobile-day-06.jpg) | [桌面](desktop-night-06.jpg) | [手机](mobile-night-06.jpg) |

## 新旧开局实际请求对照

以 `7a5cd9289c558eb4feb7d79e58e45ea39257809e` 为旧版，在同一组输入、固定时间、随机数和 ID 下运行真实开局工作流，使用本地 Mock 模型。每种组合逐字节比较四个请求、建档数据、首回合草稿和结算后的正式状态。下表的摘要依次拼接正文、人物与实体、主角与现场、场外与网络四个实际 HTTP 请求体计算。

| 模式 | 系统 | HTTP 总字节 | 新旧请求 SHA-256 | 比对结果 |
| --- | --- | ---: | --- | --- |
| 冒险 | 未绑定 | 484,911 | `7fce9f4b727641dc129ebe50f40196813afa1cf13c6d419117ef55a4289855d9` | 7 份均相同 |
| 冒险 | 打卡签到 | 487,515 | `f5b01a2371efe64957ffb1f65b33199d74579e7d6ed69102895bed13a4d2a561` | 7 份均相同 |
| 探索 | 未绑定 | 460,324 | `e3e2b04144a143f092d75e4f595784c58cefed3a57b3adf6c02d49afb6d2b40b` | 7 份均相同 |
| 探索 | 打卡签到 | 462,928 | `194d3b8e51b8022200729abc98900ad5bf48e4b0a27dd37e8464fbfe13418990` | 7 份均相同 |


对照用例在 [live-text-turn.test.ts](../../src/tests/live-text-turn.test.ts)。在两个干净工作树放置同一份测试，分别指定 `CREATION_COMPARISON_DIR` 运行 `npx vitest run src/tests/live-text-turn.test.ts -t 固定创角输入`，再用 `diff -qr` 比较输出目录。固定时间和随机源仅在本组测试中生效。

## 核心关卡复跑

`npm run test:e2e:core` 包含本页两种开局。定向验收时连续执行以下命令五次，每轮在桌面和手机项目各运行探索与冒险两项，使用本地 Mock，关闭自动重试。

```sh
for round in 1 2 3 4 5; do
  npx playwright test e2e/creation-six-steps.spec.ts --grep @core --forbid-only --retries=0 --project=desktop --project=mobile || exit 1
done
```

额外运行 `npx playwright test e2e/creation-completion.spec.ts e2e/creation-draft-reset.spec.ts --retries=0`，可检查未选城市时的 AI 补全请求、确认后返回补全、清空后刷新、在途补全失效，以及开局包和正式存档的保留。
