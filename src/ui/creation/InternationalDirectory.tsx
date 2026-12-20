import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { InternationalCity } from '../../domain/cities/international';
import type { InternationalCatalog } from '../../services/geography/catalog';
import { geographySearchKey } from '../../services/geography/normalize';

type Area = { code: string; name: string };
type Country = Awaited<ReturnType<InternationalCatalog['countries']>>[number];
const continents = [
  ['', '全部'], ['AS', '亚洲'], ['EU', '欧洲'], ['NA', '北美洲'], ['SA', '南美洲'],
  ['OC', '大洋洲'], ['AF', '非洲'], ['AN', '南极地区'],
];
const limit = 20;
type Page = {
  level: 'countries' | 'divisions' | 'cities';
  country?: Area;
  division?: Area;
  continent?: string;
  query: string;
  offset: number;
  scroll?: number;
  parent?: Page;
};
type List =
  | { kind: 'countries'; items: Country[] }
  | { kind: 'divisions'; items: Area[] }
  | { kind: 'cities'; items: InternationalCity[]; aliases: string[][]; divisions: boolean; hasMore: boolean };

async function loadPage(catalog: InternationalCatalog, page: Page, signal: AbortSignal): Promise<List> {
  const { level, country, division, query, offset } = page;
  if (level === 'countries') return { kind: level, items: await catalog.countries(query, page.continent, signal) };
  if (level === 'divisions' && country) return { kind: level, items: await catalog.divisions(country.code, query, signal) };
  const result = await catalog.search({ query, countryCode: country?.code, admin1Code: division?.code, offset, limit, signal });
  const divisions = country && !division ? await catalog.divisions(country.code, '', signal) : [];
  return { kind: 'cities', ...result, divisions: divisions.length > 0 };
}

export function countryLabel(country: Country) {
  return country.aliases.find(alias => /\p{Script=Han}/u.test(alias)) ?? country.name;
}

function aliasLabel(name: string, aliases: string[], query: string) {
  const key = geographySearchKey(query);
  if (!key || geographySearchKey(name).startsWith(key)) return;
  return aliases.find(alias => geographySearchKey(alias).startsWith(key));
}

