import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { builtInPresets, canResumeWriting, captureStoryWriting, resolveStoryPreset } from '../presets/library';
import { defaultSettings } from '../ui/settings/model';
import { defaults, menu, oracle219Edits } from '../presets/meowssiah219/config';
import { oracle219Definition as definition, previousOracle219Version } from '../presets/meowssiah219/definition';
import { oracleDefinition } from '../presets/meowssiah/definition';
import { readPresetSettings, presetSettingsKey } from '../presets/settings';
import { defaults as oldDefaults } from '../presets/meowssiah/config';
import { readLiteraryResponse } from '../presets/spreset/readLiteraryResponse';
import { assemblePreset } from '../presets/messages';
import { presetMacros } from '../presets/macros';
import { scriptOrder } from '../presets/scriptOrder';
import { composePrompt } from '../prompts/composer';
import { orderResponse, orderSamples } from './fixtures/toolOrder';
import { SaveRepository } from '../services/storage/saveRepository';
import { talentPromptInput } from './fixtures/talentPrompt';
import { createTurnDraft, rerollStory } from '../domain/drafts';

const prompts = defaultSettings().prompts;
const signal = new AbortController().signal;
describe('神域文学配置、权利清单与处理器', () => {
  it('固定组件及文学版本逐字节吻合', async () => {
    const path = new URL('../../experiments/meowssiah219/', import.meta.url);
    const manifest = JSON.parse(await readFile(new URL('SOURCES.json', path), 'utf8'));
    for (const [file, sha] of Object.entries(manifest.localFiles))
      expect(
        createHash('sha256')
          .update(await readFile(new URL(file, path)))
          .digest('hex'),
      ).toBe(sha);
    expect(definition.version).toContain(
      createHash('sha256').update(Object.values(manifest.localFiles).join('')).digest('hex'),
    );
  });
  it('2.1.9-3 原件保留，游戏适配只接管四个输出条目', async () => {
    const raw = await readFile(new URL('../presets/meowssiah219/v2.1.9-3.json', import.meta.url));
    const original = JSON.parse(raw.toString('utf8'));
    const pack = await resolveStoryPreset({ definition });
    expect(createHash('sha256').update(raw).digest('hex')).toBe('1158d862e2dfbfd0a045ff48f1187fa70ac5f8eb4f9d1bc203a661984bcc4f42');
    const sourceIds = new Set(original.prompt_order.find((table: { character_id: number }) => table.character_id === 100001)
      .order.map((row: { identifier: string }) => row.identifier));
    const retained = pack.entries.filter(entry => sourceIds.has(entry.identifier));
    expect(retained).toHaveLength(50);
    expect(pack.entries).toHaveLength(52);
    expect(pack.data.extensions?.regex_scripts).toHaveLength(8);
    expect(scriptOrder(pack.scripts)).toHaveLength(2);
    expect(scriptOrder(pack.scripts).every(script => !script.enabled)).toBe(true);
    for (const [index, script] of pack.scripts.entries())
      expect(script.content).toBe(original.extensions.tavern_helper.scripts[index].content);
  });
  it('两个版本有独立入口、资源和方案版本', async () => {
    expect(builtInPresets.filter(p => p.id.startsWith('meowssiah')).map(p => p.id)).toEqual(['meowssiah', 'meowssiah-219']);
    const old = await resolveStoryPreset({ definition: oracleDefinition });
    const current = await resolveStoryPreset({ definition });
    expect(old.entries).not.toEqual(current.entries);
    expect(oldDefaults().version).not.toBe(defaults().version);
    expect(() => oracle219Edits(oldDefaults())).toThrow('方案版本或设置不适用');
    expect(oracle219Edits(defaults()).version).toBe(definition.version);
    expect(await captureStoryWriting({ definition: oracleDefinition }, prompts))
      .not.toEqual(await captureStoryWriting({ definition }, prompts));
  });
  it('2.1.9-3 旧配置版本升级后保留玩家改写', () => {
    const edited = oracle219Edits({ ...defaults(), version: previousOracle219Version,
      entries: { 'catgod-direction': { content: '合成自定义要求' } }, sampling: { top_p: 0.71 } });
    expect(edited).toMatchObject({ version: definition.version,
      entries: { 'catgod-direction': { content: '合成自定义要求' } }, sampling: { top_p: 0.71 } });
    const stored = { enabled: true, selected: definition.id,
      packages: { [definition.id]: { ...edited, version: previousOracle219Version } } };
    const settings = readPresetSettings({ getItem: key => key === presetSettingsKey ? JSON.stringify(stored) : null });
    expect(settings.packages[definition.id]).toEqual(edited);
  });
  it('发行沙箱静态包含原件输出预处理函数', async () => {
    const original = JSON.parse(await readFile(new URL('../presets/meowssiah219/v2.1.9-3.json', import.meta.url), 'utf8'));
    const processor = await readFile(new URL('../../experiments/meowssiah219/originalOutput.mjs', import.meta.url), 'utf8');
    expect(processor).toContain(original.extensions.SPreset.OutputPreprocessing.script.trim().replace(/;$/, ''));
    const build = (await import('../../experiments/meowssiah219/build.mjs')).oracleAssets();
    expect(build['source/originalOutput.mjs']).toBe(processor);
    expect(build['sandbox.html']).toContain('meowssiah-219');
  });
  it('原版行动引用宏读取本轮真实玩家输入', () => {
    const macros = presetMacros('林舟', '沈宁', () => 0, '翻开账册');
    expect(macros.expand('{{lastUserMessage}} {{trim}}')).toBe('翻开账册 ');
    expect([...macros.unknown]).toEqual([]);
  });
  it('等效配置、关闭条目的改写、有效采样、提示词和互斥', async () => {
    const pack = await resolveStoryPreset({ definition }),
      base = await captureStoryWriting({ definition }, prompts);
    const edits = defaults();
    const off = menu.find((row) => !pack.entries.find((e) => e.identifier === row.id)!.enabled)!;
    edits.entries[off.id] = { enabled: false, content: '未启用的合成文本' };
    edits.sampling = { top_p: pack.sampling.top_p };
    const writing = () => captureStoryWriting({ definition, overrides: edits }, prompts);
    expect(await writing()).toEqual(base);
    edits.sampling.top_p = 0.51;
    expect(await canResumeWriting(base, await writing(), { definition, overrides: edits })).toBe(false);
    edits.sampling = {};
    edits.entries['catgod-direction'] = { content: '用短句写雨声' };
    expect(await writing()).not.toEqual(base);
    for (const row of menu.filter((r) => r.group === '主文风选择')) edits.entries[row.id] = { enabled: true };
    await expect(writing()).rejects.toThrow('同组');
  });
  it('历史过滤发生在发送副本，正式历史、知识和当前行动保持独立', async () => {
    const pack = await resolveStoryPreset({ definition });
    const materials = {
      user: '林舟',
      char: '沈宁',
      markers: {},
      history: [
        { role: 'assistant' as const, content: '先前正文<think_nya>旧附注</think_nya>' },
        { role: 'user' as const, content: '翻开账册' },
      ],
    };
    const first = assemblePreset(pack, materials),
      second = assemblePreset(pack, materials);
    expect(second).toEqual(first);
    expect(first.history).toEqual([
      { role: 'assistant', content: '先前正文' },
      { role: 'user', content: '翻开账册' },
    ]);
    expect(materials.history[0].content).toContain('旧附注');
    expect(first.unknownMacros).toEqual([]);
    expect(first.messages.map(message => message.content).join('\n')).not.toMatch(/\{\{(?:trim|lastUserMessage)\}\}/iu);
  });
  it.each(['exploration', 'adventure'] as const)('%s 的三个变量阶段不受猫神选择或纸条内容影响', async kind => {
    for (const mode of ['opening', 'regular'] as const) {
      for (const stage of ['entities', 'variables', 'world'] as const) {
        const input = talentPromptInput(stage, mode);
        input.state.playMode = kind === 'adventure' ? { kind, cityWorldview: '虚构城市的街道' } : { kind };
        const native = await composePrompt(input, null);
        const oracle = await composePrompt({ ...input, oracleNote: '仅供正文使用的合成纸条' }, { definition });
        expect(oracle).toEqual(native);
      }
    }
  });
  for (const protocol of ['openai', 'deepseek', 'gemini', 'anthropic'] as const)
    for (const stream of [false, true])
      it(protocol + (stream ? ' SSE' : ' JSON') + ' 纯文本、竞争正文和终端身份', async () => {
        for (const name of ['thought–plain', 'prose–tool', 'tool']) {
          const sample = orderSamples(protocol, stream).find((row) => row.name === name)!;
          const f = orderResponse(protocol, stream, sample);
          const outcome = readLiteraryResponse(
            new Response(f.body),
            protocol,
            signal,
            'soliumbra_reply',
            'game_content',
            {},
            ['think_nya'],
          );
          if (name === 'thought–plain') {
            const result = await outcome;
            expect(result.call).toBeUndefined();
            expect(result.reasoning).toBeTruthy();
          } else await expect(outcome).rejects.toThrow();
        }
      });
});

