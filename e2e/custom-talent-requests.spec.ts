import { test, expect } from './helpers/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { conservativeTokens } from '../src/domain/worldbook/triggerSupport';
import corridor from '../src/presets/corridor/manifest.json' with { type: 'json' };
import controls from '../src/presets/resources/peinture-controls.json' with { type: 'json' };

const marker = 'TALENT_WIRE_527';
const optional = 'OPTIONAL_ENTRY_713';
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

const scenarios: { preset: string; limits?: { budgetCap?: number; contextTokens?: number }; tool?: string }[] = [
  { preset: 'heijin-native-story-delivery' },
  { preset: 'peinture-1118' },
  { preset: 'meowssiah-219' },
  { preset: 'huluhulu-120' },
  { preset: corridor.id },
  { preset: 'meowssiah-219', limits: { budgetCap: 0 }, tool: 'soliumbra_reply' },
  { preset: corridor.id, limits: { contextTokens: 1 }, tool: 'output_everything_here' },
];

for (const { preset, limits, tool } of scenarios) {
  test(
    preset + (limits ? ' 可选预算耗尽仍发送完整天赋和常驻资料' : ' 实际正文请求保留一份冻结天赋，世界书与自定义定义均不进入系统指令'),
    { tag: '@ui-webkit' },
    async ({ page }, info) => {
      await page.addInitScript(
        ({ selected, script, packages }) => {
          if (window !== window.top) return;
          const options =
            selected === 'heijin-native-story-delivery'
              ? {
                  enabled: false,
                  selected: null,
                  packages: { [selected]: { version: '1', entries: {}, scripts: { [script]: { enabled: true } } } },
                }
              : { enabled: true, selected, packages };
          localStorage.setItem('heijin.story-presets.v1', JSON.stringify(options));
        },
        {
          selected: preset,
          script: controls.mainScript,
          packages: preset === corridor.id && limits
            ? { [preset]: {
                version: corridor.version, entries: {}, scripts: {},
                scriptVariables: { [Object.keys(corridor.scriptEditions)[0]]: { toolTransport: true } },
              } }
            : {},
        }
      );
      const sent: string[] = [];
      const story = '林舟在路灯下看清了店铺的招牌。';
      // 沿用文学预设现有端到端测试的本机 HTTP 服务，避免路由拦截影响隔离沙箱的 Worker。
      const server = createServer(async (req, res) => {
        res.setHeader('Access-Control-Allow-Origin', 'http://127.0.0.1:5174');
        res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers'] ?? '*');
        res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
        if (req.method !== 'POST') {
          res.writeHead(req.method === 'OPTIONS' ? 204 : 405).end();
          return;
        }
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk);
        const text = Buffer.concat(chunks).toString('utf8');
        sent.push(text);
        const body = JSON.parse(text);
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
        res
          .writeHead(200, { 'Content-Type': 'application/json' })
          .end(JSON.stringify({ choices: [{ message, finish_reason: tool ? 'tool_calls' : 'stop' }] }));
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      try {
        const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/v1';
        await page.goto('/');
        const result = await page.evaluate(
          async ({ talent, url, limits, optional }) => {
            const paths = [
              '/src/services/storage/saveRepository.ts',
              '/src/domain/drafts.ts',
              '/src/tests/fixtures/world.ts',
              '/src/tests/fixtures/worldviewBrowser.ts',
              '/src/presets/settings.ts',
              '/src/services/ai/configuration.ts',
              '/src/services/ai/credentials.ts',
              '/src/ui/settings/model.ts',
              '/src/workflows/storyStage.ts',
              '/src/services/storage/worldbookLibrary.ts',
              '/src/services/worldbook/injection.ts',
            ];
            const [
              { SaveRepository },
              { createTurnDraft },
              { worldState },
              { book },
              { storyMode, readPresetSettings },
              { defaultAiConfig, newChannel },
              { CredentialVault },
              { defaultSettings },
              { StoryStage },
              { WorldbookLibrary },
              { recentInjections },
            ] = await Promise.all(paths.map((path) => import(path)));
            await book('WB_TALENT_BASE_281');
            const { library } = await WorldbookLibrary.open();
            try {
              const { release } = await library.createBook('街角');
              const revised = await library.reviseBook(
                release.bookId,
                { add: [{ entryId: 'extra', keys: ['街角'], content: optional }] },
                { baseVersionId: release.versionId }
              );
              if (!revised.ok || !(await library.setEnabled(release.bookId, true)).ok) throw Error('启用普通书失败');
              if (limits && !(await library.savePreferences({ ...(await library.preferences()), ...limits })).ok)
                throw Error('保存世界书预算失败');
            } finally {
              library.close();
            }
            const repo = await SaveRepository.open();
            try {
              const state = worldState();
              state.protagonist.customTalent = talent;
              await repo.create(state);
              const draft = await repo.saveDraft(
                createTurnDraft(state.saveId, state.revision, 'custom-talent-wire', 'opening', '去街角看看'),
                null
              );
              const config = defaultAiConfig();
              const channel = newChannel('openai');
              channel.baseUrl = url;
              config.channels = [channel];
              config.routes.story = { channelId: channel.id, modelId: 'story' };
              const vault = new CredentialVault(sessionStorage, localStorage);
              vault.set(channel.id, 'mock-talent-key');
              const settings = defaultSettings();
              settings.prompts.actionOptions = false;
              settings.prompts.minNarrativeChars = 5;
              settings.runtime.streamStory = false;
              const accepted = await new StoryStage(repo).generate({
                draft,
                settings,
                config,
                vault,
                onFailureSaved: () => {},
              });
              return {
                story: accepted.story.narrative,
                report: recentInjections()[0],
                selected: storyMode(readPresetSettings()),
                talent: (await repo.load(state.saveId)).protagonist.customTalent,
              };
            } finally {
              repo.close();
            }
          },
          { talent: customTalent, url, limits, optional }
        );
        const { report, ...accepted } = result;
        expect(accepted).toEqual({ story, selected: preset, talent: customTalent });
        expect(sent).toHaveLength(1);
        const wire = sent[0];
        const { messages, tools }: { messages: { role: string; content?: string }[]; tools?: { function: { name: string } }[] } =
          JSON.parse(wire);
        const roles = (key: string) => messages.filter((m) => m.content?.includes(key)).map((m) => m.role);
        await info.attach('talent-delivery.json', {
          body: JSON.stringify({
            preset,
            requests: sent.length,
            limits,
            tools: tools?.map((item) => item.function.name),
            included: report.included,
            wireTokens: report.wireTokens,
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
        expect(wire.split('去街角看看').length - 1).toBe(1);
        expect(wire.split(optional).length - 1).toBe(limits ? 0 : 1);
        expect(report).toMatchObject({ channel: 'story', included: limits ? 0 : 1, wireTokens: conservativeTokens(wire) });
        if (limits) {
          expect(report.budget).toMatchObject({ ...limits, hard: 0 });
          expect(tools?.map((item) => item.function.name)).toContain(tool);
        }
        const content = messages.find((m) => m.content?.includes(marker))!.content!;
        const block = content.match(/<STABLE_GAME_CONTEXT>([\s\S]*?)<\/STABLE_GAME_CONTEXT>/)![1];
        const context = JSON.parse(source === 'tool' ? JSON.parse('"' + block + '"') : block);
        expect(context.PROTAGONIST_TALENT.definition).toEqual(customTalent);
      } finally {
        server.close();
      }
    }
  );
}