export function InternationalDirectory({ catalog, selected, manual, select, hidden, returnToTicket }: {
  catalog: InternationalCatalog;
  selected?: string;
  manual: (country?: Area, division?: Area) => void;
  select: (city: InternationalCity) => void;
  hidden: boolean;
  returnToTicket?: () => void;
}) {
  const [page, setPage] = useState<Page>({ level: 'countries', query: '', offset: 0 });
  const [loaded, setLoaded] = useState<{ page: Page; list?: List; error?: string }>();
  const { query, offset, continent, level, country, division } = page;
  const list = loaded?.page === page ? loaded.list : undefined;
  const error = loaded?.page === page ? loaded.error : undefined;
  const box = useRef<HTMLDivElement>(null);
  const displayed = useRef<Page>(undefined);
  const atRoot = level === 'countries';
  const label = atRoot ? '搜索国家或地区' : level === 'cities' ? '搜索城市或聚落' : '搜索一级行政区';
  const change = (patch: Partial<Page>) => setPage({ ...page, offset: 0, scroll: 0, ...patch });
  const open = (next: Pick<Page, 'level' | 'country' | 'division'>) => {
    setPage({ ...next, offset: 0, query: '', parent: { ...page, scroll: box.current?.scrollTop } });
  };
  // A result belongs to exactly one navigation or query. A late, even non-abortable, read cannot replace it.
  useEffect(() => {
    if (hidden || loaded?.page === page) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const list = await loadPage(catalog, page, controller.signal);
        if (!controller.signal.aborted) setLoaded({ page, list });
      } catch (e) {
        if (!controller.signal.aborted) setLoaded({ page, error: e instanceof Error ? e.message : '城市目录暂时无法读取' });
      }
    }, query && level === 'cities' ? 130 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [catalog, page, hidden, level, query, loaded]);

  useLayoutEffect(() => {
    if (hidden || !box.current || !list) return;
    if (displayed.current !== page) box.current.scrollTop = page.scroll ?? 0;
    displayed.current = page;
  }, [page, list, hidden]);
  const pop = () => {
    if (page.parent) setPage(page.parent);
    else returnToTicket?.();
  };
  const rows = list?.kind === 'cities' ? list.items : list?.items.slice(offset, offset + limit);
  const more = list && (list.kind === 'cities' ? list.hasMore : offset + limit < list.items.length);
  return <section className="journey-directory" aria-label="全球城市目录" hidden={hidden}
    onKeyDown={event => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing && !query) pop();
    }}>
    <header className="journey-path">
      {page.parent && <button type="button" aria-label="返回上一级" onClick={pop}>‹</button>}
      <h3>{country ? <>{country.name}{division && <> / {division.name}</>}</> : atRoot ? '全球城市目录' : '跨地区搜城市'}</h3>
      {atRoot && <button type="button" onClick={() => open({ level: 'cities' })}>跨地区搜城市 <span aria-hidden="true">↗</span></button>}
      {list?.kind === 'cities' && list.divisions &&
        <button type="button" onClick={() => open({ level: 'divisions', country })}>一级行政区 <span aria-hidden="true">›</span></button>}
    </header>
    <label className="journey-search">
      <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7"><circle cx="10" cy="10" r="6.8"/><path d="m15 15 6 6"/></svg>
      <input type="search" autoComplete="off" enterKeyHint="search" aria-label={label}
        placeholder={atRoot ? '搜索国家或地区，如日本' : label} value={query}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.blur(); }
        }}
        onChange={event => change({ query: event.target.value })}/>
    </label>
    {atRoot && <div className="journey-continents" role="group" aria-label="按洲筛选">
      {continents.map(([code, name]) => <button type="button" key={code} aria-pressed={(continent ?? '') === code}
        onClick={() => change({ continent: code })}>{name}</button>)}
    </div>}
    <div className="journey-results" ref={box} aria-busy={!list && !error}>
      {error ? <div className="journey-status" role="alert">目录读取失败<p>{error}</p>
        <button type="button" onClick={() => setPage({ ...page })}>重试</button>
      </div> : !list ? <p role="status" className="journey-status">正在读取目录…</p>
        : !list.items.length ? <p role="status" className="journey-status">没有找到匹配的{atRoot ? '国家或地区' : level === 'cities' ? '城市' : '行政区'}<br/>换个名称搜索，或手动填写。</p>
          : <ul>
            {list.kind === 'countries' && list.items.slice(offset, offset + limit).map(item =>
              <li key={item.code}><button type="button" data-country={item.code}
                onClick={() => open({ level: 'cities', country: { name: item.name, code: item.code } })}>
                <span className="journey-code">{item.code}</span>
                <span className="journey-result-name"><b>{countryLabel(item)}</b>
                  {countryLabel(item) !== item.name && <small>{item.name}</small>}</span><span aria-hidden="true">›</span>
              </button></li>)}
            {list.kind === 'divisions' && list.items.slice(offset, offset + limit).map(area =>
              <li key={area.code}><button type="button" data-division={area.code}
                onClick={() => open({ level: 'cities', country, division: area })}>
                <b>{area.name}</b><small>{area.code}</small><span aria-hidden="true">›</span>
              </button></li>)}
            {list.kind === 'cities' && list.items.map((city, index) => {
              const alias = aliasLabel(city.name, list.aliases[index], query);
              return <li key={city.id}><button type="button" data-city-id={city.id} aria-pressed={city.id === selected}
                onClick={() => select(city)}>
                <span className="journey-result-name"><b dir="auto">{city.name}</b>{alias && <small>{alias}</small>}</span>
                <small>{city.region}</small>
                <span aria-hidden="true">{city.id === selected ? '✓' : '›'}</span>
              </button></li>;
            })}
          </ul>}
    </div>
    <div className="journey-pager">
      <button type="button" aria-label="上一页" disabled={!list || !offset} onClick={() => change({ offset: offset - limit })}>←</button>
      <span aria-live="polite">{rows?.length ? `第 ${1 + offset / limit} 页 · ${offset + 1}–${offset + rows.length}` : '—'}</span>
      <button type="button" aria-label="下一页" disabled={!more} onClick={() => change({ offset: offset + limit })}>→</button>
    </div>
    <div className="journey-options">
      <button type="button" onClick={() => manual(country, division)}>手动填写城市</button>
      {returnToTicket && <button type="button" onClick={returnToTicket}>取消更换</button>}
      <details>
        <summary>目录来源</summary>
        <p>地名及区划据 <a href="https://www.geonames.org/" rel="noreferrer" target="_blank">GeoNames</a> 整理、筛选与分片，
          采用 <a href="https://creativecommons.org/licenses/by/4.0/" rel="noreferrer" target="_blank">CC BY 4.0</a>。地区中文名来自 Unicode CLDR。仅检索已有名称与别名。</p>
      </details>
    </div>
  </section>;
}
