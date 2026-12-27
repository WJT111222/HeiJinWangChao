import { useEffect, useState } from 'react';
import type { InternationalCity } from '../../domain/cities/international';
import type { InternationalCatalog } from '../../services/geography/catalog';
import { timeZoneLinks } from './timeZoneLinks';

// Compare IANA identities, never the offset at a single instant.
export function sameTimeZone(a: string, b: string) {
  if (a === b) return true;
  const canonical = (timeZone: string) => {
    const name = new Intl.DateTimeFormat('en', { timeZone }).resolvedOptions().timeZone.toLowerCase();
    return timeZoneLinks[name] ?? name;
  };
  try { return canonical(a) === canonical(b); }
  catch { return false; }
}

export function useCityDefaultTimeZone(city?: Pick<InternationalCity, 'id' | 'geography'>, catalog?: InternationalCatalog) {
  const id = city?.geography.source === 'geonames' ? city.id : undefined;
  const country = city?.geography.country.code;
  const area = city?.geography.admin1?.code;
  const [result, setResult] = useState<{ id: string; country: string; area?: string; defaultTimeZone?: string }>();
  useEffect(() => {
    if (!id || !country) return;
    const controller = new AbortController();
    const { signal } = controller;
    const lookup = async () => {
      const directory = catalog ?? new (await import('../../services/geography/catalog')).InternationalCatalog();
      return directory.defaultTimeZone(id, country, area, signal);
    };
    lookup().catch(() => undefined).then(defaultTimeZone => {
      if (!signal.aborted) setResult({ id, country, area, defaultTimeZone });
    });
    return () => controller.abort();
  }, [id, country, area, catalog]);
  const current = result && result.id === id && result.country === country && result.area === area;
  return { loading: !!id && !current, defaultTimeZone: current ? result.defaultTimeZone : undefined };
}
