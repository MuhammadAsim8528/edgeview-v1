import { canonicalCompanyIdentityKey, canonicalCountryIdentityKey } from '../../server/company_identity';
import { normalizeCountryExact } from './countryNormalizer';

function exactCountryKey(value: unknown): string {
  return normalizeCountryExact(String(value || '').trim()).toLowerCase().replace(/\s+/g, ' ');
}

/** Match a complete country or an optional company prefix followed by a country.
 * Country labels may themselves contain commas; never guess from lastIndexOf.
 */
export function matchesCompanyCountryQuery(companyName: unknown, country: unknown, query: string): boolean {
  const normalizedQuery = exactCountryKey(query.trim());
  const actualCountry = exactCountryKey(country);
  if (normalizedQuery === actualCountry) return true;
  if (!normalizedQuery || !actualCountry) return false;
  const boundaries = [...normalizedQuery.matchAll(/[\s,]+/g)].map(match => match.index + match[0].length).reverse();
  const suffix = boundaries.map(index => normalizedQuery.slice(index))
    .find(candidate => canonicalCountryIdentityKey(candidate) === actualCountry);
  if (!suffix) return false;
  const prefix = normalizedQuery.slice(0, normalizedQuery.length - suffix.length).replace(/[\s,]+$/, '');
  const company = canonicalCompanyIdentityKey(prefix.replace(/[\s,]+$/, ''));
  return Boolean(company) && canonicalCompanyIdentityKey(companyName).includes(company);
}
