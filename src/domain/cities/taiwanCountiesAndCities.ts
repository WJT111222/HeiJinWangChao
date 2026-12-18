// 内政部国土测绘中心县市界线（COUNTY_MOI_1090820）中的 COUNTYCODE、COUNTYNAME。
// https://github.com/kiang/taiwan_basecode/blob/1bb75f9ba7a81f201c3c5356c486f30bae961d1a/county/geo/20200820.json
export const taiwanRegion = '台湾';
export const taiwanCountiesAndCities = [
  ['63000', '臺北市', 'municipality'],
  ['65000', '新北市', 'municipality'],
  ['68000', '桃園市', 'municipality'],
  ['66000', '臺中市', 'municipality'],
  ['67000', '臺南市', 'municipality'],
  ['64000', '高雄市', 'municipality'],
  ['10017', '基隆市', 'city'],
  ['10018', '新竹市', 'city'],
  ['10020', '嘉義市', 'city'],
  ['10002', '宜蘭縣', 'county'],
  ['10004', '新竹縣', 'county'],
  ['10005', '苗栗縣', 'county'],
  ['10007', '彰化縣', 'county'],
  ['10008', '南投縣', 'county'],
  ['10009', '雲林縣', 'county'],
  ['10010', '嘉義縣', 'county'],
  ['10013', '屏東縣', 'county'],
  ['10014', '臺東縣', 'county'],
  ['10015', '花蓮縣', 'county'],
  ['10016', '澎湖縣', 'county'],
  ['09020', '金門縣', 'county'],
  ['09007', '連江縣', 'county'],
] as const;

// 保留资料中的正式写法。搜索时仅转换本目录名称用到的字。
const simplified: Readonly<Record<string, string>> = {
  臺: '台', 灣: '湾', 園: '园', 義: '义', 蘭: '兰', 縣: '县',
  雲: '云', 東: '东', 蓮: '莲', 門: '门', 連: '连',
};
export const taiwanSearchText = (text: string) => text.replace(/[臺灣園義蘭縣雲東蓮門連]/gu, char => simplified[char]);
