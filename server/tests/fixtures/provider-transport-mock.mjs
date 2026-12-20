import fs from 'node:fs';
import net from 'node:net';
import dns from 'node:dns';

const logPath = process.env.EDGEVIEW_PROVIDER_REQUEST_LOG;
const captured = [];
const nativeFetch = globalThis.fetch;

function record(request) {
  captured.push(request);
  if (logPath) {
    fs.writeFileSync(logPath, JSON.stringify(captured, null, 2));
  }
}

// Site verification uses DNS and pinned sockets independently of fetch.
function blocked(provider) {
  record({ provider });
  throw new Error('Unexpected network operation in offline fixture');
}
const lookup = dns.lookup;
dns.lookup = (host, ...args) => host === '127.0.0.1' ? lookup(host, ...args) : blocked('unexpected-dns');
dns.promises.lookup = async host => {
  if (host !== 'acme.example') return blocked('unexpected-dns');
  record({ provider: 'synthetic-dns' });
  return [{ address: '127.0.0.1', family: 4 }]; // exercise private-address rejection
};
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (options?.host !== '127.0.0.1' || Number(options.port) !== Number(process.env.PORT)) return blocked('unexpected-socket');
  return connect.apply(this, args);
};

// Isolated test-process fetch mock. Every outbound provider URL is answered
// from a synthetic allowlist; anything else throws before a real socket is
// opened, so this run makes zero external calls and touches no paid service.
globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  if (url.startsWith('http://127.0.0.1:') || url.startsWith('http://localhost:')) {
    return nativeFetch(input, init);
  }
  const baseRequest = { url, method: init.method || 'GET' };
  const body = init.body ? JSON.parse(String(init.body)) : {};
  const chatContent = JSON.stringify(['Acme Pharma Kenya official website', 'Acme Pharma Kenya contact management leadership']);
  if (url === 'https://provider.test/v1/models') {
    record({ ...baseRequest, provider: 'nvidia-catalog' });
    return Response.json({ data: [{ id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning' }] });
  }
  if (url === 'https://provider.test/v1/chat/completions') {
    record({ ...baseRequest, provider: 'nvidia-chat', model: body.model });
    if (fs.existsSync(logPath + '.fail-primary')) return Response.json({ error: { message: 'Synthetic failure' } }, { status: 400 });
    return Response.json({ choices: [{ message: { content: chatContent } }] });
  }
  if (url === 'https://api.groq.com/openai/v1/models') {
    record({ ...baseRequest, provider: 'groq-catalog' });
    return Response.json({ data: [{ id: 'openai/gpt-oss-120b', active: true }] });
  }
  if (url === 'https://api.groq.com/openai/v1/chat/completions') {
    record({ ...baseRequest, provider: 'groq-chat', model: body.model });
    return Response.json({ choices: [{ message: { content: chatContent } }] });
  }
  if (new URL(url).origin === 'https://google.serper.dev') {
    record({ ...baseRequest, provider: 'serper' });
    return Response.json({ organic: [{ position: 1, title: 'Acme Pharma Kenya official', link: 'https://acme.example/about', snippet: 'Acme Pharma Kenya official' }] });
  }
  if (url.startsWith('https://acme.example/')) {
    record({ ...baseRequest, provider: 'official-site' });
    return new Response('<html><title>Acme Pharma Kenya</title><body>Acme Pharma Kenya official contact</body></html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
  }
  return blocked('unexpected-fetch');
};
