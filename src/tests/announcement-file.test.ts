import { describe, expect, it } from 'vitest';
import raw from '../../announcements/current.json?raw';
import release122 from '../../announcements/history/1.2.2.json?raw';
import release123 from '../../announcements/history/1.2.3.json?raw';
import release130 from '../../announcements/history/1.3.0.json?raw';
import release140 from '../../announcements/history/1.4.0.json?raw';
import release141 from '../../announcements/history/1.4.1.json?raw';
import release142 from '../../announcements/history/1.4.2.json?raw';
import release145 from '../../announcements/history/1.4.5.json?raw';
import release150 from '../../announcements/history/1.5.0.json?raw';
import lock from '../../package-lock.json';
import { presetSeriesCatalog } from '../presets/families';
import { version } from '../../package.json';
import { PRODUCT_VERSION } from '../app/product';
import { announcement as builtin } from '../ui/notices/announcement';
import { parseAnnouncement } from '../services/notices/announcement';

// 合并后会被自动写入 Cloudflare KV；这里保证不合法的公告过不了 npm run check。
describe('announcements/current.json', () => {
  it('passes the same validation the Worker and client use', () => {
    const announcement = parseAnnouncement(raw);
    expect(announcement).toBeDefined();
    expect(announcement?.version).not.toMatch(/^builtin-/);
    expect(announcement?.version).toBe(PRODUCT_VERSION.slice(1));
    expect(PRODUCT_VERSION).toBe(`V${version}`);
    expect(announcement).toEqual(builtin);
    expect(announcement?.title).toMatch(/^【更新公告】\d{4}-\d{2}-\d{2} · /u);
    expect(announcement?.title).toContain(PRODUCT_VERSION);
    expect(announcement?.updates[0]).toMatch(/^【更新须知】/u);
    expect(announcement?.updates.slice(1, -1).every(update => /^· (新增|优化)：/u.test(update))).toBe(true);
    expect(announcement?.updates.at(-1)).toMatch(/^【API 消耗说明】/u);
  });
  it('publishes V1.5.1 with the same versions as the product, lockfile and preset selector', () => {
    const current = parseAnnouncement(raw)!;
    expect([version, lock.version, lock.packages[''].version, current.version]).toEqual(Array(4).fill('1.5.1'));
    expect(current.title).toBe('【更新公告】2026-12-31 · 《黑金王朝》V1.5.1 正式更新');
    expect(current.theme).toBe('一城灯火，万般笔意');
    const changes = current.updates.join('\n');
    expect(changes).toContain('设置 → 文学预设');
    expect(changes).toContain('旧版仍可选，各版调整分开保存');
    for (const [id, label, previous] of [
      ['peinture-1228', '1228 sexuelle', 'peinture-1203'],
      ['huluhulu-125', 'v1.2.5', 'huluhulu-120'],
      ['creation-corridor-091-3', 'v0.91_3', 'creation-corridor-086'],
    ]) {
      const series = presetSeriesCatalog.find(item => item.versions.some(row => row.id === id))!;
      expect(series.versions).toContainEqual({ id, label });
      expect(series.versions.map(row => row.id)).toContain(previous);
      expect(changes).toContain(series.name);
      expect(changes).toContain(label);
    }
    expect(changes).toContain('默认只带入共有开关');
    expect(changes).toContain('自愈词库');
    expect(changes).toContain('只读内置文本、三个可编辑的自定义槽');
    expect(current.message).toMatch(/\n\n王朝未央，来日方长。$/u);
    expect(current.message).toBe('我曾经很喜欢用各种各样的笔触去描绘我们彼此的生活，尝试着用不同的文风，写出不同的意境与故事。写得含蓄些，便将经年的思念藏进一封通篇只谈天气与近况的书信里，写得热烈些，便让那个写信的人赶在信件抵达之前，风尘仆仆地出现在朝思暮想的那扇门前。我曾赋予我们截然不同的出身与际遇，也曾将我们的故事安放在相隔甚远的年代与国度，乐此不疲地构想着人生的种种可能。直到后来，偶然翻阅起那些散落在岁月里的旧稿，才恍然发觉，原来在这千言万语、百般故事之下，始终藏着同一个小小的私心。我只是嫌这一生太短，便借着手中的一支笔，与你多过了几辈子。\n\n王朝未央，来日方长。');
    expect(current.message).not.toBe(parseAnnouncement(release150)?.message);
  });
  it('explains backup boundaries before opening V1.5.1', () => {
    const first = parseAnnouncement(raw)!.updates[0];
    for (const text of ['V1.5.0 的有效存档可以继续游玩', '等生成、结算和写入结束', '到存档馆导出重要存档',
      '在「历史存档」单独导出要保留的收藏节点', '自定义世界书、天赋模板、预设和设置请另存',
      '助手配置和会话不随游戏存档导出', '关闭旧标签页再打开新版', '切勿清除站点数据']) {
      expect(first).toContain(text);
    }
  });
  it('archives the V1.5.0 assistant, international start and backup instructions', () => {
    const current = parseAnnouncement(release150);
    expect(current?.version).toBe('1.5.0');
    expect(current?.title).toBe('【更新公告】2026-12-21 · 《黑金王朝》V1.5.0 正式更新');
    expect(current?.theme).toBe('浮生相伴，万界启程');
    expect(current?.updates[0]).toContain('【更新须知】V1.4.5 的有效存档可以继续游玩。');
    expect(current?.updates[0]).toContain('到存档馆导出重要存档，并在「历史存档」单独导出要保留的收藏节点。');
    const update = (needle: string) => current?.updates.find(item => item.includes(needle));
    expect(update('「API 设置」')).toContain('助手配置和会话仅保存在本机当前浏览器，游戏存档导出不包含这些内容。');
    expect(update('国际开局默认采用 V3.0 全球篇')).toContain('官方世界书版本随存档绑定');
    expect(update('存档内容由 V16 升至 V17，主存档库由 18 升至 22')).toContain('V1.4.5 无法再打开升级后的库');
    expect(update('另一个空白浏览器配置')).toContain('导入升级前的备份');
    expect(current?.message).toBe("这世间有绵延万里的山河，有隔海相望的国度，有无数座在不同的时刻迎来日出与黄昏的城市。百年间多少兴衰更迭，多少人来去匆匆，又有多少不为世人所知的故事，散落在漫长的岁月里。如今，世界已徐徐展开，浮生亦将与你同行。或许有朝一日，你会踏遍山川湖海，见证一个时代的落幕；又或许，你只是择一座喜欢的城市住下，在某个寻常的傍晚买些酒菜，沿着走过无数次的街道慢慢回家。\n\n王朝未央，来日方长。");
  });
  it('archives the V1.4.5 companion and rollback instructions separately', () => {
    const previous = parseAnnouncement(release145);
    expect(previous?.version).toBe('1.4.5');
    expect(previous?.title).toBe('【更新公告】2026-12-17 · 《黑金王朝》V1.4.5 正式更新');
    expect(previous?.theme).toBe('同一段日子，两个人的故事');
    expect(previous?.updates[0]).toContain('【更新须知】旧存档仍按后宫模式继续，无需重新开局。想体验纯爱模式，请另开新档。');
    expect(previous?.updates[0]).toContain('到存档馆导出重要存档，并在「历史存档」单独导出要保留的收藏节点。');
    expect(previous?.updates.find(item => item.includes('V1.4.2 无法再打开升级后的库'))).toContain('另一个空白浏览器配置');
    expect(previous?.message).toMatch(/平静。\n\n王朝未央，来日方长。$/u);
    expect(previous?.message).not.toEqual(builtin.message);
  });
  it('archives the V1.4.2 upgrade instructions and keeps the closing message separate', () => {
    const previous = parseAnnouncement(release142);
    expect(previous?.version).toBe('1.4.2');
    expect(previous?.title).toBe('【更新公告】2026-12-15 · 《黑金王朝》V1.4.2 正式更新');
    expect(previous?.updates[0]).toContain('【更新须知】存档内容升级至 V16，兼容 V10 至 V15 的存档，无需重新开局。');
    const update = (needle: string) => previous?.updates.find(item => item.includes(needle));
    expect(update('主存档库由 14 升至 16')).toContain('V1.4.1 无法读取 V16 存档');
    expect(update('世界书库由 4 升至 5')).toContain('另一个空白浏览器配置');
    expect(update('三名初始同伴')).toContain('旧单同伴草稿和开局包');
    expect(update('本机天赋库')).toContain('每个角色最多一种');
    expect(update('小剧场 V2')).toContain('旧作沿用原背景');
    expect(update('保留已写部分')).toContain('番外不会改写主线');
    expect(previous?.message).toContain('王朝未央，来日方长。');
    expect(builtin.message).not.toEqual(previous?.message);
  });
  it('archives the dated V1.4.1 announcement separately', () => {
    const previous = parseAnnouncement(release141);
    expect(previous?.version).toBe('1.4.1');
    expect(previous?.title).toMatch(/^【更新公告】\d{4}-\d{2}-\d{2} · 《黑金王朝》V1\.4\.1 正式更新$/u);
    expect(previous).not.toEqual(builtin);
  });
  it('archives the dated V1.4.0 announcement separately', () => {
    const previous = parseAnnouncement(release140);
    expect(previous?.version).toBe('1.4.0');
    expect(previous?.title).toMatch(/^【更新公告】\d{4}-\d{2}-\d{2} · 《黑金王朝》V1\.4\.0 正式更新$/u);
    expect(previous).not.toEqual(builtin);
  });
  it.each([['1.2.2', release122], ['1.2.3', release123], ['1.3.0', release130]])('archives version %s separately', (archivedVersion, source) => {
    const previous = parseAnnouncement(source);
    expect(previous?.version).toBe(archivedVersion);
    expect(previous?.title).toBe(`《黑金王朝》V${archivedVersion} 正式更新`);
    expect(previous).not.toEqual(builtin);
  });
});
