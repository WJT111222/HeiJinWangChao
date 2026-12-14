# 自定义天赋视觉验收

以下均为实际运行页面的 Playwright Chromium 截图。电脑视口为 1440 × 1000，手机使用 Pixel 7 浏览器配置。点击图片可打开原图。AI 交互使用受控模拟响应，手写长文和 AI 结果是两组独立示例。

## 电脑端日夜对照

| 页面 | 日间 | 夜间 |
| --- | --- | --- |
| 开局选择 | ![日间开局选择](desktop-day-picker.png) | ![夜间开局选择](desktop-night-picker.png) |
| 本机天赋库 | ![日间本机天赋库](desktop-day-library.png) | ![夜间本机天赋库](desktop-night-library.png) |
| 创作与补全前 | ![日间创作与补全前](desktop-day-ai-before.png) | ![夜间创作与补全前](desktop-night-ai-before.png) |
| 补全后 | ![日间补全后](desktop-day-ai-after.png) | ![夜间补全后](desktop-night-ai-after.png) |
| 预览与能力边界 | ![日间预览与能力边界](desktop-day-preview.png) | ![夜间预览与能力边界](desktop-night-preview.png) |
| 开局确认 | ![日间开局确认](desktop-day-review.png) | ![夜间开局确认](desktop-night-review.png) |
| 正式档案 | ![日间正式档案](desktop-day-profile.png) | ![夜间正式档案](desktop-night-profile.png) |

## 手机端日夜对照

| 页面 | 日间 | 夜间 |
| --- | --- | --- |
| 开局选择 | ![日间开局选择](mobile-day-picker.png) | ![夜间开局选择](mobile-night-picker.png) |
| 本机天赋库 | ![日间本机天赋库](mobile-day-library.png) | ![夜间本机天赋库](mobile-night-library.png) |
| 创作与补全前 | ![日间创作与补全前](mobile-day-ai-before.png) | ![夜间创作与补全前](mobile-night-ai-before.png) |
| 补全后 | ![日间补全后](mobile-day-ai-after.png) | ![夜间补全后](mobile-night-ai-after.png) |
| 预览与能力边界 | ![日间预览与能力边界](mobile-day-preview.png) | ![夜间预览与能力边界](mobile-night-preview.png) |
| 开局确认 | ![日间开局确认](mobile-day-review.png) | ![夜间开局确认](mobile-night-review.png) |
| 正式档案 | ![日间正式档案](mobile-day-profile.png) | ![夜间正式档案](mobile-night-profile.png) |

## 补全状态与小屏

| 生成中 | 取消 | 失败 | 重新生成前确认 |
| --- | --- | --- | --- |
| ![生成中](mobile-ai-generating.png) | ![取消](mobile-ai-cancel.png) | ![错误](mobile-ai-error.png) | ![重新生成](mobile-ai-regenerate.png) |

| 小屏天赋库 | 长名称和多行预览 | 输入框聚焦，模拟键盘收窄 |
| --- | --- | --- |
| ![320 像素宽](mobile-small-library.png) | ![长文预览](mobile-small.png) | ![聚焦时可用视口为 360 × 390](mobile-keyboard.png) |

![横屏 844 × 390](mobile-landscape.png)

## 复审后的调整

- 选择卡片与人物档案共用官方天赋的标题、能力介绍、长期影响和可展开的机制与边界。天赋库沿用设置页的纸面色板与印章。编辑器沿用墨色弹窗、宋体标题、现有补全按钮与纸面预览，手机复用底部抽屉和安全区。
- 首轮检查发现日间主题的全局状态色在墨色弹窗里偏暗。改用弹窗自身的成功和错误色后，成功与失败文字对比度分别从 2.68、2.59 提高至 8.79、8.34。
- 手机补全成功时提示变短，按钮回到上一行，原先会让下方章节上移约 25 像素。状态行独立后，412 像素宽视口下五种补全状态的「能力与机制」标题保持在同一位置。
- 手机长篇详情中的编辑、导出和选用原先需要翻到底部，现放在抽屉底部操作区。小屏页脚进度保持一行，去掉了切到预览后重复的标题。回到填写页会恢复编辑位置。
- 电脑确认页展开天赋时，原先左侧资料卡被拉长。现在主角和同伴资料顺排在一侧，职业与天赋在另一侧阅读。长名称与连续英文按可用宽度换行。

## 复测方式

```sh
TALENT_SHOTS=/tmp/talent-visual npx playwright test e2e/custom-talents.spec.ts
TALENT_SHOTS=/tmp/talent-ai-night npx playwright test e2e/custom-talent-ai.spec.ts
TALENT_APPEARANCE=day TALENT_SHOTS=/tmp/talent-ai-day npx playwright test e2e/custom-talent-ai.spec.ts
```

未验证真实 Android、iPhone 和系统软键盘。真机复核时可在最后一项「能力边界」中用中文输入法连续编辑，切换横竖屏与预览，再收起键盘，确认内容、滚动位置、底部保存按钮和安全区均正常。另请在 iPhone 的文件选择器里复测 JSON 导入、导出和同标识冲突提示。
