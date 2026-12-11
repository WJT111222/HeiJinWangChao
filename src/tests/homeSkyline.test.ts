import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { CITY, CUSTOM_CITY_TINT, ORDER, customSkyline, recolorDaySkyline, saveCity, skyline } from '../ui/home/skyline';
it('八城固定种子可重复，不把玩家文本拼入装饰SVG',()=>{
 for(const c of ORDER){expect(skyline(c)).toBe(skyline(c));expect(skyline(c)).toContain('viewBox="0 0 1200 160"');}
 expect(new Set(ORDER.map(c=>skyline(c))).size).toBe(8);
});
it('官方城市只从明确标题末尾识别人生起点，不猜测当前位置',()=>{
 for(const c of ORDER){expect(saveCity(`人物 · ${CITY[c][0]}`)).toBe(c);expect(saveCity(`人物·${CITY[c][0]} `)).toBe(c);}
 expect(saveCity('重庆人的旅程 · 苏州')).toBeUndefined();expect(saveCity('北京人的旅程 · 重庆')).toBe('cq');expect(saveCity('未命名')).toBeUndefined();
});
it('城市特效与元信息沿用设计稿',()=>{
 expect(skyline('cq')).toContain('home-train');expect(skyline('hrb')).toContain('home-snow');
 expect(skyline('sh')).not.toContain('home-train');expect(CITY.gz).toEqual(['广州','GUANGZHOU · 23°07′N','早茶 · 榕荫 · 珠江']);
});

it('默认生成的八城与自定义城市 SVG 字节延续原样，可供封面、车票及创角继续使用', () => {
  const sha = (svg: string) => createHash('sha256').update(svg).digest('hex');
  expect(ORDER.map(city => sha(skyline(city)))).toEqual([
    '48acbfe1887fcd4d581ff555ffe12c03936c54712a32a9a0b631722d5f8e6b5f',
    'be1e3a9ca76e76fce86caeedfd0368030b329eb0be05e9631681611857d39d94',
    '5f2b6e51de925492d8d5857b2a987386a54fb77dda6131d197c14c2ef84827ea',
    '6bdb904a45d05a692327e6cea3795342b507f831ec6986f4391209b3b2c5b3d1',
    'c425309204a65d9f108dbed02914df48cfa708011186729f481b27887a53b634',
    '79c5bea70a6b6f9812241e31a6718785ca9c7daf19dcacfe1b9cfa2b3dc15c16',
    'c736740cdbf27aee967c569a8cab8ca7fcb23181a3c184128433a82c2e37e109',
    '72f19ae14b93494d3908007300ae7917f111c63b7004d659605724bde83ba62b',
  ]);
  expect([110000, 320500, 330200].map(seed => sha(customSkyline(seed)))).toEqual([
    '8af807a92e55ac9f804ed19aa9024a43014349c9c1efad9820c61ed27f6f8104',
    '1475989f791f672d7fb8a6cc1a51cd8acf9f7d398c9d2a1f98d2e3638e6deff0',
    '185b9f5dd8f142e1b75e61364d1ac87089b403a67ccb8543ebc0c5e497ef8d93',
  ]);
});

it('日间换色按相对亮度及窗灯混色，保留亮色、透明度、短色值和其他属性', () => {
  const marks = '<rect fill="#000000" stroke="#121820" opacity=".5" data-fill="#121820"/>';
  const accents = '<path fill="#404040" stroke="#F2DDA0"/><rect fill="#333" stroke="none"/><g fill="#01020380"/>';
  expect(recolorDaySkyline(marks + accents, '#7FA7A0'))
    .toBe('<rect fill="#556660" stroke="#74857f" opacity=".5" data-fill="#121820"/>' + accents);
  expect(recolorDaySkyline(marks + accents, '#7FA7A0', .6))
    .toBe('<rect fill="#3d4a4e" stroke="#4f5c60" opacity=".5" data-fill="#121820"/>' + accents);
});

it('游戏贴图可以单独控制长沙烟花、三亚旧月亮与哈尔滨自带飘雪', () => {
  const options = { fit: 'meet' as const, moon: false, fireworks: false };
  expect(skyline('cs', '', false, options)).not.toContain('class="firework"');
  expect(skyline('cs', '', false, { ...options, fireworks: true })).toContain('class="firework"');
  const sanya = skyline('sy', '', false, options);
  expect(sanya).not.toContain('<circle cx="840" cy="30"');
  expect(sanya).toContain('class="waves"');
  expect(sanya).toContain('preserveAspectRatio="xMidYMax meet"');
  expect(skyline('hrb', '', false, options)).not.toContain('home-snow');
});

it('官方和自定义城市按需叠加屋檐与地面薄雪，日间换色不影响雪线', () => {
  const options = { fit: 'meet' as const, settledSnow: true, daylight: { tint: CUSTOM_CITY_TINT, windowLight: .4 } };
  const snowcap = '<g class="skyline-snowcap" fill="none" stroke="#f6f8fa"';
  for (const city of ORDER) {
    const svg = skyline(city, '', false, options);
    expect(svg).toContain(snowcap);
    expect(svg.split(snowcap)[1]).toMatch(/<path d="M\d+\.\d [\d.]+H[\d.]+ .* M1 \d+H1199"/);
    expect(skyline(city)).not.toContain(snowcap);
  }
  const custom = customSkyline(320500, '', options);
  expect(custom).toContain(snowcap);
  expect(custom).toContain('M1 140H1199');
  expect(custom.replace(/<g class="skyline-snowcap".*?<\/g>/, ''))
    .toBe(recolorDaySkyline(customSkyline(320500, '', { fit: 'meet' }), CUSTOM_CITY_TINT, .4));
});
