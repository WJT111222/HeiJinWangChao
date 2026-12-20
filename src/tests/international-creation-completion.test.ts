import { afterEach, expect, it, vi } from 'vitest';
import { createSystemConfig } from '../domain/systemFlow/templates';
import { AiClient } from '../services/ai/client';
import { ProtocolSchema } from '../services/ai/configuration';
import { completeCreation } from '../services/ai/creationCompletion';
import { credentialId } from '../services/ai/credentials';
import { requestInspections } from '../services/ai/inspection';
import { stageResponses } from '../services/ai/stageResponses';
import { buildCreationState, creationStep, newCreation, professionProfile, selectProfession, type Creation } from '../ui/creation/model';
import { creationCompletionInput, creationEdition, talentCompletionInput } from '../ui/creation/useCreationCompletion';
import { defaultSettings } from '../ui/settings/model';
import { talentAi, talentJson } from './fixtures/talentAi';

function tokyo(): Creation {
  return {
    ...newCreation(), step: creationStep.city, playMode: 'adventure', city: 'custom', cityConfirmed: true,
    customCity: { id: 'geo-gn-1850147', name: '东京', region: '日本 · 东京都', geography: {
      source: 'geonames', dataVersion: '3.0.2', timeZone: 'Asia/Tokyo',
      country: { code: 'JP', name: '日本' }, admin1: { code: '40', name: '东京都' },
    } },
    cityDraft: { scope: 'international', inactive: { city: 'custom', cityIntro: '另一入口保留的城市介绍' } },
    cityIntro: '沿河的老街', customProfession: '馆员', background: '在中国长大，刚到日本工作。',
    person: { name: '林舟', age: '30', gender: '女性', appearance: '', personality: '' },
  };
}

afterEach(() => {
  requestInspections.clear();
  stageResponses.clear();
});

it.each(ProtocolSchema.options)('%s 国际冒险开局从创角表单到世界观补全，待定日期不指定中国', async protocol => {
  const form = tokyo();
  const input = creationCompletionInput('worldview', form)!;
  const { config, vault } = talentAi(protocol);
  const [channel] = config.channels;
  if (channel.vertex) channel.vertex.projectId = 'test-project';
  channel.parameters.maxOutputTokens = 8192;
  vault.set(credentialId(channel), 'synthetic-completion-key');
  const text = '桥边的街区。';
  const transport = vi.fn<typeof fetch>(async () => talentJson(protocol === 'vertex' ? 'gemini' : protocol, text));
  await expect(completeCreation(input, config, vault, {
    officialEdition: creationEdition(form), signal: new AbortController().signal,
  }, new AiClient(transport))).resolves.toEqual({ kind: 'worldview', text });
  expect(transport).toHaveBeenCalledTimes(1);
  const body = String(transport.mock.calls[0][1]?.body);
  expect(body.match(/｜V3\.0/gu)).toHaveLength(2);
  expect(body).not.toMatch(/默认现代中国|｜V2\.0|另一入口保留的城市介绍|geo-gn-|0001-01-01|Asia\/Tokyo/);
  const [record] = requestInspections.getSnapshot();
  expect(record).toMatchObject({ scope: { creationKind: 'worldview' }, outputTokenLimit: 8192 });
  expect(record.body).toEqual(JSON.parse(body));
  expect(JSON.parse(record.messages.find(message => message.role === 'user')!.content)).toMatchObject({
    cityName: '东京', cityDescription: '日本 · 东京都 · 沿河的老街', background: form.background, era: '由玩家开局设定决定，默认现代',
  });
});

it('城市补全允许目录候选和手填资料，不需要先发放 ID，未选城市不借用另一入口', () => {
  const candidate = { ...tokyo(), cityConfirmed: false };
  expect(creationCompletionInput('city', candidate)).toMatchObject({ cityName: '东京', cityRegion: '日本 · 东京都' });
  const empty = { ...candidate, customCity: undefined, cityIntro: '' };
  expect(creationEdition(empty)).toBe('v3');
  expect(creationCompletionInput('city', empty)).toBeUndefined();
  expect(creationCompletionInput('worldview', empty)).toMatchObject({ cityName: '尚未确定', cityDescription: '尚未确定' });
  const manual = { ...empty, manualCityDraft: { name: ' Victoria ', country: { code: 'SC', name: '塞舌尔' } } };
  expect(creationCompletionInput('city', manual)).toMatchObject({ cityName: 'Victoria', cityRegion: '塞舌尔' });
  expect(creationCompletionInput('worldview', manual)).toMatchObject({ cityName: 'Victoria', cityDescription: '塞舌尔' });
  expect(manual.customCity).toBeUndefined();
});

it('同名地点按所属地区区分，尊重明确的版本和年代，保留国内默认上下文', () => {
  const form = tokyo();
  const city = '东京（日本 · 东京都）';
  expect(creationCompletionInput('background', { ...form, step: creationStep.protagonist })).toMatchObject({ city });
  expect(creationCompletionInput('companion', { ...form, step: creationStep.companion, hasCompanion: true })).toMatchObject({ city });
  expect(creationCompletionInput('profession', { ...form, step: creationStep.profession })).toMatchObject({ city });
  expect(creationCompletionInput('system', { ...form, step: creationStep.playMode, systemConfig: createSystemConfig('custom') })).toMatchObject({ city });
  const talent = { name: '', coreDomain: '', mechanismName: '', introduction: '', mechanism: '', longTermImpact: '', boundary: '' };
  expect(talentCompletionInput(form, talent, '')).toMatchObject({ city });
  const fixed = { ...form, officialEdition: 'v2' as const, openingTimePending: undefined, worldClock: '2000-01-01T00:00:00+09:00' };
  expect(creationEdition(fixed)).toBe('v2');
  expect(creationCompletionInput('worldview', fixed)).toMatchObject({ cityName: '东京', era: fixed.worldClock });
  const china = { ...newCreation(), step: creationStep.city, playMode: 'adventure' as const, cityConfirmed: true };
  expect(creationEdition(china)).toBe('v2');
  expect(creationCompletionInput('worldview', china)).toMatchObject({ cityName: '重庆', era: '由玩家开局设定决定，默认现代中国' });
  expect(creationCompletionInput('profession', { ...china, step: creationStep.profession, customProfession: '馆员' })).not.toHaveProperty('city');
});

it('国际刑警预设按当地机构展示并建档，保留国内预设和自填经历', () => {
  const form = selectProfession(tokyo(), '刑警');
  const { description } = professionProfile(form);
  expect(description).toContain('当地警务机构');
  expect(buildCreationState(form, defaultSettings()).protagonist.professionDescription).toBe(description);
  expect(professionProfile(selectProfession(newCreation(), '刑警')).description).toContain('公安机关');
  const professionDescription = '曾在中国的公安机关工作。';
  expect(professionProfile({ ...tokyo(), professionDescription }).description).toBe(professionDescription);
});
