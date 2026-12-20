// Node 24. Sources are local files only. See docs/globalization/catalog.md.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';
import { TextEncoder } from 'node:util';
import { gzip } from 'pako';
import { geographySearchKey } from '../../src/services/geography/normalize.ts';

const source = process.argv[2];
if (!source) throw new Error('Usage: node scripts/globalization/build-catalog.mjs <source directory> [--check]');
const check = process.argv.includes('--check');
const destination = 'public/geography/v1';
const edition = '3.0.2';
const hashes = {
  'geonames.whl': 'b830e8942f2d58c7e68782dcf4dff2ffe8c4104a35ee881ed1ad4023cefcdba4',
  'cities.tgz': '212a63794a465757634675b023363f772d2b2321eb397ba9b93ad8fa2bbdcb5d',
  'regions.tgz': 'd00bafb534848f142b3645d6046be81a1094fb00e809cd2c519f5e031198ba11',
};
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
for (const [name, digest] of Object.entries(hashes)) {
  if (sha(readFileSync(resolve(source, name))) !== digest) throw new Error('Source checksum mismatch: ' + name);
}

function data(name, member) {
  const file = resolve(source, name);
  const wheel = name.endsWith('.whl');
  const args = wheel ? ['-p', file, 'geonamescache/data/' + member] : ['-xOzf', file, 'package/' + member];
  return JSON.parse(execFileSync(wheel ? 'unzip' : 'tar', args, { encoding: 'utf8', maxBuffer: 100_000_000 }));
}

const reports = { sourceFiles: hashes, edition, sourceRows: 0, domestic: { CN: 0, HK: 0, MO: 0, TW: 0 },
  excluded: [], accepted: 0, missingAdmin: 0, missingZone: 0, missingCoordinates: 0,
  hanNames: 0, withAliases: 0, longestName: 0, continents: {}, countries: {}, files: {} };
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const countries = data('geonames.whl', 'countries.json');
const admin = new Map(data('cities.tgz', 'admin1.json').map(row => [row.code, row.name]));
const names = locale => data('regions.tgz', 'main/' + locale + '/territories.json').main[locale].localeDisplayNames.territories;
const simplified = names('zh'), traditional = names('zh-Hant');
const byCountry = new Map();
const seen = new Set();
const zones = new Set();
const validCoordinate = (n, max) => Number.isFinite(n) && Math.abs(n) <= max;
for (const [key, row] of Object.entries(data('geonames.whl', 'cities500.json'))) {
  reports.sourceRows++;
  const { geonameid: id, countrycode: code, latitude, longitude, timezone, admin1code } = row;
  if (Object.hasOwn(reports.domestic, code)) {
    reports.domestic[code]++;
    continue;
  }
  const name = row.name?.trim();
  const reason = !Number.isSafeInteger(id) || id <= 0 || String(id) !== key ? 'id'
    : seen.has(id) ? 'duplicate' : !countries[code] ? 'country'
    : !name || name.length > 256 || name.includes('\uFFFD') ? 'name' : undefined;
  if (reason) {
    reports.excluded.push({ key, reason });
    continue;
  }
  seen.add(id);
  const region = admin.has(code + '.' + admin1code) ? admin1code : null;
  if (!region) reports.missingAdmin++;
  const position = validCoordinate(latitude, 90) && validCoordinate(longitude, 180) ? [latitude, longitude] : null;
  if (!position) reports.missingCoordinates++;
  if (timezone) zones.add(timezone);
  else reports.missingZone++;
  const aliases = [...new Set(row.alternatenames.map(n => n.trim()).filter(n => n && n !== name && !n.includes('\uFFFD')))];
  if (aliases.length) reports.withAliases++;
  if ([name, ...aliases].some(n => /\p{Script=Han}/u.test(n))) reports.hanNames++;
  reports.longestName = Math.max(reports.longestName, name.length);
  if (!byCountry.has(code)) byCountry.set(code, []);
  byCountry.get(code).push([id, name, region, position, timezone || null, aliases]);
  reports.accepted++;
}
// Validate once per distinct zone. Never derive an offset or substitute the build machine's zone.
for (const timeZone of zones) new Intl.DateTimeFormat('en', { timeZone });
if (!check) mkdirSync(destination, { recursive: true });
function emit(path, bytes) {
  if (!check) writeFileSync(path, bytes);
  else if (sha(readFileSync(path)) !== sha(bytes)) throw new Error('Build differs: ' + path);
}
function block(name, rows) {
  const raw = new TextEncoder().encode(JSON.stringify(rows));
  const bytes = gzip(raw, { level: 9 });
  const digest = sha(bytes);
  if (bytes.length > 524288 || raw.length > 2097152) throw new Error('Oversized block: ' + name);
  const file = name + '.bin';
  reports.files[file] = { bytes: bytes.length, sha256: digest };
  emit(destination + '/' + file, bytes);
  return { file, digest };
}

