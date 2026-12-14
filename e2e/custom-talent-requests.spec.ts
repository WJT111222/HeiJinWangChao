import { test, expect } from './helpers/test';
import { replyToModelProbe } from './helpers/modelProbe';
import controls from '../src/presets/resources/peinture-controls.json' with { type: 'json' };

const marker = 'TALENT_WIRE_527';
const customTalent = {
  id: 'custom:4fc0a451-90f2-45de-91f7-643b98dbede8',
  name: '灯火通明',
  coreDomain: '夜间观察',
  mechanismName: '寻光',
  introduction: marker,
  mechanism: '留意街灯照亮的文字 {{user}}。',
  longTermImpact: '积累沿街店铺的作息规律。',
  boundary: '只能留意视线所及的范围。',
};

for (const preset of [
  'heijin-native-story-delivery',
  'peinture-1118',
  'meowssiah-219',
  'huluhulu-120',
  'creation-corridor-086',
]) {
  test(
    preset + ' 实际正文请求保留一份冻结天赋，世界书与自定义定义均不进入系统指令',
    { tag: '@ui-webkit' },
    async ({ page }, info) => {
      await page.addInitScript(
        ({ selected, script }) => {
          const options =
            selected === 'heijin-native-story-delivery'
              ? {
                  enabled: false,
                  selected: null,
                  packages: { [selected]: { version: '1', entries: {}, scripts: { [script]: { enabled: true } } } },
                }
              : { enabled: true, selected, packages: {} };
          localStorage.setItem('heijin.story-presets.v1', JSON.stringify(options));
        },
        { selected: preset, script: controls.mainScript }
      );
      const sent: string[] = [];
      const story = '林舟在路灯下看清了店铺的招牌。';
      await page.route('https://worldview-source.mock.invalid/**', async (route) => {
        if (await replyToModelProbe(route)) return;
        sent.push(route.request().postData()!);
        const body = route.request().postDataJSON();
        const tool = body.tools?.find((row: { function: { name: string } }) =>
          ['soliumbra_reply', 'output_everything_here', 'actual_content'].includes(row.function.name)
        )?.function.name;
        const content = '<正文>' + story + '</正文><短期记忆>看清招牌。</短期记忆><变量规划>[]</变量规划>';
        const args = tool === 'soliumbra_reply' ? { think_nya: 'fixture', game_content: content } : { content };
        const message = tool
          ? {
              tool_calls: [
                { id: 'delivery', type: 'function', function: { name: tool, arguments: JSON.stringify(args) } },
              ],
            }
          : { content };
        await route.fulfill({ json: { choices: [{ message, finish_reason: tool ? 'tool_calls' : 'stop' }] } });
      });
      await page.goto('/');
      const result = await page.evaluate(async (talent) => {
        const paths = [
          '/src/services/storage/saveRepository.ts',
          '/src/domain/drafts.ts',
          '/src/tests/fixtures/world.ts',
          '/src/tests/fixtures/worldviewBrowser.ts',
          '/src/presets/settings.ts',
        ];
        const [
          { SaveRepository },
          { createTurnDraft },
          { worldState },
          { book, action },
          { storyMode, readPresetSettings },
        ] = await Promise.all(paths.map((path) => import(path)));
        await book('WB_TALENT_BASE_281');
        const repo = await SaveRepository.open();
        try {
          const state = worldState();
          state.protagonist.customTalent = talent;
          await repo.create(state);
          await repo.saveDraft(
            createTurnDraft(state.saveId, state.revision, 'custom-talent-wire', 'opening', '去街角看看'),
            null
          );
          const accepted = await action('story');
          return {
            story: accepted.story.narrative,
            selected: storyMode(readPresetSettings()),
            talent: (await repo.load(state.saveId)).protagonist.customTalent,
          };
        } finally {
          repo.close();
        }
      }, customTalent);
      expect(result).toEqual({ story, selected: preset, talent: customTalent });
      expect(sent).toHaveLength(1);
      const wire = sent[0];
      const messages: { role: string; content?: string }[] = JSON.parse(wire).messages;
      const roles = (key: string) => messages.filter((m) => m.content?.includes(key)).map((m) => m.role);
      await info.attach('talent-delivery.json', {
        body: JSON.stringify({
          preset,
          requests: sent.length,
          bytes: Buffer.byteLength(wire),
          talentRoles: roles(marker),
          foundationRoles: roles('WB_TALENT_BASE_281'),
        }),
        contentType: 'application/json',
      });
      // book() 使用同一标记作为书名和常驻条目内容。小猫 2.1.9 把游戏资料装入工具返回值。
      expect(wire.split(marker).length - 1).toBe(1);
      expect(wire).toMatch(/留意街灯照亮的文字 \\+u007b\\+u007buser}}。/);
      expect(wire.split('WB_TALENT_BASE_281').length - 1).toBe(2);
      const source = preset === 'meowssiah-219' ? 'tool' : 'user';
      expect(roles(marker)).toEqual([source]);
      expect(roles('WB_TALENT_BASE_281')).toEqual([source]);
    }
  );
}
