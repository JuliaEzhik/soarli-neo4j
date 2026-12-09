/** European search scope for ingest + preference filters. */

export interface SearchCountry {
  code: string;
  label: string;
  /** Lowercase substrings that identify the country in a job location string. */
  aliases: string[];
}

export const SEARCH_COUNTRIES: readonly SearchCountry[] = [
  { code: "DE", label: "Germany", aliases: ["germany", "deutschland", "berlin", "munich", "münchen", "hamburg", "frankfurt", "cologne", "köln", "stuttgart", "düsseldorf", "leipzig", "dresden", "nuremberg", "nürnberg", "dach"] },
  { code: "AT", label: "Austria", aliases: ["austria", "österreich", "osterreich", "vienna", "wien", "graz", "linz", "salzburg"] },
  { code: "CH", label: "Switzerland", aliases: ["switzerland", "schweiz", "suisse", "zurich", "zürich", "geneva", "genève", "bern", "basel", "lausanne"] },
  { code: "NL", label: "Netherlands", aliases: ["netherlands", "holland", "amsterdam", "rotterdam", "utrecht", "the hague", "den haag", "eindhoven"] },
  { code: "BE", label: "Belgium", aliases: ["belgium", "belgi", "brussels", "bruxelles", "antwerp", "ghent", "gent"] },
  { code: "FR", label: "France", aliases: ["france", "paris", "lyon", "marseille", "toulouse", "bordeaux", "lille", "nantes"] },
  { code: "ES", label: "Spain", aliases: ["spain", "españa", "espana", "madrid", "barcelona", "valencia", "seville", "bilbao"] },
  { code: "IT", label: "Italy", aliases: ["italy", "italia", "rome", "roma", "milan", "milano", "turin", "torino", "florence"] },
  { code: "PT", label: "Portugal", aliases: ["portugal", "lisbon", "lisboa", "porto"] },
  { code: "IE", label: "Ireland", aliases: ["ireland", "dublin", "cork", "galway"] },
  { code: "PL", label: "Poland", aliases: ["poland", "polska", "warsaw", "warszawa", "krakow", "kraków", "wroclaw", "gdansk"] },
  { code: "CZ", label: "Czechia", aliases: ["czech", "czechia", "prague", "praha", "brno"] },
  { code: "SE", label: "Sweden", aliases: ["sweden", "sverige", "stockholm", "gothenburg", "göteborg", "malmö", "malmo"] },
  { code: "NO", label: "Norway", aliases: ["norway", "norge", "oslo", "bergen"] },
  { code: "DK", label: "Denmark", aliases: ["denmark", "danmark", "copenhagen", "københavn", "kopenhagen", "aarhus"] },
  { code: "FI", label: "Finland", aliases: ["finland", "suomi", "helsinki", "espoo", "tampere"] },
  { code: "UK", label: "United Kingdom", aliases: ["united kingdom", "uk", "england", "scotland", "wales", "london", "manchester", "edinburgh", "bristol", "cambridge", "oxford"] },
];

const NON_EU_REMOTE = /\b(us|usa|united states|india|canada|brazil|apac|latam|singapore|australia|mexico|china|japan)\b/;

export function countryCodes(): string[] {
  return SEARCH_COUNTRIES.map((c) => c.code);
}

/** Major cities for the search-preferences picker (dropdown + chips). */
export interface SearchCity {
  name: string;
  country: string;
}

