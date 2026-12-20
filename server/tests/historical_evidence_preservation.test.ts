import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { V1Run, V1Result } from '../v1_engine';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-history-preservation-'));
process.env.EDGEVIEW_V1_DATA_DIR = root;
try {
  const { persistV1Run } = await import('../v1_engine');
  const { projectHistoricalContactFields, projectDeterministicContactFields } = await import('../job_manager');
  const base: V1Run = {
    id: 'run-trusted-history', company_name: 'Trustanchor Medical Limited', country: 'Kenya', status: 'COMPLETED',
    started_at: '2025-01-01T00:00:00.000Z', queries: [], results: [], raw_records: [], timeline: [],
    limits: { max_queries: 3, max_results_per_query: 8, max_scrapes: 8, timeout_ms: 10000 },
  };
  const result: V1Result = {
    id: 'trusted-result', run_id: base.id, raw_record_id: 'synthetic-fixture', query: 'Trustanchor Medical Limited Kenya',
    provider: 'serper', rank: 1, title: 'Trustanchor Medical Limited Kenya Official Website',
    url: 'https://trustanchor.co.ke/contact', snippet: 'Trustanchor Medical Limited Kenya official contact',
    links: [], metadata: {}, search_latency_ms: 1, status: 'success',
  };
  const html = '<a href="mailto:info@trustanchor.co.ke">Email</a><a href="tel:+254207658432">Call</a>'
    + '<script type="application/ld+json">{"@type":"Organization","address":{"streetAddress":"22 Acacia Road","addressLocality":"Nairobi","addressCountry":"Kenya"},"employee":{"@type":"Person","name":"Jane Example","jobTitle":"Managing Director"}}</script>';
  base.results = [result, { ...result, id: 'official-page', provider: 'direct-http', html,
    text: 'Trustanchor Medical Limited Kenya Phone: +254207658432 Email: info@trustanchor.co.ke',
    links: ['https://www.linkedin.com/company/trustanchor-medical/'] }];
  const strong = projectDeterministicContactFields(base);
  assert.equal(strong.website, 'https://trustanchor.co.ke');
  assert.ok(strong.addresses.length && strong.contact_persons.length && strong.social_links.length);
  persistV1Run(base);
  const claimCompany = { company_name: 'Acme Pharmaceuticals', country: 'Kenya' };
  const claimRun = {
    ...base, ...claimCompany, id: 'run-trusted-claim', started_at: '2026-01-01T00:00:00.000Z',
    identity_resolution: { official_domain: 'acme-pharmaceuticals.example', confidence: 'high' as const, candidates: [] },
    results: [{ ...base.results[1], id: 'claim-result', run_id: 'run-trusted-claim', url: 'https://acme-pharmaceuticals.example/contact', text: 'Jane Example, Managing Director', html: '' }],
    evidence_workspace: {
      chunks: [{ id: 'claim-result-chunk-1', result_id: 'claim-result', url: 'https://acme-pharmaceuticals.example/contact', source_type: 'official' as const, text: 'Jane Example, Managing Director' }],
      accepted_claims: [{ field: 'leader' as const, value: 'Jane Example', role: 'Managing Director', source_result_id: 'claim-result', source_url: 'https://acme-pharmaceuticals.example/contact', source_type: 'official' as const, quote: 'Jane Example, Managing Director' }], rejected_claims: [],
    },
  };
  persistV1Run(claimRun);
  const weakClaimRun = {
    ...claimRun, id: 'run-weak-claim', started_at: '2026-02-01T00:00:00.000Z',
    results: [{ ...base.results[1], id: 'weak-claim-result', run_id: 'run-weak-claim', text: 'Jane Example', html: '' }],
    evidence_workspace: {
      chunks: [{ id: 'weak-claim-result-chunk-1', result_id: 'weak-claim-result', url: 'https://acme-pharmaceuticals.example/contact', source_type: 'official' as const, text: 'Jane Example' }],
      accepted_claims: [{ field: 'leader' as const, value: 'Jane Example', role: 'Chief Executive Officer', source_result_id: 'weak-claim-result', source_url: 'https://acme-pharmaceuticals.example/contact', source_type: 'official' as const, quote: 'Jane Example' }], rejected_claims: [],
    },
  };
  persistV1Run(weakClaimRun);
  const preservedTitle = projectHistoricalContactFields(weakClaimRun).contact_persons.find(person => person.name === 'Jane Example');
  assert.equal(preservedTitle?.designation, 'Managing Director', 'a weaker current title-less projection must not erase a supported historical designation');
  for (let i = 0; i < 25; i += 1) persistV1Run({ ...base, id: `run-weak-history-${i}`, started_at: `2026-01-${String(i + 1).padStart(2,'0')}T00:00:00.000Z`, status: 'FAILED', results: [] });
  persistV1Run({ ...base, id: 'run-other-country', country: 'Uganda', results: [] });
  const projected = projectHistoricalContactFields({ ...base, id: 'run-current-weak', status: 'FAILED', started_at: '2026-10-19T00:00:00.000Z', results: [] });
  assert.equal(projected.website, strong.website, '25 later weak runs must not erase a trusted official site');
  assert.deepEqual(projected.emails_list, strong.emails_list);
  assert.deepEqual(projected.phones_list, strong.phones_list);
  assert.equal(projected.addresses[0].address, strong.addresses[0]);
  assert.equal(projected.contact_persons[0].name, 'Jane Example');
  assert.ok(projected.socials.some(item => /linkedin/.test(item.url)));
  const otherCountry = projectHistoricalContactFields({ ...base, id: 'run-uganda-weak', country: 'Uganda', results: [] });
  assert.equal(otherCountry.emails_list.length, 0, 'historical evidence must remain country-isolated');
  console.log('PASS historical website, email, phone, address, leadership and social evidence survives 25 weak refreshes with country isolation.');
} finally { delete process.env.EDGEVIEW_V1_DATA_DIR; fs.rmSync(root, { recursive: true, force: true }); }
