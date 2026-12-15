import { describe, expect, it } from 'vitest';
import raw from '../../announcements/current.json?raw';
import release122 from '../../announcements/history/1.2.2.json?raw';
import release123 from '../../announcements/history/1.2.3.json?raw';
import release130 from '../../announcements/history/1.3.0.json?raw';
import release140 from '../../announcements/history/1.4.0.json?raw';
import release141 from '../../announcements/history/1.4.1.json?raw';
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