describe('小纸条与候选共用存储事务', () => {
  it('旧编辑冲突、刷新、取消与替换中的纸条', async () => {
    const db = 'oracle-note-' + crypto.randomUUID();
    let repo = await SaveRepository.open(db);
    try {
      const input = talentPromptInput('story', 'regular'),
        { state } = input;
      const draft = createTurnDraft(
        state.saveId,
        state.revision,
        'oracle-note',
        'regular',
        '核对账册',
        false,
        false,
        false,
      );
      const backup = { state, draft };
      await repo.importBackup(backup, (await repo.compareBackup(backup)).confirmation);
      const empty = await repo.readOracleNote(state.saveId);
      const first = await repo.writeOracleNote(state.saveId, empty, '第一次', true);
      await expect(repo.writeOracleNote(state.saveId, empty, '冲突', true)).rejects.toThrow();
      const next = await repo.writeOracleNote(
        state.saveId,
        first,
        '另一次',
        true,
      );
      const stored = (await repo.loadDraft(state.saveId))!,
        lease = await repo.prepareWorldview(stored, false);
      const story = {
        turnKind: 'regular' as const,
        narrative: '一幕',
        summary: '已核对',
        variableGuide: [],
        actionOptions: [],
      };
      const candidate = rerollStory(stored, story, await captureStoryWriting({ definition }, prompts));
      await expect(
        repo.saveDraft(candidate, stored.draftRevision, AbortSignal.abort(), stored, lease, next.note!.id),
      ).rejects.toThrow();
      repo.close();
      repo = await SaveRepository.open(db);
      expect((await repo.readOracleNote(state.saveId)).note).toEqual(next.note);
      await repo.saveDraft(candidate, stored.draftRevision, undefined, stored, lease, first.note!.id);
      expect((await repo.readOracleNote(state.saveId)).note).toEqual(next.note);
      expect((await repo.load(state.saveId)).revision).toBe(state.revision);
    } finally {
      repo.close();
    }
  });
});
