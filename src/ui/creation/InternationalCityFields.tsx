import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { manualRegions } from '../../domain/cities/manualRegions';
import type { InternationalCatalog } from '../../services/geography/catalog';
import type { ManualCityDraft } from './cityDraft';
import { countryLabel } from './InternationalDirectory';

type Area = { code: string; name: string };
type Option = Area & { label: string };

// The manual list includes six codes with no settlement rows. It also works if a shard is offline.
function regionOptions(countries: Awaited<ReturnType<InternationalCatalog['countries']>>): Option[] {
  const labels = new Intl.DisplayNames('zh', { type: 'region' });
  const known = new Map(countries.map(country => [country.code, country]));
  return [...manualRegions].map(code => {
    const country = known.get(code);
    const label = country ? countryLabel(country) : labels.of(code) ?? code;
    return { code, name: country?.name ?? label, label };
  });
}

export function ManualFields({ catalog, fields, change }: {
  catalog: InternationalCatalog;
  fields: ManualCityDraft;
  change: (patch: Partial<ManualCityDraft>) => void;
}) {
  const [countries, setCountries] = useState(() => regionOptions([]));
  const [loaded, setLoaded] = useState<{ code: string; rows: Area[] }>();
  const code = fields.country?.code;
  // 在左侧改选国家时，右侧表单不会卸载。加载期间不能沿用上一国的区划。
  const divisions = loaded && loaded.code === code ? loaded.rows : [];
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    catalog.countries('', undefined, signal).then(rows => {
      if (!signal.aborted) setCountries(regionOptions(rows));
    }).catch(() => { /* Region codes and browser labels are sufficient for manual confirmation. */ });
    return () => controller.abort();
  }, [catalog]);
  useEffect(() => {
    if (!code) return;
    const controller = new AbortController();
    catalog.divisions(code, '', controller.signal).then(rows => {
      if (!controller.signal.aborted) setLoaded({ code, rows });
    }).catch(() => { /* The administrative level is optional. */ });
    return () => controller.abort();
  }, [catalog, code]);

  return <div className="journey-fields">
    <label>国家或地区
      <select aria-label="国家或地区" value={code ?? ''} onChange={event => {
        const item = countries.find(option => option.code === event.target.value);
        if (item?.code === code) return;
        change({ country: item && { code: item.code, name: item.name }, admin1: undefined, timeZone: '' });
      }}>
        <option value="">请选择</option>
        {countries.map(({ code, label }) => <option key={code} value={code}>{code} · {label}</option>)}
      </select>
    </label>
    {(divisions.length > 0 || fields.admin1) && <label>一级行政区（可选）
      <select value={fields.admin1?.code ?? ''} onChange={event => change({
        admin1: divisions.find(row => row.code === event.target.value),
      })}>
        <option value="">不指定</option>
        {fields.admin1 && !divisions.some(area => area.code === fields.admin1?.code) &&
          <option value={fields.admin1.code}>{fields.admin1.name}</option>}
        {divisions.map(area => <option value={area.code} key={area.code}>{area.name}</option>)}
      </select>
    </label>}
    <label>城市或聚落名称
      <input type="text" value={fields.name} dir="auto" onChange={event => change({ name: event.target.value })}/>
    </label>
    <label>当地名称（可选）
      <input type="text" value={fields.localName ?? ''} dir="auto" onChange={event => change({ localName: event.target.value })}/>
    </label>
  </div>;
}

export function ZoneField({ value, change }: { value: string; change: (value: string) => void }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // A mobile keyboard can shrink the scroll area after focus, without another focus event.
    const field = input.current;
    const body = field?.closest('.modal-body, .creation-card');
    if (!field || !body) return;
    const reveal = () => {
      if (document.activeElement !== field) return;
      const box = field.getBoundingClientRect(), bounds = body.getBoundingClientRect();
      if (box.top < bounds.top || box.bottom > bounds.bottom)
        field.scrollIntoView({ block: 'center', behavior: 'instant' });
    };
    const resize = new ResizeObserver(reveal);
    resize.observe(body);
    field.addEventListener('focus', reveal);
    return () => { resize.disconnect(); field.removeEventListener('focus', reveal); };
  }, []);
  const zones = useMemo(() => ['UTC', ...(Intl.supportedValuesOf?.('timeZone') ?? [])], []);
  return <label className="journey-zone">IANA 时区
    <input type="text" value={value} list={id} placeholder="例如 Asia/Tokyo" autoComplete="off" spellCheck={false}
      autoCapitalize="none" ref={input}
      onChange={event => change(event.target.value)}/>
    <datalist id={id}>{zones.map(zone => <option key={zone} value={zone}/>)}</datalist>
  </label>;
}
