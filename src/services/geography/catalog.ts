import { cityRegion, type InternationalCity } from '../../domain/cities/international';
import { inflateBounded } from '../../compat/inflate';
import { geographySearchKey } from './normalize';
import { catalogDigest } from './version';

type Area = { code: string; name: string };
type Country = Area & { continent: string; aliases: string[]; divisions: Area[] };
type Block = { file: string; digest: string };
type Page = Block & { country: string; size: number; counts: Record<string, number> };
type Manifest = {
  edition: string;
  regions: Country[];
  pages: Page[];
  index: (Block & { first: string; last: string })[];
};
type CityRow = [id: number, name: string, division: string | null, position: [number, number] | null,
  timeZone: string | null, aliases: string[]];
type Posting = [term: string, page: number, row: number, division: string | null];
type Search = {
  query?: string;
  countryCode?: string;
  admin1Code?: string;
  offset?: number;
  limit?: number;
  signal?: AbortSignal;
};

async function load<T>({ file, digest }: Block, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${import.meta.env.BASE_URL}geography/v1/${file}`, { signal });
  if (!response.ok) throw new Error('城市目录暂时无法读取');
  const bytes = await response.arrayBuffer();
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  const actual = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
  if (actual !== digest) throw new Error('城市目录版本不一致或文件损坏');
  const raw = await inflateBounded(new Uint8Array(bytes), 'gzip', 2 * 1024 * 1024, () => {
    throw new Error('城市目录分片损坏');
  });
  signal?.throwIfAborted();
  return JSON.parse(new TextDecoder().decode(raw));
}

function cityChoice([id, name, division, position, timeZone]: CityRow, region: Country, dataVersion: string): InternationalCity {
  const admin1 = region.divisions.find(area => area.code === division);
  const geography: InternationalCity['geography'] = {
    country: { code: region.code, name: region.name },
    ...(admin1 ? { admin1: { ...admin1 } } : {}),
    source: 'geonames', dataVersion,
    ...(timeZone ? { timeZone } : {}),
    ...(position ? { coordinates: { latitude: position[0], longitude: position[1] } } : {}),
  };
  return { id: 'geo-gn-' + id, name, region: cityRegion(geography), geography };
}

/** One instance per picker. Retain only the small manifest and a bounded set of decoded blocks. */
export class InternationalCatalog {
  private directory?: Manifest;
  private cache = new Map<string, CityRow[] | Posting[]>();
  private active?: AbortController;

  private async manifest(signal?: AbortSignal) {
    this.directory ??= await load<Manifest>({ file: 'catalog.bin', digest: catalogDigest }, signal);
    return this.directory;
  }

  private async read<T extends CityRow[] | Posting[]>(block: Block, signal: AbortSignal): Promise<T> {
    const cached = this.cache.get(block.file);
    if (cached) return cached as T;
    const rows = await load<T>(block, signal);
    if (this.cache.size >= 8) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(block.file, rows);
    return rows;
  }

  async countries(query = '', continent?: string, signal?: AbortSignal) {
    const { regions } = await this.manifest(signal);
    signal?.throwIfAborted();
    const key = geographySearchKey(query);
    return regions.filter(region => (!continent || region.continent === continent)
      && [region.code, ...region.aliases].some(name => geographySearchKey(name).includes(key)))
      .map(({ code, name, continent, aliases }) => ({ code, name, continent, aliases: [...aliases] }));
  }

  async divisions(countryCode: string, query = '', signal?: AbortSignal) {
    const { regions } = await this.manifest(signal);
    signal?.throwIfAborted();
    const key = geographySearchKey(query);
    const country = regions.find(item => item.code === countryCode);
    return country?.divisions.filter(area => [area.name, area.code].some(name => geographySearchKey(name).includes(key)))
      .map(area => ({ ...area })) ?? [];
  }

  // The snapshot stores the player's choice. Read the original by stable ID from its regional shard.
  async defaultTimeZone(id: string, country: string, admin1: string | undefined, signal: AbortSignal) {
    const { pages } = await this.manifest(signal);
    const candidates = pages.filter(page => page.country === country && (!admin1 || Object.hasOwn(page.counts, admin1)));
    // The picker normally has the selected page in memory already.
    candidates.sort((a, b) => Number(this.cache.has(b.file)) - Number(this.cache.has(a.file)));
    for (const page of candidates) {
      signal.throwIfAborted();
      const rows = await this.read<CityRow[]>(page, signal);
      const row = rows.find(([key]) => 'geo-gn-' + key === id);
      if (row) return row[4] ?? undefined;
    }
  }

  async search(options: Search = {}) {
    this.active?.abort();
    const controller = new AbortController();
    this.active = controller;
    const cancel = () => controller.abort();
    const { signal, offset = 0, limit = 20 } = options;
    signal?.throwIfAborted();
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit <= 0)
        throw new RangeError('无效的城市分页范围');
      const term = geographySearchKey(options.query ?? '');
      if ((options.query?.trim() && !term) || (options.admin1Code && !options.countryCode))
        return { items: [], aliases: [], hasMore: false };
      const catalog = await this.manifest(controller.signal);
      const matches = term
        ? await this.lookup(catalog, term, options, controller.signal)
        : this.browse(catalog, options);
      const items: InternationalCity[] = [];
      const aliases: string[][] = [];
      for (const [page, row] of matches.slice(0, limit)) {
        controller.signal.throwIfAborted();
        const block = catalog.pages[page];
        const rows = await this.read<CityRow[]>(block, controller.signal);
        const country = catalog.regions.find(country => country.code === block.country)!;
        items.push(cityChoice(rows[row], country, catalog.edition));
        aliases.push([...rows[row][5]]);
      }
      controller.signal.throwIfAborted();
      return { items, aliases, hasMore: matches.length > limit };
    } finally {
      signal?.removeEventListener('abort', cancel);
      if (this.active === controller) this.active = undefined;
    }
  }

  // Rows are grouped by division. Jump to the requested window without decoding skipped pages.
  private browse({ pages }: Manifest, { countryCode, admin1Code, offset = 0, limit = 20 }: Search) {
    const matches: [number, number][] = [];
    for (const [page, meta] of pages.entries()) {
      if (countryCode && countryCode !== meta.country) continue;
      if (admin1Code && !Object.hasOwn(meta.counts, admin1Code)) continue;
      const count = admin1Code ? meta.counts[admin1Code] : meta.size;
      if (offset >= count) {
        offset -= count;
        continue;
      }
      let start = 0;
      if (admin1Code) {
        for (const [key, length] of Object.entries(meta.counts)) if (key < admin1Code) start += length;
      }
      for (let i = offset; i < count; i++) {
        matches.push([page, start + i]);
        if (matches.length > limit) return matches;
      }
      offset = 0;
    }
    return matches;
  }

  private async lookup(catalog: Manifest, term: string, { countryCode, admin1Code, offset = 0, limit = 20 }: Search,
    signal: AbortSignal) {
    const matches: [number, number][] = [];
    const seen = new Set<string>();
    for (const block of catalog.index) {
      if (block.last < term) continue;
      if (block.first > term && !block.first.startsWith(term)) break;
      signal.throwIfAborted();
      for (const [key, page, row, division] of await this.read<Posting[]>(block, signal)) {
        if (!key.startsWith(term) || (countryCode && catalog.pages[page].country !== countryCode)
          || (admin1Code && admin1Code !== division)) continue;
        // One result per row even when several aliases have the same prefix.
        const ref = page + ':' + row;
        if (seen.has(ref)) continue;
        seen.add(ref);
        if (seen.size > offset) matches.push([page, row]);
        if (matches.length > limit) return matches;
      }
    }
    return matches;
  }
}
