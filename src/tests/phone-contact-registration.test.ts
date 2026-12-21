import { describe, expect, it } from 'vitest';
import { commitCommands, type DomainCommand } from '../domain/commands';
import { createTurnDraft, rerollStory, startStageAttempt } from '../domain/drafts';
import { checkEntityCommands } from '../domain/entityCandidate';
import { parseEntities, parseTextVariables } from '../services/validation/aiOutputs';
import { npc } from './fixtures/game';
import { historyState } from './fixtures/history';
import { variableTextEnvelope } from './fixtures/variableReply';
import { worldState } from './fixtures/world';

function fixture() {
  const state = { ...worldState(), journal: historyState(1).journal, revision: 1, turnNumber: 1 };
  const draft = rerollStory(createTurnDraft(state.saveId, state.revision, 'register-contacts', 'regular', '把顾医生添加到联系人。'), {
    turnKind: 'regular', narrative: '你在书桌旁整理安排，并把顾医生添加为联系人。', summary: '登记联系人。', variableGuide: [],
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
