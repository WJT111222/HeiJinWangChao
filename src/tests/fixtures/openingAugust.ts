import { sfOpening as sf } from './openingSanFrancisco';

// Keep the two reported clock pairs verbatim. Other people, assets and dialogue are synthetic.
const startAt = '1980-08-15T14:00:00-07:00';
const endAt = '1980-08-15T14:15:00-07:00';
const objectPair = `set worldClock = {"at":"1980-08-15T14:00:00-07:00","timeZone":"America/Los_Angeles","locationId":"motel-taohua-base"}
set worldClock = {"at":"1980-08-15T14:15:00-07:00","timeZone":"America/Los_Angeles","locationId":"motel-taohua-base","elapsedSeconds":900}`;
const mixedPair = `set worldClock = "1980-08-15T14:00:00-07:00"
set worldClock = {"at":"1980-08-15T14:15:00-07:00","timeZone":"America/Los_Angeles","locationId":"motel-taohua-base"}`;

const narrative = '【旁白】1980 年 8 月 15 日下午两点，林舟与陈安、王宁和李文在旧金山的桃花汽车旅馆碰面。'
  + '林舟名下有这家旅馆和四千三百美元现金，宣布成立桃花帮，由自己担任老大。陈安和王宁各自收好了外套。散会时已是两点一刻。';
const story = sf.story.replace(sf.narrative, narrative).replace(sf.startAt, startAt).replace(sf.endAt, endAt);
const entities = sf.entities.replaceAll('sf_taohua_motel', 'motel-taohua-base').replaceAll(sf.endAt, endAt)
  .replace('汽车旅馆', '桃花汽车旅馆');
const asset = { kind: 'property', name: '桃花汽车旅馆', ownerRef: { kind: 'protagonist', id: 'protagonist' },
  currencyId: 'USD', estimatedValue: 11000000, acquiredAt: startAt, source: '原有房产', statusText: '经营中',
  locationId: 'motel-taohua-base', ownershipText: '主角全资所有' };
const variables = sf.variables.replaceAll('sf_taohua_motel', 'motel-taohua-base')
  .replace('旧金山黄昏', '旧金山午后').replace(/^set worldClock.*\nset worldClock.*$/m, objectPair)
  .replace('</命令>', `set economy.properties[motel-asset] = ${JSON.stringify(asset)}\n</命令>`);

export const augustOpening = {
  ...sf, startAt, endAt, narrative, story, entities, variables, mixedVariables: variables.replace(objectPair, mixedPair),
  form: { ...sf.form, openingPreference: '1980 年 8 月 15 日 14:00，从旧金山的桃花汽车旅馆开始。' },
};
