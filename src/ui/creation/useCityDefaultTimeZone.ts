import { useEffect, useMemo, useState } from 'react';
import type { InternationalCity } from '../../domain/cities/international';
import { sameTimeZone } from '../../domain/timeZoneLinks';
import type { Creation } from './model';
import { InternationalCatalog } from '../../services/geography/catalog';

export { sameTimeZone };

type Result = { status: 'ready'; defaultTimeZone: string }
  | { status: 'missing' | 'failed' | 'timeout'; defaultTimeZone?: undefined };

export function checkCityTimeZone(load: (signal: AbortSignal) => Promise<string | undefined>, report: (result: Result) => void) {
  const controller = new AbortController();
  const { signal } = controller;
  const timer = setTimeout(() => {
    controller.abort();
    report({ status: 'timeout' });
  }, 5000);
  // Let StrictMode clean up a discarded effect before starting the request.
  void Promise.resolve().then(async () => {
    if (signal.aborted) return;
    let result: Result;
    try {
      const defaultTimeZone = await load(signal);
      result = defaultTimeZone ? { status: 'ready', defaultTimeZone } : { status: 'missing' };
    } catch {
      result = { status: 'failed' };
    }
    clearTimeout(timer);
    if (!signal.aborted) report(result);
  });
  return () => {
    clearTimeout(timer);
    controller.abort();
  };
}

export function useCityDefaultTimeZone(city: Pick<InternationalCity, 'id' | 'geography'> | undefined, scope: string) {
  // Share the picker's bounded shard cache across creation steps, never trust the editable snapshot as a default.
  const [catalog] = useState(() => new InternationalCatalog());
  const id = city?.geography.source === 'geonames' ? city.id : undefined;
  const country = city?.geography.country.code;
  const area = city?.geography.admin1?.code;
  const [attempt, setAttempt] = useState(0);
  const query = useMemo(() => ({ id, country, area, scope, attempt }), [id, country, area, scope, attempt]);
  const [result, setResult] = useState<{ query: typeof query; value: Result }>();
  useEffect(() => {
    const { id, country, area } = query;
    if (!id || !country) return;
    return checkCityTimeZone(signal => catalog.defaultTimeZone(id, country, area, signal),
      value => setResult({ query, value }));
  }, [query, catalog]);
  const value = result?.query === query ? result.value : undefined;
  const status = !id ? 'inactive' : value?.status ?? 'loading';
  return {
    catalog, query, status, defaultTimeZone: value?.defaultTimeZone, loading: status === 'loading',
    unavailable: status === 'failed' || status === 'timeout' || status === 'missing',
    retry: () => setAttempt(n => n + 1),
  };
}

export type CityZoneCheck = ReturnType<typeof useCityDefaultTimeZone>;

export function useCreationZone(form: Creation) {
  const city = form.city === 'custom' && form.customCity && 'geography' in form.customCity ? form.customCity : undefined;
  const check = useCityDefaultTimeZone(city, form.saveId);
  const { query, defaultTimeZone } = check;
  const zone = (form.cityTimeZoneDraft ?? city?.geography.timeZone ?? '').trim();
  // Acknowledgement is local to this edit. It cannot travel with a draft or opening pack.
  const choice = useMemo(() => ({ query, zone }), [query, zone]);
  const [accepted, setAccepted] = useState<typeof choice>();
  const custom = !!defaultTimeZone && !sameTimeZone(zone, defaultTimeZone);
  const pending = !!(form.clockMode || form.openingTimePending) && accepted !== choice && (check.unavailable || custom);
  return { ...check, zone, pending, confirmed: accepted === choice, accept: () => setAccepted(choice), forget: () => setAccepted(undefined) };
}

export type CreationZone = ReturnType<typeof useCreationZone>;
