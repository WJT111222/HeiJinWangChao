import { z } from 'zod';
import { CurrencySchema } from '../economy/money';
import { isSupportedTimeZone } from '../localTime';
import { manualRegions } from './manualRegions';

const displayName = z.string().trim().min(1).max(256).refine(value => !value.includes('\uFFFD'));
const country = z.strictObject({
  code: z.string().regex(/^[A-Z]{2}$/).refine(code => !['CN', 'HK', 'MO', 'TW'].includes(code)),
  name: displayName,
});
const admin1 = z.strictObject({ code: z.string().trim().min(1).max(32), name: displayName });
export const TimeZoneIdSchema = z.string().max(128).regex(/^(?:UTC|[A-Za-z][A-Za-z0-9._+-]*(?:\/[A-Za-z0-9._+-]+)+)$/);

const geography = z.strictObject({
  country, admin1: admin1.optional(), localName: displayName.optional(),
  source: z.enum(['geonames', 'manual']),
  dataVersion: z.string().trim().min(1).max(64),
  timeZone: TimeZoneIdSchema.optional(),
  coordinates: z.strictObject({
    latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180),
  }).optional(),
});

const catalogId = /^geo-gn-[1-9]\d{0,14}$/;
const localId = /^geo-local-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function isInternationalCityId(id: string, source?: 'geonames' | 'manual') {
  return source === 'manual' ? localId.test(id) : source === 'geonames' ? catalogId.test(id)
    : catalogId.test(id) || localId.test(id);
}

const names = { name: displayName, region: z.string().trim().min(1).max(515).refine(value => !value.includes('\uFFFD')) };
export const InternationalCitySchema = z.strictObject({ id: z.string(), ...names, geography })
  .refine(city => isInternationalCityId(city.id, city.geography.source), { path: ['id'], message: '城市身份与来源不符' });
export type InternationalCity = z.infer<typeof InternationalCitySchema>;

// Freeze a suggestion only when the opening date is known. Aliases remain in the search index.
export const internationalProfileFields = {
  ...names,
  geography: geography.extend({ currencySuggestion: CurrencySchema.optional() }),
};

export function cityRegion({ country, admin1 }: Pick<InternationalCity['geography'], 'country' | 'admin1'>) {
  return admin1 ? `${country.name} · ${admin1.name}` : country.name;
}

/** Call once on confirmation. Reuse the returned choice for edits, packs and drafts. */
export function confirmManualCity(input: { name: string } &
  Pick<InternationalCity['geography'], 'country' | 'admin1' | 'localName' | 'timeZone'>): InternationalCity {
  const { name, country, admin1, localName, timeZone } = input;
  // Do not copy incidental properties (in particular coordinates) from a previous catalog selection.
  const details = geography.parse({
    source: 'manual', dataVersion: '1', country,
    ...(admin1 !== undefined ? { admin1 } : {}),
    ...(localName !== undefined ? { localName } : {}),
    ...(timeZone !== undefined ? { timeZone } : {}),
  });
  if (!manualRegions.has(details.country.code)) throw new RangeError('请选择已知的国家或地区');
  if (details.timeZone && !isSupportedTimeZone(details.timeZone))
    throw new RangeError('当前环境无法识别此时区，请核对 IANA 标识或更新浏览器。');
  return InternationalCitySchema.parse({
    id: `geo-local-${crypto.randomUUID()}`, name, region: cityRegion(details), geography: details,
  });
}
