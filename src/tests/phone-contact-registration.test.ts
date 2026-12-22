import { describe, expect, it } from 'vitest';
import { commitCommands, type DomainCommand } from '../domain/commands';
import { createTurnDraft, rerollStory, startStageAttempt } from '../domain/drafts';
import { checkEntityCommands } from '../domain/entityCandidate';
import { parseEntities, parseTextVariables, validateWorldCandidate } from '../services/validation/aiOutputs';
import { parsePartialEntities } from '../services/validation/partialOutputs';
import { selectVariableDomains } from '../prompts/variableDomains';
import { defaultSettings } from '../ui/settings/model';
import { captureRequest } from './fixtures/promptRequestScenarios';
import { organizationDomainFixture } from './fixtures/organizationDomainScenarios';
import { npc } from './fixtures/game';
import { historyState } from './fixtures/history';
import { variableTextEnvelope } from './fixtures/variableReply';
import { worldDraft, worldState } from './fixtures/world';

function fixture() {
  const state = { ...worldState(), journal: historyState(1).journal, revision: 1, turnNumber: 1 };
  const draft = rerollStory(createTurnDraft(state.saveId, state.revision, 'register-contacts', 'regular', '把顾医生添加到联系人。'), {
    turnKind: 'regular', narrative: '你在书桌旁整理资料。', summary: '整理资料。', variableGuide: [],
  });
  return { state, draft };
}

const body = (...lines: string[]) => variableTextEnvelope('<命令>\n' + lines.join('\n') + '\n</命令>');
const contact = (id: string, status = 'known') => `set npc[${id}].phoneContact = {"status":"${status}"}`;

describe('联系人命令', () => {
  it('场外人物可直接登记，且不会被标为本幕出场', async () => {
    const { state, draft } = fixture();
    const result = await parseEntities('<接触者>[]</接触者>' + body(contact('npc-a')), state, draft);
    const projected = checkEntityCommands(state, draft, result.contactedNpcIds, result.commands);
    expect(projected.npc['npc-a']).toMatchObject({ onScene: false, phoneContact: { status: 'known' } });
    expect(projected.npc['npc-a'].appearedInStory).toBeUndefined();
    expect(projected.contactNpcIds).toEqual(['npc-a']);
    expect(state.npc['npc-a'].phoneContact).toBeUndefined();
  });

  it('主角与现场接受联系人命令且保留其他人物字段的阶段权限', async () => {
    const { state, draft } = fixture();
    const scene = startStageAttempt(draft, ['variables']);
    const result = await parseTextVariables(body(contact('npc-a')), state, scene);
    expect(result.commands).toMatchObject([{ type: 'UpdateNpc', npcId: 'npc-a', changes: { phoneContact: { status: 'known' } } }]);
    await expect(parseTextVariables(body('set npc[npc-a].locationId = null'), state, scene)).rejects.toMatchObject({ code: 'permission' });
  });

  it('旧登记命令单独生效，重复登记只留下一个稳定 ID', () => {
    const { state, draft } = fixture();
    const register: DomainCommand = { type: 'RegisterContact', commandId: 'register', npcId: 'npc-a', reason: '玩家要求添加', evidence: '行动' };
    const commands = [register, { ...register, commandId: 'register-again' }];
    const result = commitCommands(state, draft.turnId, state.revision, commands);
    expect(result.npc['npc-a'].phoneContact).toEqual({ status: 'known' });
    expect(result.contactNpcIds).toEqual(['npc-a']);
    expect(commitCommands(result, draft.turnId, state.revision, commands)).toEqual(result);
  });

  it('同批合法创建人物后可立即登记，未知人物引用仍被拒绝', async () => {
    const { state, draft } = fixture();
    const { id, ...person } = npc('new-contact');
    const result = await parseEntities(`<接触者>["${id}"]</接触者>` + body(
      `set npc[${id}] = ${JSON.stringify(person)}`, contact(id),
    ), state, draft);
    const projected = checkEntityCommands(state, draft, result.contactedNpcIds, result.commands);
    expect(projected.npc[id].phoneContact).toEqual({ status: 'known' });
    expect(projected.contactNpcIds).toContain(id);
    await expect(parseEntities('<接触者>[]</接触者>' + body(contact('missing')), state, draft))
      .rejects.toMatchObject({ details: { domainRule: 'missing_person' } });
  });
});

