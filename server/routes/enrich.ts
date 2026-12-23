import { Router, Request, Response } from 'express';
import { db } from '../db';
import { getAppSettings, saveAppSettings } from '../settings';
import { buildV1Capabilities, unavailableCapabilityResponse, boundedText } from '../utils/capabilities';
import { runV1Enrichment } from '../v1_engine';
import { persistV1ContactOverlay, projectHistoricalContactFields } from '../job_manager';
import { selectContactEntity } from '../contact_projection';
import { canonicalCompanyIdentityKey } from '../company_identity';

export const enrichRouter = Router();

enrichRouter.post('/company', async (req: Request, res: Response) => {
  try {
    const { company_name, id, forceFetch, country, entity_key } = req.body;
    let cleanCompany: string;
    let cleanCountry: string | undefined;
    try {
      cleanCompany = boundedText(company_name, 'Company name', 300, true)!;
      cleanCountry = boundedText(country, 'Country', 120);
      boundedText(id, 'Contact id', 200);
      boundedText(entity_key, 'Entity key', 500);
    } catch (error: any) {
      return res.status(400).json({ success: false, error: error?.message || 'Invalid enrichment input.' });
    }

    let resolvedCountry = cleanCountry || '';
    const contactList = Array.from(db.contacts.values());
    let ctxContact = selectContactEntity(contactList, { id, company_name: cleanCompany, country: resolvedCountry, entity_key });
    if (!ctxContact && !id && !country && !entity_key) {
      const matches = contactList.filter((contact) => canonicalCompanyIdentityKey(contact.company_name) === canonicalCompanyIdentityKey(cleanCompany));
      if (matches.length > 1) {
        return res.status(409).json({ success: false, error: 'Company name is ambiguous. Supply contact id, entity_key, or country.' });
      }
    }
    if (!resolvedCountry && ctxContact) resolvedCountry = String(ctxContact.country || ctxContact.normalized_country || '').trim();
    if (!resolvedCountry) return res.status(400).json({ success: false, error: 'Country is required for identity-anchored V1 enrichment.' });
    const capability = buildV1Capabilities().company_enrichment;
    if (!capability.available) return unavailableCapabilityResponse(res, capability);
    const run = await runV1Enrichment(cleanCompany, resolvedCountry);
    if (ctxContact) {
      const projected = projectHistoricalContactFields(run);
      Object.assign(ctxContact, projected, {
        edgeview_v1_run_id: run.id,
        last_updated: new Date().toISOString(),
      });
      await persistV1ContactOverlay(ctxContact.id, run.id, projected, true);
      db.rebuildIndexes();
    }
    // A provider-level FAILED run is still a successfully captured V1 record.
    // Return it to the UI so the user can inspect every failure instead of
    // turning a transparent provider failure into an opaque HTTP error.
    // Keep the interactive response small. Full immutable payloads stay
    // available through /api/v1/runs/:id and the Research UI; returning them
    // here made the Enrich button transfer megabytes before it could settle.
    res.status(200).json({
      success: true,
      run: {
        id: run.id,
        status: run.status,
        company_name: run.company_name,
        country: run.country,
        result_count: run.results.length,
        raw_record_count: run.raw_records.length,
        completed_at: run.completed_at,
      },
      contact_id: ctxContact?.id || null,
    });
  } catch (err: any) {
    console.error('Error in /api/enrich/company:', err);
    res.status(400).json({ success: false, error: err?.message || 'Failed to enrich company details' });
  }
});
