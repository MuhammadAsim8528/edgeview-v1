import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { cleanMarkdown } from '../docx_report';
import { CREDENTIAL_FIELDS } from '../credential_store';
import { V1_PROVIDER_IDS } from '../utils/capabilities';
import { extractRowData } from '../stats_router';

const root = process.cwd();
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const serverSource = read('server.ts');
const docxSource = read('server/docx_report.ts');
assert.equal(/function\s+cleanMarkdown\s*\(/.test(serverSource), false, 'server.ts must not define a local cleanMarkdown');
assert.equal((docxSource.match(/function\s+cleanMarkdown\s*\(/g) || []).length, 1, 'docx_report.ts must own the single cleanMarkdown definition');
assert.equal(cleanMarkdown(' [Example](https://example.invalid) **Bold** _Italic_ `Code` ~Strike~ '), 'Example Bold Italic Code Strike');
assert.equal(cleanMarkdown('Contact [team](mailto:info@example.invalid) now'), 'Contact team now');
assert.equal(cleanMarkdown(null), '');
assert.equal(cleanMarkdown(undefined), '');

assert.deepEqual([...V1_PROVIDER_IDS].sort(), ['groq', 'hunter', 'nvidia', 'serper']);
assert.deepEqual([...CREDENTIAL_FIELDS].sort(), ['groq_api_key', 'hunter_api_key', 'nvidia_api_key', 'serper_api_key']);
const engineSource = read('server/v1_engine.ts');
for (const retired of ['searchTavily', 'searchExa', 'searchLinkup', 'scrapeFirecrawl', 'scrapeApifyFallback']) {
  assert.equal(engineSource.includes(retired), false, `${retired} must not remain in v1_engine.ts`);
}
const settingsSource = read('server/settings.ts');
for (const provider of ['firecrawl', 'gemini', 'tavily', 'exa', 'linkup', 'apify']) {
  assert.equal(settingsSource.includes(`${provider}_api_key`), false, `${provider}_api_key must not remain in settings.ts`);
}
assert.equal(read('server/job_manager.ts').includes("const RESEARCH_PROVIDERS = ['serper', 'nvidia', 'groq', 'hunter'] as const;"), true);
assert.equal(read('server/sqlite.ts').includes('CREATE TABLE IF NOT EXISTS research_campaign'), false);
const frontendTypes = read('src/types/index.ts');
for (const deadType of ['SystemProviderHealth', 'SystemHealthResponse']) assert.equal(frontendTypes.includes(`interface ${deadType}`), false, `${deadType} must remain removed`);

const statsSource = read('server/stats_router.ts');
assert.equal(statsSource.includes('function getAllDatasetRows('), false, 'stats_router must not duplicate the canonical getAllDatasetRows name');
assert.equal(statsSource.includes('function getStatsDatasetRows('), true);
assert.equal(statsSource.includes("import { getRawDatasetRows } from './dataset_rows';"), true);
const rawRow = { Date: '20240102', LC_NO: 'LC-SYNTHETIC', HS_CODE: '1234.56', Item: 'Synthetic Widget', Importer: 'Synthetic Importer', Exporter: 'Synthetic Exporter', Country: 'Kenya', TOT_FC: '42.5', QTY: '3', UNT: 'kg' };
const extracted = extractRowData(rawRow);
assert.equal(extracted.date, '2024-01-02');
assert.equal(extracted.invoice_no, 'LC-SYNTHETIC');
assert.equal(extracted.hs_code, '1234.56');
assert.equal(extracted.total_value, 42.5);
assert.equal(extracted.quantity, 3);
assert.equal(extracted.unit, 'KG');
assert.equal(extracted.raw_row, rawRow);

console.log('PASS cleanup invariants: single cleanMarkdown, active provider/settings/credential contracts, no legacy schema/code, and stats route raw-field preservation');
