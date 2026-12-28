import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { createSystemConfig, initializeSystem } from '../domain/systemFlow/templates';
import { contextStatistics } from '../prompts/statistics';
import { PromptAssembly, shopPromptPreview } from '../ui/settings/PromptAssembly';
import { composeSystemShop } from '../workflows/systemShop';
import { game } from './fixtures/game';

it('空商城预览没有消息或伪造的模型用量', async () => {
  const result = await shopPromptPreview(game());
  expect(result).toStrictEqual({
    prompt: { messages: [], modules: [], messageSources: [] },
    statistics: contextStatistics([]),
  });
});

it('商城预览使用正式组装顺序和原始统计，分块显示脱敏副本及唯一来源', async () => {
  const state = game();
  state.system = initializeSystem(createSystemConfig('faction'));
  state.system.name = '合成商城 Bearer synthetic-marker';
  const { messages, modules } = await composeSystemShop(state);
  const result = await shopPromptPreview(state);
  expect(result.statistics).toStrictEqual(contextStatistics(messages));
  expect(result.prompt.modules).toStrictEqual(modules);
  expect(result.prompt.messageSources).toStrictEqual([['system_flow.shop_refresh'], []]);
  expect(result.prompt.messages).toStrictEqual([
    messages[0],
    { role: 'user', content: messages[1].content.replace('Bearer synthetic-marker', '[凭证已隐藏]') },
  ]);
  const action = vi.fn();
  const html = renderToStaticMarkup(<PromptAssembly result={result} onEdit={action} onCopy={action} />);
  expect(html).toContain('合成商城 [凭证已隐藏]');
  expect(html).not.toContain('synthetic-marker');
  expect(html.match(/data-prompt-sources="[^"]*"/gu)).toEqual([
    'data-prompt-sources="system_flow.shop_refresh"', 'data-prompt-sources=""',
  ]);
  expect(html).toContain('复制全文');
  expect(action).not.toHaveBeenCalled();
});
