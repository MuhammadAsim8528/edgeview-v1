import assert from 'node:assert/strict';
import { matchesCompanyCountryQuery } from '../../src/utils/contactSearch';

assert.equal(matchesCompanyCountryQuery('Alpha Co., Ltd', 'Pakistan', 'Alpha Co., Ltd, Pakistan'), true);
assert.equal(matchesCompanyCountryQuery('Example Ltd', 'Bonaire, Sint Eustatius and Saba', 'Example Ltd, Bonaire, Sint Eustatius and Saba'), true);
assert.equal(matchesCompanyCountryQuery('Example Ltd', 'Iran', 'Example Ltd, Iran, Islamic Republic of'), true);
assert.equal(matchesCompanyCountryQuery('Example Ltd', 'Bonaire, Sint Eustatius and Saba', 'Bonaire, Sint Eustatius and Saba'), true);
assert.equal(matchesCompanyCountryQuery('Example Ltd', 'Niger', 'Nigeria'), false);
assert.equal(matchesCompanyCountryQuery('Example Ltd', 'Nigeria', 'Niger'), false);
assert.equal(matchesCompanyCountryQuery('Other Company', 'Pakistan', 'Example Ltd, Pakistan'), false);
assert.equal(matchesCompanyCountryQuery('Example Ltd', 'Pakistan', 'Example Ltd,Pakistan'), true);
console.log('PASS country and company+country search including comma-bearing country labels');
