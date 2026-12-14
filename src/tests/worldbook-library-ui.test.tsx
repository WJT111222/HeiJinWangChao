import { expect, test } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { WorldbookLibraryPanel } from '../ui/settings/WorldbookLibrary';

// 交互流程（导入 → 自动启用 → 关闭 → 删除）需要真实 IndexedDB 与 DOM，在浏览器中验证；这里只检查首屏结构与文案。
test('世界书管理首屏：正文已接入，显示导入按钮和启用计数，读取中不显示空状态', () => {
  const html = renderToStaticMarkup(<WorldbookLibraryPanel />);
  expect(html).toContain('导入酒馆（SillyTavern）世界书');
  expect(html).toContain('启用状态对所有存档生效');
  expect(html).not.toContain('正文接入还在进行中');
  expect(html).toContain('>导入世界书</button>');
  expect(html).toContain('accept=".json,application/json"');
  expect(html).toContain('玩家世界书库');
  expect(html).toContain('官方主书不计入书库的启用上限');
  expect(html).toMatch(/<input[^>]*multiple[^>]*aria-label="选择世界书文件"/);
  expect(html.match(/<input[^>]*aria-label="选择主书替换文件"[^>]*>/)?.[0]).not.toContain('multiple');
  expect(html).toContain('正在读取书库');
  expect(html).not.toContain('还没有导入任何世界书');
  expect(html).toContain('Sticky / Cooldown');
});
