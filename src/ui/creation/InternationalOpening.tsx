import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { confirmManualCity, InternationalCitySchema, type InternationalCity } from '../../domain/cities/international';
import { isSupportedTimeZone } from '../../domain/localTime';
import { cityIntroTooLong, openingCityIntroLimit } from '../../domain/openingCity';
import { openingEdition } from '../../domain/worldbook/mainWorldbook';
import { CityZoneNotice } from './CityZoneNotice';
import { Dialog } from '../Dialog';
import { citySkyline, type CityVisual } from '../home/cityVisual';
import { CreationGuilloche, creationCityVisual } from './CityChoice';
import { ManualFields, ZoneField } from './InternationalCityFields';
import { InternationalDirectory } from './InternationalDirectory';
import { beginInternationalCity, cancelInternationalCity, confirmInternationalCity, creationCurrencyLabel,
  editManualCity, hasCandidateWorldviewEdit, type ManualCityDraft } from './cityDraft';
import { creationCustomCity, type Creation } from './model';
import { sameTimeZone, type CreationZone } from './useCityDefaultTimeZone';
import './international-opening.css';

function TicketArt({ city }: { city: CityVisual }) {
  const image = useMemo(() => citySkyline(city, 'focusable="false" aria-hidden="true"', false), [city]);
  return <div className="journey-art" aria-hidden="true">
    <div dangerouslySetInnerHTML={{ __html: image }}/>
    <span className="journey-seal">{city.seal}</span>
  </div>;
}

function CountryTicket({ city, art }: { city: InternationalCity; art: CityVisual }) {
  const { localName, coordinates } = city.geography;
  return <>
    <TicketArt city={art} />
    <div className="journey-place">
      <h3 className="journey-name" dir="auto">{city.name}</h3>
      {localName && localName !== city.name && <p dir="auto">{localName}</p>}
      <p className="journey-region">{city.region}</p>
      {coordinates && <p className="journey-coordinates">
        {Math.abs(coordinates.latitude)}°{coordinates.latitude < 0 ? 'S' : 'N'}&ensp;·&ensp;
        {Math.abs(coordinates.longitude)}°{coordinates.longitude < 0 ? 'W' : 'E'}
      </p>}
    </div>
  </>;
}

