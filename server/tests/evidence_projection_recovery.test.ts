import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-evidence-projection-'));
process.env.EDGEVIEW_TEST_MODE = '1';
process.env.EDGEVIEW_TEST_DB_DIR = temp;
process.env.EDGEVIEW_SQLITE_DB = path.join(temp, 'operational.db');
process.env.EDGEVIEW_JSON_DB = path.join(temp, 'persistence.json');
process.env.EDGEVIEW_CONFIG = path.join(temp, 'config.json');
process.env.EDGEVIEW_V1_DATA_DIR = path.join(temp, 'runs');

const { persistV1Run } = await import('../v1_engine');
const { projectDeterministicContactFields, persistV1ContactOverlay, hydrateV1ContactEnrichment } = await import('../job_manager');
const { db } = await import('../db');
const { resetDbInstanceForTests } = await import('../sqlite');

const base = {
  company_name: 'Acme Pharmaceuticals', country: 'Kenya', status: 'COMPLETED', started_at: new Date().toISOString(),
  identity_resolution: { official_domain: 'acme.example', confidence: 'high', candidates: [] },
  results: [{ id: 'result-base', run_id: 'run-evidence-base', raw_record_id: 'raw-base', query: 'Acme Pharmaceuticals Kenya', provider: 'direct-http', rank: 1, title: 'Acme Pharmaceuticals', status: 'success', url: 'https://acme.example/contact', text: 'Acme Pharmaceuticals Kenya Jane Example', html: '', links: [], metadata: {}, search_latency_ms: 1 }],
  queries: [], timeline: [], raw_records: [],
  evidence_workspace: {
    chunks: [{ id: 'r1-chunk-1', result_id: 'r1', url: 'https://acme.example/contact', source_type: 'official', text: 'Acme Pharmaceuticals Kenya Jane Example' }],
    accepted_claims: [
      { field: 'leader', value: 'Jane Example', role: 'Chief Executive Officer', source_result_id: 'r1', source_url: 'https://acme.example/contact', source_type: 'official', quote: 'Jane Example' },
      { field: 'email', value: 'info@acme.example', source_result_id: 'missing', source_url: 'https://acme.example/contact', source_type: 'official', quote: 'info@acme.example' },
    ], rejected_claims: [],
  },
} as any;
const strong = {
  ...base, id: 'run-evidence-strong', run_id: 'run-evidence-strong', limits: { max_queries: 4, max_results_per_query: 8, max_scrapes: 8, timeout_ms: 120000 },
  results: [{ ...base.results[0], id: 'result-strong', run_id: 'run-evidence-strong', text: 'Jane Example, Chief Executive Officer' }],
  evidence_workspace: {
    chunks: [{ ...base.evidence_workspace.chunks[0], id: 'result-strong-chunk-1', result_id: 'result-strong', text: 'Jane Example, Chief Executive Officer' }],
    accepted_claims: [{ ...base.evidence_workspace.accepted_claims[0], source_result_id: 'result-strong', quote: 'Jane Example, Chief Executive Officer' }], rejected_claims: [],
  },
};
const historical = projectDeterministicContactFields(strong);
persistV1Run(strong);
assert.deepEqual(historical.contact_persons, [{ name: 'Jane Example', designation: 'Chief Executive Officer', source_url: 'https://acme.example/contact' }]);

const company = { id: 'run-evidence-company', company_name: 'Acme Pharmaceuticals', country: 'Kenya', type: 'IMPORTER', quality_status: 'PENDING', emails_list: ['info@acme.example'], contact_persons: [{ name: 'Jane Example', designation: 'Chief Executive Officer' }] } as any;
db.contacts.set(company.id, company);
db.rebuildIndexes();
await persistV1ContactOverlay(company.id, strong.id, { ...historical, emails_list: ['info@acme.example'] }, true);
await hydrateV1ContactEnrichment();
assert.deepEqual(company.emails_list, ['info@acme.example'], 'the bounded stored overlay preserves historical deterministic email evidence without filtering it against a weaker run');
assert.equal(company.contact_persons[0].designation, 'Chief Executive Officer', 'the stored merged overlay preserves a supported historical designation');

resetDbInstanceForTests();
fs.rmSync(temp, { recursive: true, force: true });
console.log('PASS retained evidence projection and startup overlay revalidation');
