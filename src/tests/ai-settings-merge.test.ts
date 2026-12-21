import { describe, expect, it } from 'vitest';
import { defaultAiConfig, newChannel, removeChannel } from '../services/ai/configuration';
import { credentialId } from '../services/ai/credentials';
import { AiConfigConflict, mergeAiDraft, storedDraft } from '../ui/settings/aiDraftMerge';

function fixture() {
  const config = defaultAiConfig();
  const channel = { ...newChannel(), id: 'one', name: '一', defaultModel: 'old' };
  config.channels = [channel];
  config.routes.story = { channelId: 'one', modelId: 'old' };
  const before = [{ id: 'one', session: null, persistent: 'fixture' }];
  const base = storedDraft(config, before);
  const mine = structuredClone(base), latest = structuredClone(base), now = structuredClone(before);
  return { base, mine, latest, before, now, merge: () => mergeAiDraft(base, mine, latest, before, now) };
}
describe('AI 设置三方合并', () => {
  it('Vertex 的令牌、Express 密钥和其他服务商分别读取，同一个渠道切换认证方式也不会复用凭据', () => {
    const { base } = fixture();
    const standard = { ...newChannel('vertex'), id: 'one', defaultModel: 'gemini-test' };
    const express = { ...standard, vertex: { auth: 'apiKey' as const, projectId: '', location: 'global' } };
    const credentials = [
      { id: credentialId(standard), session: 'session-token', persistent: null },
      { id: credentialId(express), session: null, persistent: 'express-key' },
      { id: 'one', session: null, persistent: 'other-key' },
    ];
    expect(storedDraft(base.config, credentials).keys.one).toBe('other-key');
    base.config.channels = [standard];
    expect(storedDraft(base.config, credentials)).toMatchObject({
      keys: { one: 'session-token' }, remember: { one: false }, presets: { one: 'vertex' },
    });
    base.config.channels = [express];
    expect(storedDraft(base.config, credentials)).toMatchObject({ keys: { one: 'express-key' }, remember: { one: true } });
    expect(storedDraft(base.config, []).remember.one).toBe(false);
  });
  it('另一标签页记住 Express 密钥后，当前会话仍优先使用临时密钥，换密钥也不会默认持久化', () => {
    const { base: { config } } = fixture();
    const channel = { ...newChannel('vertex'), id: 'one', vertex: { auth: 'apiKey' as const, projectId: '', location: 'global' } };
    config.channels = [channel];
    const credentials = [{ id: credentialId(channel), session: 'tab-key', persistent: 'other-tab-key' }];
    const saved = storedDraft(config, credentials);
    expect(saved).toMatchObject({ keys: { one: 'tab-key' }, remember: { one: false } });
    const mine = structuredClone(saved);
    mine.keys.one = 'new-tab-key';
    expect(mergeAiDraft(saved, mine, saved, credentials, credentials)).toMatchObject({
      write: ['one'], draft: { keys: { one: 'new-tab-key' }, remember: { one: false } },
    });
  });
  it('另一标签页换了 Vertex 认证方式时不能把新令牌写进 Express 的密钥位置', () => {
    const { base } = fixture();
    const standard = { ...newChannel('vertex'), id: 'one', defaultModel: 'gemini-test' };
    base.config.channels = [standard];
    const before = [{ id: credentialId(standard), session: 'old-token', persistent: null }];
    const saved = storedDraft(base.config, before);
    const mine = structuredClone(saved), latest = structuredClone(saved);
    mine.keys.one = 'new-token';
    latest.config.channels[0].vertex!.auth = 'apiKey';
    latest.keys.one = '';
    expect(() => mergeAiDraft(saved, mine, latest, before, before)).toThrow(AiConfigConflict);
  });
  it('即使草稿错误地保留了记住密钥标记，OAuth 访问令牌也只写入会话', () => {
    const { mine, merge } = fixture();
    mine.config.channels = [{ ...newChannel('vertex'), id: 'one', defaultModel: 'gemini-test' }];
    mine.keys.one = 'new-token';
    expect(merge()).toMatchObject({ write: ['one'], draft: { remember: { one: false }, keys: { one: 'new-token' } } });
  });
  it('合并同一渠道的独立字段，同时保留额外渠道和模型分配', () => {
    const { mine, latest, merge } = fixture();
    mine.config.channels[0].name = '改名';
    latest.config.channels[0].parameters.temperature = 0.4;
    latest.config.routes.story.modelId = 'new';
    latest.config.channels.push({ ...newChannel(), id: 'other' });
    const result = merge();
    expect(result.draft.config.channels).toHaveLength(2);
    expect(result.draft.config.channels[0]).toMatchObject({ name: '改名', parameters: { temperature: 0.4 } });
    expect(result.draft.config.routes.story.modelId).toBe('new');
    expect(result.write).toEqual([]);
  });
  it('助手独立选模与另一标签的正文改动分别保留，不重写渠道或凭据', () => {
    const { mine, latest, merge } = fixture();
    mine.config.routes.assistant = { mode: 'independent', channelId: 'one', modelId: 'help' };
    latest.config.routes.story.modelId = 'story';
    const result = merge();
    expect(result.draft.config.routes.assistant).toEqual(mine.config.routes.assistant);
    expect(result.draft.config.routes.story).toEqual(latest.config.routes.story);
    expect(result.draft.config.channels).toEqual(latest.config.channels);
    expect(result.write).toEqual([]);
  });
  it('保留来自两侧的不同新渠道', () => {
    const { mine, latest, merge } = fixture();
    mine.config.channels.push({ ...newChannel(), id: 'two' });
    latest.config.channels.push({ ...newChannel(), id: 'three' });
    expect(merge().draft.config.channels.map(c => c.id)).toEqual(['one', 'three', 'two']);
  });
  it('同一渠道字段或同一模型分配冲突时不签发写入', () => {
    for (const field of ['name', 'route']) {
      const { mine, latest, merge } = fixture();
      if (field === 'name') {
        mine.config.channels[0].name = 'mine'; latest.config.channels[0].name = 'other';
      } else {
        mine.config.routes.story.modelId = 'mine'; latest.config.routes.story.modelId = 'other';
      }
      expect(merge).toThrow(AiConfigConflict);
    }
  });
  it('记住状态、端点和删除渠道不得覆盖已轮换的持久密钥', () => {
    for (const edit of ['remember', 'endpoint', 'delete', 'key']) {
      const { mine, now, merge } = fixture();
      now[0].persistent = 'rotated';
      if (edit === 'remember') mine.remember.one = false;
      if (edit === 'endpoint') mine.config.channels[0].baseUrl = 'https://api.example.org/v1';
      if (edit === 'delete') mine.config = removeChannel(mine.config, 'one');
      if (edit === 'key') mine.keys.one = 'edited';
      expect(merge).toThrow(AiConfigConflict);
    }
  });
  it('各自有效的默认模型和路由修改合并后仍须有可用模型', () => {
    const { mine, latest, merge } = fixture();
    // One editor relies on the old channel default; the other relies on the old explicit model.
    mine.config.routes.story.modelId = '';
    latest.config.channels[0].defaultModel = '';
    expect(merge).toThrow(AiConfigConflict);
  });
  it('同一密钥和保存位置的相同修改可以合并', () => {
    const { mine, latest, now, merge } = fixture();
    mine.keys.one = latest.keys.one = 'same-new';
    now[0].persistent = 'same-new';
    expect(merge().draft.keys.one).toBe('same-new');
  });
  it('渠道删除遇到并发的新任务引用时拒绝提交', () => {
    const { mine, latest, merge } = fixture();
    mine.config = removeChannel(mine.config, 'one');
    latest.config.routes.phoneGroup = { mode: 'independent', channelId: 'one', modelId: 'm' };
    expect(merge).toThrow(AiConfigConflict);
  });
  it('远端删除渠道后，其他任务的跟随设置仍可保存', () => {
    const { base, mine, latest, merge } = fixture();
    for (const state of [base, mine, latest]) state.config.channels.push({ ...newChannel(), id: 'two' });
    latest.config = removeChannel(latest.config, 'one');
    latest.config.routes.story = { channelId: 'two', modelId: 'm' };
    mine.config.routes.phone = { mode: 'independent', channelId: 'two', modelId: 'm' };
    const result = merge();
    expect(result.draft.config.channels.map(channel => channel.id)).toEqual(['two']);
    expect(result.draft.config.routes.phone.mode).toBe('independent');
    expect(result.write).toEqual([]);
  });
});
