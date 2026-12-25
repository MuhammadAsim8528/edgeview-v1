import { Router } from 'express';
import { db } from '../db';
import { hydrateContactsFromCache } from '../contact_hydration';

export const companiesRouter = Router();

// 2. Contacts Endpoints
companiesRouter.get('/api/companies', async (req, res) => {
  await hydrateContactsFromCache();

  const contactsList = Array.from(db.contacts.values());
  res.json(contactsList);
});

// Canonical International Importer Directory (concise projection, excl. Pakistan, A→Z)
companiesRouter.get('/api/international-importer-directory', async (req, res) => {
  await hydrateContactsFromCache();
  const { getInternationalImporterDirectory } = await import('../international_importer_directory');
  const contactsList = Array.from(db.contacts.values());
  const directory = await getInternationalImporterDirectory(contactsList as any);
  res.json(directory);
});

companiesRouter.get('/api/companies/:id', async (req, res) => {
  await hydrateContactsFromCache();
  const contact = Array.from(db.contacts.values()).find((c) => c.id === req.params.id);
  if (!contact) {
    return res.status(404).json({ error: 'Company contact not found' });
  }
  res.json(contact);
});

// Read-only, canonical trusted-intelligence projection. Opening this endpoint
// never starts research and never creates a second company-data store.
companiesRouter.get('/api/companies/:id/intelligence', async (req, res) => {
  await hydrateContactsFromCache();
  const contact = Array.from(db.contacts.values()).find((c) => c.id === req.params.id);
  if (!contact) return res.status(404).json({ error: 'Company contact not found' });
  return res.json({
    entity_key: (contact as any).entity_key,
    company_name: contact.company_name,
    country: (contact as any).country || '',
    canonical: contact,
    claims: (contact as any).claims || [],
    contradictions: (contact as any).contradictions || [],
    research_assessment: (contact as any).research_assessment || null,
    evidence: (contact as any).evidence || [],
    sources: (contact as any).sources || [],
  });
});

// Retired pre-V1 enrichment endpoint. Keep an explicit tombstone so stale
// clients cannot accidentally discover or revive the old mutation path.
companiesRouter.post('/api/companies/:id/enrich', (_req, res) => {
  return res.status(410).json({
    success: false,
    code: 'LEGACY_FEATURE_REMOVED',
    message: 'This pre-V1 enrichment endpoint has been retired. Use POST /api/enrich/company.',
    recoverable: true,
    remediation: 'Refresh EdgeView and use Fetch Details from the Contacts view.',
  });
});
