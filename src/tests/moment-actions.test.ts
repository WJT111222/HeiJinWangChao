import { IDBFactory } from 'fake-indexeddb';
import { expect, it } from 'vitest';
import { composePrompt } from '../prompts/composer';
import { parsePartialWorld } from '../services/validation/partialOutputs';
import { backupSummary, parseBackup, serializeBackup } from '../services/storage/backup';
import { SaveRepository } from '../services/storage/saveRepository';
import { defaultSettings } from '../ui/settings/model';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';
import { worldResult, worldState } from './fixtures/world';
import type { MomentAction } from '../domain/momentActions';

async function fixture() {
  const repo = await SaveRepository.open('moment-actions', new IDBFactory());
  const initial = worldState();
  initial.npc['npc-a'].phoneContact = {status: 'known'};
  initial.npc.scene.phoneContact = {status: 'known'};
  await repo.create(initial);
  const opening = await completeDraft(repo);
  await repo.commitTurn(submission(opening, ''));
  const state = await repo.load(initial.saveId);
  const post = {
    type: 'PublishMoment' as const, commandId: 'previous', momentId: 'npc-river', npcId: 'npc-a',
    text: '雨后出门散步。', evidence: '公开见闻', at: state.worldClock,
  };
  const regular = await completeDraft(repo, { variables: await elapsedVariables(repo, '等十分钟', 600), world: worldResult([post]) });
  return { repo, ...await repo.commitTurn(submission(regular, '')) };
}

const publish = { kind: 'publish', id: 'player-post', text: '晚霞照在江面上。', imageDescription: '一张晚霞照片' } as const;
const like = { kind: 'like', id: 'player-like', momentId: 'npc-river', liked: true } as const;
const comment = { kind: 'comment', id: 'player-comment', momentId: 'npc-river', text: '附近的水位怎么样？' } as const;

it('发、改、删、赞与取消赞均可在回合前操作，写入的只有草稿且可备份', async () => {
  const {repo, state, draft} = await fixture();
  try {
    const add = await repo.changeMoment(state, draft, null, publish);
    const changed = await repo.changeMoment(state, add.draft, null, {...publish, text:'夜色落下。'});
    await expect(repo.changeMoment(state, add.draft, null, comment)).rejects.toMatchObject({code:'DRAFT_CONFLICT'});
    const liked = await repo.changeMoment(state, changed.draft, null, like);
    const unliked = await repo.changeMoment(state, liked.draft, null, {...like, liked:false});
    expect(unliked.draft.momentPending).toMatchObject([{id:publish.id, text:'夜色落下。'}]);
    expect(await repo.load(state.saveId)).toEqual(state);
    const file=await serializeBackup([{state, draft:unliked.draft, summary:backupSummary(state)}], '1.1');
    expect((await parseBackup(file)).entries[0]).toMatchObject({ok:true, draft:{momentPending:unliked.draft.momentPending}});
    const deleted = await repo.changeMoment(state, unliked.draft, null, {kind:'remove', id:publish.id});
    expect(deleted.draft.momentPending).toBeUndefined();
  } finally { repo.close(); }
});

