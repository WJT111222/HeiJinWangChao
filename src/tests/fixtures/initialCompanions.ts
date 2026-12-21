import { creationStep, newCreation } from '../../ui/creation/model';
import { gameTime } from './game';

export const authoredCompanions = [
  ['北桥店主', '木工师傅', '旧日邻居', '北桥上修木船'],
  ['杏巷记者', '调查记者', '多年同事', '杏花巷查阅剪报'],
  ['河沿教练', '划艇教练', '学校旧友', '河岸训练划艇'],
].map(([name, identity, relationship, background], index) => ({
  id: index === 0 ? 'companion' : `companion-fixture-${index}`, brief: `${identity}的资料梗概`,
  fields: { name, identity, relationship, background, age: String(28 + index), appearance: `服饰 ${index}`,
    personality: `性格 ${index}`, skills: `技能 ${index}\n口述历史` },
}));

export function initialCompanionCreation(count: number) {
  // Fixed, pre-local-time V2 fixture (also used for cities without a confirmed zone).
  const form = newCreation();
  delete form.clockMode;
  return { ...form, saveId: 'save-a', step: creationStep.companion, worldClock: gameTime, openingTimePending: undefined,
    person: { name: '林舟', age: '31', gender: '女性', appearance: '', personality: '' },
    customProfession: '馆员', companions: authoredCompanions.slice(0, count) };
}

export function legacySingleCompanionCreation() {
  const { companions, ...form } = initialCompanionCreation(1);
  const { fields, brief } = companions[0];
  return { ...form, hasCompanion: true, companion: fields, companionBrief: brief };
}
