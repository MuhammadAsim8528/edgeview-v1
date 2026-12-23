export type V1ClaimSourceType = 'official' | 'linkedin';

export interface V1EvidenceChunk {
  id: string;
  result_id: string;
  url: string;
  source_type: V1ClaimSourceType;
  text: string;
}

export interface V1ClaimCandidate {
  field?: unknown;
  value?: unknown;
  role?: unknown;
  source_chunk_id?: unknown;
  source_result_id?: unknown;
  source_url?: unknown;
  source_type?: unknown;
  quote?: unknown;
}

export interface V1AcceptedClaim {
  field: 'address' | 'email' | 'phone' | 'leader';
  value: string;
  role?: string;
  source_result_id: string;
  source_url: string;
  source_type: V1ClaimSourceType;
  quote: string;
}

function normalizedSpace(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function normalizedEvidence(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim();
}

function exactQuotedSubstring(text: string, normalizedQuote: string): string | undefined {
  const normalized: string[] = [];
  const offsets: number[] = [];
  let previousSpace = true;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (/\s/.test(character)) {
      if (!previousSpace) {
        normalized.push(' ');
        offsets.push(index);
        previousSpace = true;
      }
    } else {
      normalized.push(character.toLowerCase());
      offsets.push(index);
      previousSpace = false;
    }
  }
  if (normalized.at(-1) === ' ') normalized.pop();
  const start = normalized.join('').indexOf(normalizedQuote);
  if (start < 0) return undefined;
  const end = start + normalizedQuote.length - 1;
  return text.slice(offsets[start], offsets[end] + 1);
}

/**
 * Revalidate a model-originated or previously persisted claim against the
 * retained evidence. A claim is never accepted solely because it appears in
 * accepted_claims. Person names and leadership roles require separate support.
 */
export function validateV1Claim(
  claim: V1ClaimCandidate,
  chunks: V1EvidenceChunk[],
): { accepted?: V1AcceptedClaim; reason?: string } {
  const field = normalizedSpace(claim?.field);
  const value = normalizedSpace(claim?.value);
  const quote = typeof claim?.quote === 'string' ? claim.quote.trim() : '';
  if (!['address', 'email', 'phone', 'leader'].includes(field) || !value || !quote) {
    return { reason: 'claim has no supported field, value or exact quote' };
  }
  const normalizedQuote = normalizedEvidence(quote);
  const chunkId = normalizedSpace(claim?.source_chunk_id);
  const resultId = normalizedSpace(claim?.source_result_id);
  const sourceUrl = normalizedSpace(claim?.source_url);
  const chunk = chunkId
    ? chunks.find(item => item.id === chunkId && item.result_id === resultId && item.url === sourceUrl)
    : chunks.find(item => item.result_id === resultId && item.url === sourceUrl && normalizedEvidence(item.text).includes(normalizedQuote));
  const exactQuote = chunk ? exactQuotedSubstring(chunk.text, normalizedQuote) : undefined;
  if (!chunk || !exactQuote || !normalizedQuote.includes(normalizedEvidence(value))) {
    return { reason: 'claim lacks an exact supporting quote in its cited evidence chunk' };
  }
  if (chunk.source_type === 'linkedin' && field !== 'leader') {
    return { reason: 'LinkedIn evidence may support leadership only' };
  }
  const accepted: V1AcceptedClaim = {
    field: field as V1AcceptedClaim['field'],
    value,
    source_result_id: chunk.result_id,
    source_url: chunk.url,
    source_type: chunk.source_type,
    quote: exactQuote!,
  };
  if (field === 'leader') {
    const role = normalizedSpace(claim?.role);
    if (role) {
      if (!leadershipRoleSupported(value, role, normalizedQuote, normalizedEvidence(chunk.text))) {
        return { accepted, reason: 'leadership role is not supported beside the named person; retained as unknown' };
      }
      accepted.role = role;
    }
  }
  return { accepted };
}

function leadershipRoleSupported(name: string, role: string, _normalizedQuote: string, chunkText: string): boolean {
  const person = normalizedEvidence(name).replace(/^(?:chief executive officer|ceo|president|chairman|chairperson|managing director|general manager|director|founder|owner)\s+/i, '')
    .replace(/\s+(?:chief executive officer|ceo|president|chairman|chairperson|managing director|general manager|director|founder|owner)$/i, '')
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const title = normalizedEvidence(role).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!person || !title) return false;
  // The retained chunk is the claim's complete evidence statement. Reject a
  // leadership designation whenever that statement negates it; do not accept a
  // role merely because its local occurrence looks adjacent to the person.
  if (/\b(?:not|never|no longer|former|previous|formerly|acting)\b/i.test(chunkText)) return false;
  const pair = new RegExp(`(?:${person}\\W{0,12}${title}|${title}\\W{0,12}${person})`, 'i');
  return pair.test(chunkText);
}

