import { openingCities, openingCityIdentity, type OfficialCityId } from '../../domain/openingCity';

type City = 'home' | 'custom' | OfficialCityId;
export const musicLicense = 'https://creativecommons.org/licenses/by/4.0/';
const fma = 'https://freemusicarchive.org/music/';
const audio = import.meta.glob<string>('./tracks/*.mp3', { eager: true, import: 'default', query: '?url' });

export const officialMusic = ([
  ['home', 'Quest For Truth', 'Pamela Yuen', 'pamela-yuen/ambient-music-1/quest-for-truth/'],
  ['harbin', 'Winter In The Woods (Piano)', 'Zight', 'zight/single/winter-in-the-woods-piano/'],
  ['chongqing', 'Darkening of the Light', 'Mr Smith', 'mr-smith/studio-city/darkening-of-the-light/'],
  ['shanghai', 'Jazz Lounge Relaxing Background Music', 'AurosonMusic', 'aurosonmusic/single/jazz-lounge-relaxing-background-music/'],
  ['guangzhou', 'Relaxing Acoustic Guitar - "School Buses"', 'Matthew C. Wright', 'matthew-c-wright/dreamy-royalty-free-acoustic-guitar-sweater-weather/relaxing-acoustic-guitar-school-buses/'],
  ['beijing', 'Quiet Years (Less Is More Mix II)', 'Pamela Yuen', 'pamela-yuen/cinematic-orchestral-hybrid/quiet-years-less-is-more-mix-ii/'],
  ['hangzhou', 'Crystal Brook', 'Vlad Annenkov', 'vlad-annenkov/single/emotional-acoustic-guitar-strings-crystal-brookmp3/'],
  ['changsha', 'Dream Diary', 'Pamela Yuen', 'pamela-yuen/paws-for-a-while/dream-diary/'],
  ['sanya', 'Ocean', 'Lucien Kemper × Fachhochschule Dortmund', 'lucien-kemper/single/ocean-1/'],
  ['custom', 'One And Only', 'Pamela Yuen', 'pamela-yuen/piano-pieces/one-and-only-3/'],
] as const).map(([id, title, artist, path]) => ({
  id, title, artist, city: id === 'home' ? '首页' : id === 'custom' ? '自定义城市' : openingCities[id].name,
  source: path ? fma + path : undefined, url: audio['./tracks/' + id + '.mp3'],
}));
export type OfficialTrack = typeof officialMusic[number];
export type MusicScene = { id: string; official: City; label: string };
export function musicScene(save?: Parameters<typeof openingCityIdentity>[0]): MusicScene {
  if (!save) return { id: 'home', official: 'home', label: '首页' };
  const city = openingCityIdentity(save);
  if (city?.kind === 'official') return { id: city.id, official: city.id, label: city.name };
  return { id: city?.id ?? 'custom', official: 'custom', label: city?.name ?? '自定义城市' };
}