it('同一回合使用锁定摘要，允许 NPC 点赞和回复，撤回保留操作并移除正式反应', async () => {
  const {repo, state, draft} = await fixture();
  try {
    let pending = draft;
    for (const action of [publish, like, comment]) pending = (await repo.changeMoment(state, pending, null, action)).draft;
    const bound = await repo.bindTurnAction(pending, '等十分钟', true, true, false, null);
    await expect(repo.changeMoment(state, bound, null, {kind:'remove', id:publish.id})).rejects.toMatchObject({code:'STORY_BUSY'});
    const scene = await elapsedVariables(repo, '等十分钟', 600);
    const ready = await completeDraft(repo, { variables: scene });
    const settings = defaultSettings();
    const input = { mode:'regular', state, settings, userInput:bound.userInput } as const;
    for (const stage of ['story', 'world'] as const) {
      const request = await composePrompt({...input, stage, draft:ready});
      expect(request.context.PLAYER_MOMENTS).toMatchObject([publish, like, comment]);
      expect(request.messages.map(message => message.content).join()).toContain(publish.text);
      if (stage === 'world') expect(request.context.PHONE_MOMENTS).toMatchObject({recent:expect.arrayContaining([expect.objectContaining({id:'npc-river',playerComments:[expect.objectContaining({id:comment.id,text:comment.text})]})])});
    }
    const entityDraft = {...ready, useEntityStage:true, variables:undefined, world:undefined,
      stageStatus:{...ready.stageStatus,entities:'pending' as const,variables:'pending' as const,world:'pending' as const}};
    expect((await composePrompt({...input,stage:'entities',draft:entityDraft})).context.PLAYER_MOMENTS).toMatchObject([publish,like,comment]);
    const disabled = await composePrompt({...input,stage:'story',draft:ready,settings:{...settings,phone:{momentsEnabled:false,loanReminderDays:3}}});
    expect(disabled.context.PLAYER_MOMENTS).toBeUndefined();

    const at = scene.commands[0].worldClock;
    const reactions = worldResult([
      {type:'LikeMoment', commandId:'npc-like', evidence:'看到熟人动态', momentId:publish.id,npcId:'npc-a',at},
      {type:'CommentMoment',commandId:'reply',evidence:'看到主角提问',momentId:'npc-river',npcId:'npc-a',at,text:'今天涨得不多。',replyToCommentId:comment.id},
      {type:'CommentMoment',commandId:'bad-reply',evidence:'错误引用测试',momentId:publish.id,npcId:'npc-a',at,text:'错误引用。',replyToCommentId:comment.id},
    ]);
    const result=await parsePartialWorld(JSON.stringify(reactions),state,ready);
    expect(result.settlement?.skipped).toMatchObject([{groupIndex:2,reason:'reference'}]);
    const candidate = await repo.saveDraft({...ready,draftRevision:ready.draftRevision+1,
      world:{...ready.world!,candidateRevision:ready.world!.candidateRevision+1,result}},ready.draftRevision);
    expect((await repo.load(state.saveId)).phone.moments).toEqual(state.phone.moments);
    const saved = await repo.commitTurn(submission(candidate,''));
    expect(saved.draft.momentPending).toBeUndefined();
    const official = saved.state.phone.moments!;
    expect(official.find(row=>row.id===publish.id)).toMatchObject({author:{kind:'protagonist'},npcLikes:['npc-a']});
    expect(official.find(row=>row.id==='npc-river')).toMatchObject({playerLiked:true,npcComments:[{replyToCommentId:comment.id}]});

    const deleted = await repo.changeMoment(saved.state,saved.draft,null,{kind:'delete',id:publish.id});
    expect(deleted.state.phone.moments!.some(row=>row.id===publish.id)).toBe(false);
    expect(deleted.state.memories).toEqual(saved.state.memories);
    expect(deleted.state.journal).toEqual(saved.state.journal);
    const undone=await repo.undoTurn({saveId:state.saveId,expectedRevision:deleted.state.revision,expectedDraft:deleted.draft,operationId:'undo-moments'});
    expect(undone.state.phone.moments).toEqual(state.phone.moments);
    expect(undone.draft.momentPending).toEqual([publish,like,comment]);
  } finally { repo.close(); }
});

it('提交失败和放弃候选都保留待结算操作，后续重新绑定可见同一操作', async () => {
  const {repo, state, draft}=await fixture();
  try {
    const added=await repo.changeMoment(state,draft,null,publish as MomentAction);
    const bound=await repo.bindTurnAction(added.draft,'等待片刻',true,true,false,null);
    await expect(repo.commitTurn(submission(bound,''))).rejects.toThrow();
    expect((await repo.loadDraft(state.saveId))?.momentPending).toEqual([publish]);
    await repo.deleteDraft(state.saveId,bound.draftRevision,bound,null);
    const reset=(await repo.loadDraft(state.saveId))!;
    expect(reset.momentPending).toEqual([publish]);
    expect(reset.userInput).toBe('');
    expect(await repo.load(state.saveId)).toEqual(state);
  } finally { repo.close(); }
});

it('纯过去回顾不提交当前朋友圈操作，保留给下一个普通回合', async () => {
  const {repo, state, draft}=await fixture();
  try {
    const added=await repo.changeMoment(state,draft,null,publish);
    const name = state.npc.scene.name + '的视角';
    const bound=await repo.bindTurnAction(added.draft,'从' + name + '回顾去年用餐的事。',true,true,false,null);
    const ready=await completeDraft(repo, {
      narrative: '那一年，店里还没有这张桌子。',
      world: {...worldResult(), visibleHooks: []},
      variables: {commands:[],unresolved:[],rejectedSuggestions:[]},
      variableGuide: [{group:'time',subjectHint:'time:retrospective',textEvidence:'回顾去年',
        observedFact:JSON.stringify({npcId:'scene',perspectiveRequest:name,pastRequest:'回顾去年',temporalScope:'past_only',currentPlotAdvances:false})}],
    });
    const world=await composePrompt({stage:'world',mode:'regular',state,draft:ready,userInput:bound.userInput,settings:defaultSettings()});
    expect(world.context.PLAYER_MOMENTS).toBeUndefined();
    const committed=await repo.commitTurn(submission(ready,''));
    expect(committed.state.worldClock).toBe(state.worldClock);
    expect(committed.state.phone.moments).toEqual(state.phone.moments);
    expect(committed.draft.momentPending).toEqual([publish]);
  } finally {repo.close();}
});