describe('场外联系人建档与恢复', () => {
  it.each(['ordinary', 'special'] as const)('%s 场外人物先建档后登记与建档内联状态等效', async kind => {
    const { state, draft } = fixture();
    const { id, ...base } = { ...npc('remote-contact'), onScene: false, name: '林宁' };
    const person = kind === 'ordinary' ? base : { ...base, kind, detailedBackground: '研究员',
      activeGoals: [], habits: [], longTermMemories: [], offscreenTaskIds: [] };
    const create = (extra = {}) => 'set npc[' + id + '] = ' + JSON.stringify({ ...person, ...extra });
    const header = '<接触者>[]</接触者>';

    const separate = await parsePartialEntities(header + body(create(), contact(id)), state, draft);
    const inline = await parsePartialEntities(header + body(create({ phoneContact: { status: 'known' } })), state, draft);
    expect(separate.contactedNpcIds).toEqual([]);
    expect(inline.contactedNpcIds).toEqual([]);
    expect(separate.settlement?.skipped ?? []).toEqual([]);
    expect(inline.settlement?.skipped ?? []).toEqual([]);
    const projected = checkEntityCommands(state, draft, [], separate.commands);
    const direct = checkEntityCommands(state, draft, [], inline.commands);
    expect(projected.npc[id]).toEqual(direct.npc[id]);
    expect(projected.npc[id]).toMatchObject({ kind, onScene: false, phoneContact: { status: 'known' } });
    expect(projected.npc[id]).not.toHaveProperty('appearedInStory');
    expect(projected.contactNpcIds).toEqual([id]);
    expect(direct.contactNpcIds).toEqual(projected.contactNpcIds);
  });

  it('旧版联系人命令再次登记失效联系人，保留注记且不要求新理由', async () => {
    const { state, draft } = fixture();
    state.npc['npc-a'].phoneContact = { status: 'invalid', note: '旧联系方式失效' };
    state.contactNpcIds = ['npc-a'];
    const result = await parseEntities('<接触者>[]</接触者>' + body(
      'set npc[npc-a].contact = {}', 'set npc[npc-a].contact = {"reason":"兼容旧回复"}',
    ), state, draft);
    const projected = checkEntityCommands(state, draft, [], result.commands);
    expect(projected.npc['npc-a']).toEqual({
      ...state.npc['npc-a'], phoneContact: { status: 'known', note: '旧联系方式失效' },
    });
    expect(projected.contactNpcIds).toEqual(['npc-a']);
  });
});

it('保留 World 的场外建档与联系人阶段权限', () => {
  const { state } = fixture();
  const command = { type: 'CreateNpc', commandId: 'world-person', evidence: '场外人物',
    npc: { ...npc('world-person'), onScene: false, affinity: 0 } };
  const output = { worldCommands: [command], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] };
  const draft = { ...worldDraft(), baseSaveRevision: state.revision };
  expect(validateWorldCandidate(output, state, draft).worldCommands).toEqual([command]);
  expect(() => validateWorldCandidate({ ...output, worldCommands: [
    { ...command, npc: { ...command.npc, phoneContact: { status: 'known' } } },
  ] }, state, draft)).toThrow(expect.objectContaining({ code: 'permission',
    details: expect.objectContaining({ worldRule: 'actor_permission', fieldPath: 'worldCommands.0.npc.phoneContact' }),
  }));
});

it.each(['opening', 'regular'] as const)('%s 出站正文、人物、现场收到联系人规则和玩家原话', async mode => {
  const { state, draft } = organizationDomainFixture('exploration', mode === 'opening' ? 0 : 2, [], []);
  const userInput = '请把长期未见的顾医生添加为联系人，不用安排见面。';
  const stages = ['story', 'entities', 'variables'] as const;
  const [story, entities, variables] = await Promise.all(stages.map(async stage => {
    const selection = stage === 'story' ? undefined : selectVariableDomains(state, draft, stage);
    const captured = await captureRequest({
      stage, mode, state, draft: { ...draft, userInput }, userInput, settings: defaultSettings(), domains: selection?.domains,
    }, 'openai');
    const { messages } = JSON.parse(captured.request.body);
    const text = JSON.stringify(messages);
    expect(text).toContain(userInput);
    expect(text).not.toContain('正文登记或玩家明确要求时，可');
    return text;
  }));
  expect(story).toContain('无需安排见面、互动或交换联系方式');
  expect(entities).toContain('玩家明确要求添加且未登记或已失效时，本阶段应写');
  expect(entities).toContain('场外人物保持onScene=false，不列入接触者，不视为出场');
  expect(variables).toContain('玩家明确要求且人物与实体阶段遗漏时，应按PLAYER_ACTION补登已建档人物');
});
