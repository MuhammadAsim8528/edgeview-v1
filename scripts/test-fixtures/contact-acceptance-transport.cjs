// Test-process-only transport. Never delegates to DNS, fetch, or sockets.
const assert = require('node:assert/strict');
const dns = require('node:dns/promises');
const https = require('node:https');
const http = require('node:http');
const { Readable, PassThrough } = require('node:stream');

const company = 'Fixture Cedar Trading';
const host = 'fixturecedar.test';
const foreign = 'fixturecedar.com.ug';
const email = 'orders@fixturecedar.test';
const foreignEmail = 'foreign@fixturecedar.com.ug';
const quote = 'Orders email: ' + email;
const fail = message => { throw new Error('Unexpected synthetic transport operation: ' + message); };

global.fetch = async (input, init) => {
  const url = new URL(String(input));
  const body = JSON.parse(init.body);
  if (url.href === 'https://google.serper.dev/search') {
    assert.match(body.q, /fixture cedar trading.*kenya/i);
    return Response.json({ organic: [
      { position: 1, title: company + ' Uganda', link: 'https://' + foreign + '/contact', snippet: 'Uganda branch' },
      { position: 2, title: company + ' Kenya', link: 'https://' + host + '/contact', snippet: 'Kenya office and contact information' },
    ] });
  }
  if (url.href === 'https://api.groq.com/openai/v1/chat/completions') {
    const user = body.messages.find(message => message.role === 'user').content;
    let request;
    try { request = JSON.parse(user); } catch { /* Query generation uses prose. */ }
    const chunks = request?.chunks;
    const claims = chunks?.filter(chunk => chunk.url === 'https://' + host + '/contact' && chunk.text.includes(quote))
      .slice(0, 1).map(chunk => ({ field: 'email', value: email, source_chunk_id: chunk.id, quote }));
    const content = chunks ? { claims } : [
      company + ' Kenya official site', company + ' Kenya contact',
    ];
    return Response.json({ choices: [{ message: { content: JSON.stringify(content) } }] });
  }
  fail(url.origin);
};

dns.lookup = async hostname => {
  if (hostname !== host && hostname !== foreign) fail('DNS ' + hostname);
  return [{ address: '203.0.113.42', family: 4 }];
};
http.request = () => fail('plaintext HTTP');
https.request = (options, onResponse) => {
  assert.equal(options.hostname, '203.0.113.42');
  assert.equal(options.method, 'GET');
  const hostname = options.headers.host;
  if (hostname !== host && hostname !== foreign) fail('HTTPS ' + hostname);
  const page = options.path === '/contact'
    ? '<p>' + (hostname === host ? quote : 'Uganda office: ' + foreignEmail) + '</p>'
    : '<p>' + company + '</p><a href="/contact">Contact</a>';
  const request = new PassThrough();
  request.setTimeout = () => request;
  request.once('finish', () => {
    const response = Readable.from([Buffer.from(page)]);
    response.statusCode = 200;
    response.headers = { 'content-type': 'text/html; charset=utf-8' };
    onResponse(response);
  });
  return request;
};
