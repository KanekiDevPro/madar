// ---------- کاتالوگ داینامیک ----------
const FLAG_BY_COUNTRY = { US: '🇺🇸', CA: '🇨🇦', GB: '🇬🇧', UK: '🇬🇧', DE: '🇩🇪', NL: '🇳🇱', FR: '🇫🇷', SE: '🇸🇪', NO: '🇳🇴', IT: '🇮🇹', ES: '🇪🇸', PL: '🇵🇱', BR: '🇧🇷', IN: '🇮🇳', SG: '🇸🇬', JP: '🇯🇵', AU: '🇦🇺', ID: '🇮🇩', IE: '🇮🇪', KR: '🇰🇷', MX: '🇲🇽', CL: '🇨🇱', CO: '🇨🇴', ZA: '🇿🇦', AE: '🇦🇪', BH: '🇧🇭' };
// ---------- Unified location model (Phase 8.3) ----------
// Single authoritative resolver: provider metadata -> normalized contract
// { providerRegionId, regionName, cityName, countryCode, countryName, flag, continent }.
// Unknown stays unknown: countryCode/countryName null, flag neutral globe.
// Exact-ID tables only; no substring inference anywhere in this path.
const COUNTRY_NAMES = { US: 'United States', CA: 'Canada', GB: 'United Kingdom', DE: 'Germany', NL: 'Netherlands', FR: 'France', SE: 'Sweden', NO: 'Norway', IT: 'Italy', ES: 'Spain', IE: 'Ireland', SG: 'Singapore', IN: 'India', JP: 'Japan', AU: 'Australia', ID: 'Indonesia', BR: 'Brazil', KR: 'South Korea', ZA: 'South Africa', AE: 'United Arab Emirates', BH: 'Bahrain' };
const COUNTRY_CONTINENT = { DE: 'eu', NL: 'eu', GB: 'eu', FR: 'eu', SE: 'eu', ES: 'eu', IT: 'eu', NO: 'eu', IE: 'eu', US: 'na', CA: 'na', BR: 'na', SG: 'asia', IN: 'asia', JP: 'asia', ID: 'asia', AU: 'asia', KR: 'asia' };
const DO_LOCATION_BY_SLUG = {
  fra1: { city: 'Frankfurt', cc: 'DE', name: 'Frankfurt' }, ams3: { city: 'Amsterdam', cc: 'NL', name: 'Amsterdam' },
  lon1: { city: 'London', cc: 'GB', name: 'London' }, nyc1: { city: 'New York', cc: 'US', name: 'New York' },
  nyc3: { city: 'New York', cc: 'US', name: 'New York' }, sfo3: { city: 'San Francisco', cc: 'US', name: 'San Francisco' },
  sgp1: { city: 'Singapore', cc: 'SG', name: 'Singapore' }, blr1: { city: 'Bangalore', cc: 'IN', name: 'Bangalore' },
  syd1: { city: 'Sydney', cc: 'AU', name: 'Sydney' }, tor1: { city: 'Toronto', cc: 'CA', name: 'Toronto' },
  atl1: { city: 'Atlanta', cc: 'US', name: 'Atlanta' },
  nyc2: { city: 'New York', cc: 'US' }, sfo2: { city: 'San Francisco', cc: 'US' },
  ric1: { city: 'Richmond', cc: 'US' }, mkc1: { city: 'Kansas City', cc: 'US' },
  mem1: { city: 'Memphis', cc: 'US' }
};
const LINODE_LOCATION_BY_ID = {
  'eu-central': { city: 'Frankfurt', cc: 'DE' }, 'de-fra-2': { city: 'Frankfurt', cc: 'DE' },
  'nl-ams': { city: 'Amsterdam', cc: 'NL' }, 'eu-west': { city: 'London', cc: 'GB' },
  'gb-lon': { city: 'London', cc: 'GB' }, 'fr-par': { city: 'Paris', cc: 'FR' },
  'fr-par-2': { city: 'Paris', cc: 'FR' }, 'se-sto': { city: 'Stockholm', cc: 'SE' },
  'es-mad': { city: 'Madrid', cc: 'ES' }, 'it-mil': { city: 'Milan', cc: 'IT' },
  'no-osl-1': { city: 'Oslo', cc: 'NO' }, 'us-east': { city: 'Newark', cc: 'US' },
  'us-iad': { city: 'Washington', cc: 'US' }, 'us-iad-2': { city: 'Washington', cc: 'US' },
  'us-ord': { city: 'Chicago', cc: 'US' }, 'us-mia': { city: 'Miami', cc: 'US' },
  'us-central': { city: 'Dallas', cc: 'US' }, 'us-west': { city: 'Fremont', cc: 'US' },
  'us-lax': { city: 'Los Angeles', cc: 'US' }, 'us-sea': { city: 'Seattle', cc: 'US' },
  'us-southeast': { city: 'Atlanta', cc: 'US' }, 'ca-central': { city: 'Toronto', cc: 'CA' },
  'br-gru': { city: 'Sao Paulo', cc: 'BR' }, 'ap-south': { city: 'Singapore', cc: 'SG' },
  'sg-sin-2': { city: 'Singapore', cc: 'SG' }, 'ap-west': { city: 'Mumbai', cc: 'IN' },
  'in-bom-2': { city: 'Mumbai', cc: 'IN' }, 'in-maa': { city: 'Chennai', cc: 'IN' },
  'ap-northeast': { city: 'Tokyo', cc: 'JP' }, 'jp-tyo-3': { city: 'Tokyo', cc: 'JP' },
  'jp-osa': { city: 'Osaka', cc: 'JP' }, 'id-cgk': { city: 'Jakarta', cc: 'ID' },
  'ap-southeast': { city: 'Sydney', cc: 'AU' }, 'au-mel': { city: 'Melbourne', cc: 'AU' }
};
const AWS_LOCATION_BY_ID = {
  'eu-west-1': { city: 'Dublin', cc: 'IE', name: 'Ireland' },
  'eu-central-1': { city: 'Frankfurt', cc: 'DE', name: 'Frankfurt' },
  'eu-west-2': { city: 'London', cc: 'GB', name: 'London' },
  'eu-west-3': { city: 'Paris', cc: 'FR', name: 'Paris' },
  'eu-north-1': { city: 'Stockholm', cc: 'SE', name: 'Stockholm' },
  'eu-south-1': { city: 'Milan', cc: 'IT', name: 'Milan' },
  'us-east-1': { city: 'N. Virginia', cc: 'US', name: 'N. Virginia' },
  'us-east-2': { city: 'Ohio', cc: 'US', name: 'Ohio' },
  'us-west-1': { city: 'N. California', cc: 'US', name: 'N. California' },
  'us-west-2': { city: 'Oregon', cc: 'US', name: 'Oregon' },
  'ap-southeast-1': { city: 'Singapore', cc: 'SG', name: 'Singapore' },
  'ap-southeast-2': { city: 'Sydney', cc: 'AU', name: 'Sydney' },
  'ap-northeast-1': { city: 'Tokyo', cc: 'JP', name: 'Tokyo' },
  'ap-northeast-2': { city: 'Seoul', cc: 'KR', name: 'Seoul' },
  'ap-south-1': { city: 'Mumbai', cc: 'IN', name: 'Mumbai' },
  'sa-east-1': { city: 'Sao Paulo', cc: 'BR', name: 'Sao Paulo' },
  'ca-central-1': { city: 'Montreal', cc: 'CA', name: 'Canada' },
  'af-south-1': { city: 'Cape Town', cc: 'ZA', name: 'Cape Town' },
  'me-south-1': { city: 'Bahrain', cc: 'BH', name: 'Bahrain' },
  'me-central-1': { city: null, cc: 'AE', name: 'UAE' }
};
function unknownLocation(id) {
  return { providerRegionId: String(id || ''), regionName: String(id || ''), cityName: null, countryCode: null, countryName: null, flag: '🌐', continent: 'unknown' };
}
function resolveProviderLocation(providerType, regionId, meta) {
  const id = String(regionId || '');
  const m = meta || {};
  if (providerType === 'linode') {
    // Authoritative provider fields first (country outranks label text),
    // then the explicit exact-ID table. Never substring inference.
    const cc = String(m.country || (LINODE_LOCATION_BY_ID[id] ? LINODE_LOCATION_BY_ID[id].cc : '') || '').toUpperCase();
    if (!/^[A-Z]{2}$/.test(cc) || cc === 'ZZ') return unknownLocation(id);
    const countryName = COUNTRY_NAMES[cc] || new Intl.DisplayNames(['en'], {type:'region',fallback:'none'}).of(cc);
    if (!countryName) return unknownLocation(id);
    const flag = FLAG_BY_COUNTRY[cc] || Array.from(cc, c=>String.fromCodePoint(127397 + c.charCodeAt(0))).join('');
    const known = LINODE_LOCATION_BY_ID[id];
    const label = m.label || (known ? (known.city + ', ' + known.cc) : id);
    const city = m.label ? (String(m.label).split(',')[0].trim() || null) : (known ? known.city : null);
    return { providerRegionId: id, regionName: String(label || id), cityName: city, countryCode: cc, countryName, flag, continent: COUNTRY_CONTINENT[cc] || 'unknown' };
  }
  if (providerType === 'do') {
    const known = DO_LOCATION_BY_SLUG[id];
    if (!known) return unknownLocation(id);
    return { providerRegionId: id, regionName: String(m.name || known.name || id), cityName: known.city, countryCode: known.cc, countryName: COUNTRY_NAMES[known.cc] || null, flag: FLAG_BY_COUNTRY[known.cc] || '🌐', continent: COUNTRY_CONTINENT[known.cc] || 'unknown' };
  }
  if (providerType === 'aws') {
    const known = AWS_LOCATION_BY_ID[id];
    if (!known) return unknownLocation(id);
    return { providerRegionId: id, regionName: String(known.name || id), cityName: known.city, countryCode: known.cc, countryName: COUNTRY_NAMES[known.cc] || null, flag: FLAG_BY_COUNTRY[known.cc] || '🌐', continent: COUNTRY_CONTINENT[known.cc] || 'unknown' };
  }
  return unknownLocation(id);
}
// Attach the normalized location to an {s,n}-shaped catalog region entry.
// Additive only: the Phase 8.1 schema is extended, never replaced.
function withCatalogLocation(providerType, entry) {
  if (!entry || (entry.location && entry.location.countryCode !== undefined)) return entry;
  return { ...entry, location: resolveProviderLocation(providerType, entry.s || entry.id) };
}
function imageEmoji(name) {
  const n = String(name || '');
  if (/ubuntu/i.test(n)) return '🟢';
  if (/debian/i.test(n)) return '🔴';
  if (/docker/i.test(n)) return '🐳';
  if (/alma|rocky|centos|fedora/i.test(n)) return '🟠';
  return '💿';
}

export { resolveProviderLocation, imageEmoji, withCatalogLocation };