const regions = [], pages = [], postings = [], index = [];
for (const [code, cities] of [...byCountry].sort(([a], [b]) => compare(a, b))) {
  const { name, continentcode: continent, iso3 } = countries[code];
  const aliases = [...new Set([name, simplified[code], traditional[code], iso3].filter(Boolean))];
  const divisions = [...new Set(cities.map(city => city[2]).filter(Boolean))].sort()
    .map(key => ({ code: key, name: admin.get(code + '.' + key) }));
  regions.push({ code, name, aliases, continent, divisions });
  reports.countries[code] = cities.length;
  reports.continents[continent] = (reports.continents[continent] ?? 0) + cities.length;
  // Unassigned places sort after all administrative codes, matching the paging offsets.
  cities.sort((a, b) => compare(a[2] ?? '\uffff', b[2] ?? '\uffff') || compare(a[1], b[1]) || a[0] - b[0]);
  for (let start = 0; start < cities.length; start += 1000) {
    const rows = cities.slice(start, start + 1000);
    const page = pages.length;
    const counts = {};
    for (const [i, [, main, division, , , aliases]] of rows.entries()) {
      if (division) counts[division] = (counts[division] ?? 0) + 1;
      for (const term of new Set([main, ...aliases].map(geographySearchKey))) {
        if (term) postings.push([term, page, i, division]);
      }
    }
    pages.push({ ...block(code + '-' + start / 1000, rows), country: code, size: rows.length, counts });
  }
}
postings.sort((a, b) => compare(a[0], b[0]) || a[1] - b[1] || a[2] - b[2]);
for (let start = 0; start < postings.length; start += 6000) {
  const rows = postings.slice(start, start + 6000);
  index.push({ ...block('search-' + index.length, rows), first: rows[0][0], last: rows.at(-1)[0] });
}
const manifest = block('catalog', { edition, regions, pages, index });
emit('src/services/geography/version.ts', '// Generated by scripts/globalization/build-catalog.mjs\nexport const catalogDigest = ' + JSON.stringify(manifest.digest) + ';\n');
// A region may have no populated places in this release. It can still be selected for a manual entry.
const manualRegions = Object.keys(countries).filter(code => !Object.hasOwn(reports.domestic, code)).sort();
emit('src/domain/cities/manualRegions.ts', '// Generated by scripts/globalization/build-catalog.mjs\nexport const manualRegions = new Set(' +
  JSON.stringify(manualRegions) + ');\n');
const sizes = Object.values(reports.files).map(row => row.bytes);
const bytes = sizes.reduce((sum, size) => sum + size, 0);
if (bytes > 32 * 1024 * 1024) throw new Error('Catalog budget exceeded');
if (readdirSync(destination).some(file => !Object.hasOwn(reports.files, file))) throw new Error('Obsolete files in ' + destination);
const summary = { ...reports, countries: regions.length, files: sizes.length, bytes, largest: Math.max(...sizes), postings: postings.length };
emit('docs/globalization/catalog-checksums.json', JSON.stringify({ summary, countries: reports.countries, files: reports.files }, null, 2) + '\n');
process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
