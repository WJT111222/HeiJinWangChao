import type { Creation } from '../../ui/creation/model';

// Synthetic cast, scene, and inventory for the reported San Francisco clock pair.
const startAt = '1980-09-15T18:00:00-07:00';
const endAt = '1980-09-15T18:20:00-07:00';
const timeZone = 'America/Los_Angeles';
const form = {
  city: 'custom', cityConfirmed: true,
  customCity: {
    id: 'geo-gn-5391959', name: '旧金山', region: '美国 · 加利福尼亚州',
    geography: {
      country: { code: 'US', name: '美国' }, admin1: { code: 'CA', name: '加利福尼亚州' },
      source: 'geonames', dataVersion: 'fixture', timeZone,
    },
  },
  person: { name: '林舟', age: '30', gender: '男性', appearance: '', personality: '' },
  customProfession: '司机', openingPreference: '1980 年 9 月 15 日 18:00，从旧金山市区开始。',
  hasCompanion: true,
  companions: ['陈安', '王宁', '李文'].map((name, index) => ({
    id: index ? `companion-${index}` : 'companion',
    fields: { name, age: '28', identity: '旅伴', appearance: '', personality: '', skills: '', background: '', relationship: '朋友' },
  })),
} satisfies Partial<Creation>;

const narrative = '【旁白】1980 年 9 月 15 日傍晚六点，林舟与陈安、王宁和李文在旧金山市区的汽车旅馆碰面。'
  + '林舟清点了四千三百美元现金，宣布成立桃花帮，由自己担任老大。陈安和王宁各自收好了外套。谈话结束时，钟表指向六点二十分。';
const story = `<thinking>本幕结束。</thinking><正文>${narrative}</正文><短期记忆>旅馆会面并成立桃花帮。</短期记忆><变量规划>${JSON.stringify([
  { group: 'time', subjectHint: 'time:opening', observedFact: JSON.stringify({ startAt, endAt }) },
])}</变量规划>`;
const commands = (lines: string[]) => `<thinking>记录本幕变化。</thinking>\n<说明>记录本幕变化。</说明>\n<命令>\n${lines.join('\n')}\n</命令>`;
const entities = `<接触者>${JSON.stringify(form.companions.map(c => c.id))}</接触者>\n` + commands([
  `set locations[sf_taohua_motel] = {"name":"汽车旅馆","parentId":"${form.customCity.id}"}`,
  'set organizations[taohua_gang] = {"name":"桃花帮","kind":"gang","description":"在旧金山成立","protagonistRelation":"创建者与老大","relationHistory":[],"keyNpcIds":[],"currentTaskIds":[],"industries":[]}',
  ...form.companions.flatMap(({ id }) => [
    `set npc[${id}].locationId = "sf_taohua_motel"`,
    `set npc[${id}].onScene = true`,
    `set npc[${id}].lastInteractionAt = "${endAt}"`,
  ]),
]);
const variables = commands([
  `set worldClock = {"at":"${startAt}","timeZone":"${timeZone}","locationId":"sf_taohua_motel"}`,
  `set worldClock = {"at":"${endAt}","timeZone":"${timeZone}","locationId":"sf_taohua_motel","elapsedSeconds":1200}`,
  'set opening.initialState = {"weatherText":"旧金山黄昏","environmentText":"市区汽车旅馆房间","balances":[{"account":{"currencyId":"USD","kind":"cash"},"amount":430000}],"expectedIncomes":[]}',
  'set protagonist = {"profession":"桃花帮老大","professionDescription":"组建并管理桃花帮","professionLongTermImpact":"开始独立经营自己的势力","healthText":"身体健康","emotionText":"沉稳"}',
  'set protagonist.locationId = "sf_taohua_motel"',
  'set organizations[taohua_gang].protagonistRelation = {"relation":"创建者与老大","reason":"开局成立组织","faction":{"action":"bind","position":"老大","bondText":"由主角组建并统领"}}',
  ...form.companions.slice(0, 2).map(({ id, fields }, i) =>
    `set items[coat_${i}] = {"name":"${fields.name}的外套","category":"top","quantity":1,"ownerRef":{"kind":"npc","id":"${id}"},"conditionText":"完好"}`),
]);
const world = JSON.stringify({ worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] });

export const sfOpening = {
  form, startAt, endAt, timeZone, narrative, story, entities, variables, world,
  badVariables: variables.replaceAll('-07:00', '-08:00'),
};

const later = endAt.replace('18:20', '18:35');
export const sfReroll = {
  endAt: later,
  story: story.replace(endAt, later).replace('六点二十分', '六点三十五分'),
  entities: entities.replaceAll(endAt, later),
  variables: variables.replace(/^set worldClock.*\n/gm, ''),
};