export const SEARCH_CITIES: readonly SearchCity[] = [
  { name: "Berlin", country: "DE" },
  { name: "Munich", country: "DE" },
  { name: "Hamburg", country: "DE" },
  { name: "Frankfurt", country: "DE" },
  { name: "Cologne", country: "DE" },
  { name: "Stuttgart", country: "DE" },
  { name: "Düsseldorf", country: "DE" },
  { name: "Leipzig", country: "DE" },
  { name: "Dresden", country: "DE" },
  { name: "Nuremberg", country: "DE" },
  { name: "Hannover", country: "DE" },
  { name: "Bremen", country: "DE" },
  { name: "Karlsruhe", country: "DE" },
  { name: "Heidelberg", country: "DE" },
  { name: "Freiburg", country: "DE" },
  { name: "Aachen", country: "DE" },
  { name: "Vienna", country: "AT" },
  { name: "Graz", country: "AT" },
  { name: "Linz", country: "AT" },
  { name: "Salzburg", country: "AT" },
  { name: "Zurich", country: "CH" },
  { name: "Geneva", country: "CH" },
  { name: "Basel", country: "CH" },
  { name: "Bern", country: "CH" },
  { name: "Lausanne", country: "CH" },
  { name: "Amsterdam", country: "NL" },
  { name: "Rotterdam", country: "NL" },
  { name: "Utrecht", country: "NL" },
  { name: "The Hague", country: "NL" },
  { name: "Eindhoven", country: "NL" },
  { name: "Brussels", country: "BE" },
  { name: "Antwerp", country: "BE" },
  { name: "Ghent", country: "BE" },
  { name: "Paris", country: "FR" },
  { name: "Lyon", country: "FR" },
  { name: "Marseille", country: "FR" },
  { name: "Toulouse", country: "FR" },
  { name: "Bordeaux", country: "FR" },
  { name: "Lille", country: "FR" },
  { name: "Nantes", country: "FR" },
  { name: "Madrid", country: "ES" },
  { name: "Barcelona", country: "ES" },
  { name: "Valencia", country: "ES" },
  { name: "Seville", country: "ES" },
  { name: "Bilbao", country: "ES" },
  { name: "Milan", country: "IT" },
  { name: "Rome", country: "IT" },
  { name: "Turin", country: "IT" },
  { name: "Florence", country: "IT" },
  { name: "Lisbon", country: "PT" },
  { name: "Porto", country: "PT" },
  { name: "Dublin", country: "IE" },
  { name: "Cork", country: "IE" },
  { name: "Warsaw", country: "PL" },
  { name: "Krakow", country: "PL" },
  { name: "Wroclaw", country: "PL" },
  { name: "Gdansk", country: "PL" },
  { name: "Prague", country: "CZ" },
  { name: "Brno", country: "CZ" },
  { name: "Stockholm", country: "SE" },
  { name: "Gothenburg", country: "SE" },
  { name: "Malmö", country: "SE" },
  { name: "Oslo", country: "NO" },
  { name: "Bergen", country: "NO" },
  { name: "Copenhagen", country: "DK" },
  { name: "Aarhus", country: "DK" },
  { name: "Helsinki", country: "FI" },
  { name: "Tampere", country: "FI" },
  { name: "London", country: "UK" },
  { name: "Manchester", country: "UK" },
  { name: "Edinburgh", country: "UK" },
  { name: "Bristol", country: "UK" },
  { name: "Cambridge", country: "UK" },
  { name: "Oxford", country: "UK" },
];

/** Cities offered for the current country selection (All Europe → full list). */
export function citiesForCountries(countries: string[]): SearchCity[] {
  if (!countries.length) return [...SEARCH_CITIES];
  const set = new Set(countries);
  const scoped = SEARCH_CITIES.filter((c) => set.has(c.country));
  return scoped.length ? scoped : [...SEARCH_CITIES];
}

export function detectCountryCodes(location: string): string[] {
  const l = location.toLowerCase();
  if (!l) return [];
  return SEARCH_COUNTRIES.filter((c) => c.aliases.some((a) => l.includes(a)) || new RegExp(`\\b${c.code.toLowerCase()}\\b`).test(l)).map((c) => c.code);
}

/** True for European locations or Europe-friendly remote (not clearly US/India/etc.). */
export function isEuropeOrRemote(location: string): boolean {
  const l = location.toLowerCase().trim();
  if (!l) return false;
  if (detectCountryCodes(l).length) return true;
  if (/europe|eu-wide|eea|emea/.test(l)) return true;
  if (/remote/.test(l)) return !NON_EU_REMOTE.test(l);
  return false;
}

/** @deprecated Prefer isEuropeOrRemote / locationAllowed. Kept for older call sites. */
export function isGermanyOrRemote(location: string): boolean {
  return locationAllowed(location, ["DE"], true);
}

/**
 * Whether a job location is acceptable for the user's country list.
 * Empty `countries` → any European location (same as ingest scope).
 */
export function locationAllowed(location: string, countries: string[], remoteOk: boolean): boolean {
  const l = location.toLowerCase().trim();
  if (!l) return true;
  const codes = countries.length ? countries : countryCodes();
  const hit = detectCountryCodes(l);
  if (hit.some((c) => codes.includes(c))) return true;
  if (/europe|eu-wide|eea|emea/.test(l) && codes.length) return true;
  if (remoteOk && /remote/.test(l) && !NON_EU_REMOTE.test(l)) return true;
  // Country-wide labels like "Germany" already covered by aliases; bare "Remote" covered above.
  return false;
}