export default function InternationalOpening({ form, mobile, onChange, introField, check }: {
  check: CreationZone;
  form: Creation; mobile: boolean; onChange: (form: Creation) => void; introField: ReactNode;
}) {
  const { catalog, defaultTimeZone, loading, unavailable } = check;
  const { customCity } = form;
  const selection = useMemo(() => creationCustomCity({ customCity }), [customCity]);
  const art = useMemo(() => creationCityVisual({ city: 'custom', customCity }), [customCity]);
  const city = selection && 'geography' in selection ? selection : undefined;
  const fields = form.manualCityDraft;
  const original = form.internationalBeforeEdit;
  const [browse, setBrowse] = useState(false);
  const [error, setError] = useState('');
  const [replace, setReplace] = useState<(latest: Creation) => Creation>();
  const [cancelChoice, setCancelChoice] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const detail = !!(city || fields);
  const showDirectory = !mobile || !detail || browse;
  const zone = fields?.timeZone ?? form.cityTimeZoneDraft ?? city?.geography.timeZone ?? '';
  const differs = !!defaultTimeZone && !sameTimeZone(zone.trim(), defaultTimeZone);
  const customZone = differs && isSupportedTimeZone(zone.trim());
  const oldCalendar = !form.clockMode && !form.openingTimePending;
  const needsZone = !!city && !oldCalendar && (!zone || !isSupportedTimeZone(zone));
  const editingZone = form.cityTimeZoneDraft !== undefined;
  const editing = !!original || !!fields || editingZone || needsZone;
  const edition = openingEdition('international', form.officialEdition);
  const candidate = fields || city;

  useLayoutEffect(() => {
    if (!mobile) return;
    const card = root.current?.closest('.creation-card');
    if (card && !card.querySelector('[role=alert]')) {
      const switcher = card.querySelector('.city-scope');
      if (switcher) card.scrollTop += switcher.getBoundingClientRect().top - card.getBoundingClientRect().top - 4;
    }
  }, [showDirectory, mobile]);

  function apply(next: Creation) {
    setBrowse(false);
    setCancelChoice(false);
    setError('');
    onChange(next);
  }

  function preview(pick: (latest: Creation) => Creation) {
    // A confirmed choice remains recoverable until the player confirms its replacement.
    if (original && (form.cityIntro || fields?.name || fields?.localName || fields?.timeZone || editingZone)) {
      setReplace(() => pick);
    } else apply(pick(form));
  }

  const changeFields = (patch: Partial<ManualCityDraft>) => {
    if (fields) apply(editManualCity(form, { ...fields, ...patch }));
  };
  function editZone(value: string) {
    if (fields) changeFields({ timeZone: value });
    else if (city) apply({ ...(original ? form : beginInternationalCity(form, city)), cityTimeZoneDraft: value });
  }
  function confirm() {
    if (loading) return;
    const timeZone = zone.trim();
    if (fields && (!fields.country || !fields.name.trim())) return setError('请选择国家或地区，并填写城市或聚落名称。');
    if ((!oldCalendar || fields || editingZone) && !timeZone) return setError('请填写并确认开局城市的 IANA 时区。');
    if (timeZone && !isSupportedTimeZone(timeZone)) return setError('当前浏览器无法识别此时区，请核对 IANA 标识。');
    if (cityIntroTooLong(form.cityIntro ?? '')) return setError(`城市介绍请控制在 ${openingCityIntroLimit} 字以内`);
    try {
      if (fields?.country) {
        const chosen = confirmManualCity({
          name: fields.name, country: fields.country, admin1: fields.admin1, timeZone,
          localName: fields.localName?.trim() || undefined,
        });
        apply(confirmInternationalCity(form, chosen));
      } else if (city) {
        const chosen = InternationalCitySchema.parse({ ...city, geography: { ...city.geography, timeZone: timeZone || undefined } });
        const confirmed = confirmInternationalCity(form, chosen);
        check.accept();
        apply(confirmed);
      }
    } catch {
      setError('请核对城市资料、名称长度和时区格式。');
    }
  }

  return <div className="journey-opening" ref={root}
    onKeyDown={event => {
      if (event.key === 'Enter' && event.target instanceof HTMLInputElement) event.preventDefault();
    }}>
    <InternationalDirectory catalog={catalog} hidden={!showDirectory} selected={city?.id}
      returnToTicket={mobile && detail && browse ? () => setBrowse(false) : undefined}
      select={chosen => {
        if (city?.id === chosen.id) setBrowse(false);
        else preview(latest => beginInternationalCity(latest, chosen));
      }}
      manual={(country, admin1) => preview(latest => ({ ...editManualCity(latest, { name: '', country, admin1 }), cityIntro: '' }))} />
    <section className="journey-ticket" aria-label="城市行旅档案" hidden={mobile && showDirectory}
      data-selected-city={city?.id} data-seed={city && art.seed}>
      <header><b>{fields ? '手动填写城市' : '城市行旅档案'}</b><span>{city ? city.geography.country.code : 'DEPARTURE'}</span></header>
      {city && <CountryTicket city={city} art={art} />}
      {!candidate && <div className="journey-empty">
        <div className="journey-compass" aria-hidden="true">
          <svg viewBox="0 0 100 100" fill="none" stroke="currentColor">
            <circle cx="50" cy="50" r="46"/><circle cx="50" cy="50" r="40" strokeDasharray="1 3.19" strokeWidth="4"/>
            <path d="M50 1v14M50 85v14M1 50h14M85 50h14M27 73l18-28 28-18-18 28z"/>
            <path d="M45 45l28-18-18 28z" fill="currentColor"/><circle cx="50" cy="50" r="3" fill="var(--surface)"/>
          </svg>
        </div>
        <h3>从哪座城市出发？</h3>
        <p>在左侧选择国家或地区，也可以直接搜索城市。</p>
        <div className="journey-lines" aria-hidden="true"><CreationGuilloche city={creationCityVisual(form)} /></div>
      </div>}
      {candidate && <div className="journey-ticket-content">
        {fields && <ManualFields catalog={catalog} fields={fields} change={changeFields}/>}
        {fields || editingZone || needsZone ? <ZoneField value={zone} change={editZone}/> : city && <div className="journey-zone-line">
          <span>{loading || unavailable || customZone ? '当前使用时区' : '当地时区'}</span><b>{zone || '未确认'}</b>
          <button type="button" onClick={() => editZone(zone)}>修改时区</button>
        </div>}
        {fields?.timeZonePending && <div className="journey-zone-note">
          <p role="status">城市信息已变更，请重新确认当地时区。
            {!isSupportedTimeZone(zone.trim()) && '请填写浏览器支持的 IANA 时区。'}</p>
          <button type="button" disabled={!isSupportedTimeZone(zone.trim())}
            onClick={() => changeFields({ timeZonePending: undefined })}>确认当前时区</button>
        </div>}
        <CityZoneNotice check={check} confirmed={check.confirmed} zone={zone.trim()}/>
        {defaultTimeZone && differs && <div className="journey-zone-note">
            <dl className="journey-facts">
              <div><dt>城市默认时区</dt><dd>{defaultTimeZone}</dd></div>
              {editingZone && customZone && <div><dt>当前使用时区</dt><dd>{zone.trim()}</dd></div>}
            </dl>
            {customZone && !oldCalendar && <p role="status">当前时区与城市默认时区不同。故事时间及夏令时将按你选择的时区计算。</p>}
            <button type="button" disabled={!isSupportedTimeZone(defaultTimeZone)}
              onClick={() => editZone(defaultTimeZone)}>恢复默认时区</button>
          </div>}
        {oldCalendar && <small>旧草稿沿用固定东八区开局时钟。</small>}
        <dl className="journey-facts">
          <div><dt>建议币种</dt><dd>{creationCurrencyLabel(form)}</dd></div>
          <div><dt>官方世界书</dt><dd>{edition === 'v3' ? '全球版 V3.0' : '现代中国 V2.0'}</dd></div>
        </dl>
        {introField}
        {original?.cityIntro && original.customCity?.id !== city?.id &&
          <p className="journey-notice">确认更换将清除「{original.customCity?.name}」的介绍。取消选择可保留原档案。</p>}
        {error && <p className="journey-notice" role="alert">{error}</p>}
        <div className="journey-actions">
          {original && <button type="button" onClick={() => hasCandidateWorldviewEdit(form)
            ? setCancelChoice(true) : apply(cancelInternationalCity(form))}>取消选择</button>}
          {mobile && !original && <button type="button" onClick={() => setBrowse(true)}>更换城市</button>}
          {editing || check.pending ? <button type="button" className="primary"
            disabled={loading || fields?.timeZonePending || (unavailable && !isSupportedTimeZone(zone.trim()))} onClick={confirm}>
            {unavailable ? '使用当前时区' : customZone ? '使用自定义时区' : '确认起点'}</button>
            : !loading && <span role="status">✓ 起点已确认</span>}
        </div>
      </div>}
    </section>
    {cancelChoice && <Dialog title="保留哪份城市世界观？" small mobileVariant="confirm" onClose={() => setCancelChoice(false)}>
      <p>你在换城期间修改了世界观。返回「{original?.customCity?.name}」后，只会保留选中的一份。</p>
      <div className="dialog-actions">
        <button type="button" onClick={() => apply(cancelInternationalCity(form, 'keep'))}>保留改稿</button>
        <button type="button" className="primary" onClick={() => apply(cancelInternationalCity(form))}>恢复原稿</button>
      </div>
    </Dialog>}
    {replace && <Dialog title="更换城市" small mobileVariant="confirm" onClose={() => setReplace(undefined)}>
      <p>继续选择会清除正在编辑的城市资料与介绍。</p>
      <div className="dialog-actions">
        <button type="button" onClick={() => setReplace(undefined)}>保留原城市</button>
        <button type="button" className="primary" onClick={() => { apply(replace(form)); setReplace(undefined); }}>确认更换</button>
      </div>
    </Dialog>}
  </div>;
}
