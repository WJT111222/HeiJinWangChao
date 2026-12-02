import { expect, it, vi } from 'vitest';
import { createSystemConfig, initializeSystem } from '../domain/systemFlow/templates';
import type { SystemTemplateId } from '../domain/systemFlow/schema';
import { initializeSystemDoll } from '../domain/systemFlow/doll';
import { systemFlowBlock } from '../prompts/systemFlow';
import { composePrompt } from '../prompts/composer';
import { promptOverridesKey } from '../prompts/overrides';
import { event, npc } from './fixtures/game';
import { talentPromptInput } from './fixtures/talentPrompt';

const stages = ['story', 'entities', 'variables', 'world'] as const;
const featureIds = ['clown', 'red', 'doll', 'doll_entities', 'doll_world'] as const;
function fixture(id: SystemTemplateId, stage: typeof stages[number]) {
  const input = talentPromptInput(stage, 'regular');
  input.state.system = initializeSystem(createSystemConfig(id));
  if (id === 'doll') initializeSystemDoll(input.state);
  return input;
}

it('模板的 V2 自定义说明只进入本存档所属阶段；自定义系统不继承内置能力', async () => {
  const overrides = Object.fromEntries(featureIds.map(id => ['system_flow.' + id, '【自定义模板说明·' + id + '】']));
  vi.stubGlobal('localStorage', { getItem: (key: string) => key === promptOverridesKey ? JSON.stringify({ overrides }) : null });
  try {
    for (const id of ['faction', 'checkin', 'clown', 'red', 'doll', 'custom'] as const) {
      for (const stage of stages) {
        const result = await composePrompt(fixture(id, stage), null);
        const rule = id === 'doll' && (stage === 'entities' || stage === 'world') ? 'doll_' + stage
          : (stage === 'story' || stage === 'variables') && ['clown', 'red', 'doll'].includes(id) ? id : undefined;
        for (const [source, text] of Object.entries(overrides)) {
          const index = result.messageSources.findIndex(ids => ids.includes(source));
          if (source === 'system_flow.' + rule) {
            expect(result.messages[index]?.content).toBe(text);
            expect(result.modules.find(m => m.id === source)?.customized).toBe(true);
          } else expect(index).toBe(-1);
        }
      }
    }
  } finally { vi.unstubAllGlobals(); }
});

it('自定义配置即使带有旧模板遗留字段，实际系统上下文也不会赋予灵偶身份', () => {
  const input = fixture('custom', 'story');
  input.state.system!.specialFeatures = { doll: { name: '旧配置', appearance: '旧文字', personality: '旧性格' } };
  const data = JSON.parse(systemFlowBlock(input, '').split('\n')[1]);
  expect(data).not.toHaveProperty('doll');
  expect(JSON.stringify(data)).not.toContain('旧配置');
});

it('红颜现场给出有效人物候选中明确成年的女性 ID，邻近的未成年和未知档都不在待选列表', async () => {
  const input = fixture('red', 'variables');
  input.state.npc['npc-a'].gender = 'female';
  input.state.npc['npc-a'].age = 18;
  input.state.npc.scene.gender = 'female';
  input.state.npc.scene.age = 17;
  input.state.npc.unknown = { ...npc('unknown'), gender: 'female' };
  input.state.npc.male = { ...npc('male'), gender: 'male', age: 34 };
  const newWoman = { ...npc('new-woman'), gender: 'female' as const, age: 31 };
  input.draft!.entities = { storyRevision: input.draft!.storyRevision, validation: 'structural', requestRevision: 0,
    candidateRevision: 1, contactedNpcIds: [newWoman.id],
    result: { commands: [{ type: 'CreateNpc', commandId: 'create-new-woman', evidence: '她当场自我介绍。', npc: newWoman }],
      rejectedSuggestions: [], unresolved: [] } };
  input.draft!.stageStatus.entities = 'ready';
  const scene = await composePrompt(input, null);
  expect(scene.context.SYSTEM_TASK_TARGET_IDS).toEqual(['npc-a', newWoman.id]);
  const block = JSON.parse(scene.messages.find(message => message.content.startsWith('<SYSTEM_FLOW>'))!.content.split('\n')[1]);
  expect(block.commands.find((command: string) => command.startsWith('set system.proposeTask'))).toContain('npcId,participantNpcIds?');
  input.state.system!.lastIssuedAt = input.state.worldClock;
  expect((await composePrompt(input, null)).context).not.toHaveProperty('SYSTEM_TASK_TARGET_IDS');
});

it('灵偶叙事以主角已知快照为据，场外收不到她的角色资料、私人记忆和已接受的人物候选', async () => {
  const story = fixture('doll', 'story');
  const id = story.state.system!.specialFeatures.doll!.npcId!;
  const secret = '尚未传出的保险库实际位置';
  const known = '主角仅收到搬迁传闻';
  story.state.events['rumour'] = { ...event('rumour'), title: secret,
    protagonistKnowledge: { worldUpdateTurnId: 'turn-a', title: known, notice: '二手消息', knowledgeKind: 'reported' } };
  const result = await composePrompt(story, null);
  expect(JSON.stringify(result.context.KNOWN_EVENTS)).toContain(known);
  expect(JSON.stringify(result.context.KNOWN_EVENTS)).not.toContain(secret);
  const rules = result.messages[result.messageSources.findIndex(ids => ids.includes('system_flow.doll'))].content;
  expect(rules).toContain('KNOWN_EVENTS');
  expect(rules).toContain('转述和猜测');
  const privateBlock = result.messages.find(message => message.content.startsWith('<SYSTEM_FLOW>'))!;
  expect(privateBlock.content).not.toContain(secret);
  expect(JSON.parse(privateBlock.content.split('\n')[1]).doll).toMatchObject({ npcId: id, affinity: story.state.npc[id].affinity });

  const world = fixture('doll', 'world');
  const evidence = '仅主角与灵偶知道的这次交谈';
  world.draft!.entities!.contactedNpcIds.push(id);
  world.draft!.entities!.result.commands.push({ type: 'UpdateNpc', npcId: id, commandId: 'doll-mood', expectedRevision: world.state.revision,
    evidence, changes: { relationshipText: '和主角相处自在' } });
  const projected = await composePrompt(world, null);
  expect(projected.context.SAVE_STATE).not.toHaveProperty(['npc', id]);
  expect(JSON.stringify(projected.context.NPC_CONTEXT)).not.toContain(id);
  expect(JSON.stringify(projected.context.OFFSCREEN_STATE)).not.toContain(id);
  expect(JSON.stringify(projected.messages)).not.toContain(evidence);
  expect(world.state.npc[id].protagonistOnly).toBe(true);
});
