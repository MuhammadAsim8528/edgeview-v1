// Static-only response contract: never relax connect-src for hosting convenience.
export const DOCUMENT_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; worker-src 'self'; connect-src 'none'; img-src 'self' data:; base-uri 'none'; form-action 'none'; object-src 'none'";
export const SECURITY_HEADERS = Object.freeze({
  'Content-Security-Policy': DOCUMENT_CSP + "; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
});
export const DOCUMENT_CACHE = 'no-store';
export const ASSET_CACHE = 'public, max-age=31536000, immutable';
export const HASHED_ASSET = /^assets\/[A-Za-z0-9_.-]+-[A-Za-z0-9_-]{8,}\.(?:js|css)$/;

export function headersFor(relative) {
  let type;
  if (relative === 'index.html') type = 'text/html; charset=utf-8';
  else if (relative === 'THIRD_PARTY_NOTICES.txt') type = 'text/plain; charset=utf-8';
  else if (relative === 'static-manifest.json') type = 'application/json; charset=utf-8';
  else if (HASHED_ASSET.test(relative)) type = relative.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8';
  else throw new Error('Unsupported static response path: ' + relative);
  return { ...SECURITY_HEADERS, 'Content-Type': type, 'Cache-Control': HASHED_ASSET.test(relative) ? ASSET_CACHE : DOCUMENT_CACHE };
}

export function renderNetlifyHeaders() {
  const lines = ['/*', ...Object.entries(SECURITY_HEADERS).map(([name,value]) => '  ' + name + ': ' + value)];
  for (const route of ['/','/index.html','/THIRD_PARTY_NOTICES.txt','/static-manifest.json']) lines.push('',route,'  Cache-Control: '+DOCUMENT_CACHE);
  lines.push('', '/assets/*', '  Cache-Control: ' + ASSET_CACHE);
  return lines.join('\n')+'\n';
}
