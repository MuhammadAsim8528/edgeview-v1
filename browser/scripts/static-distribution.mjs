import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DOCUMENT_CSP, HASHED_ASSET, SECURITY_HEADERS, headersFor, renderNetlifyHeaders } from './static-policy.mjs';

const manifestName='static-manifest.json';
const sha256=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function regularFile(root,relative) {
  const absolute=path.join(root,relative);
  const info=fs.lstatSync(absolute);
  assert.ok(info.isFile()&&!info.isSymbolicLink(),'Not a regular static file: '+relative);
  return fs.readFileSync(absolute);
}

// This is an integrity and packaging check, not a substitute for code review.
export function inspectStaticDistribution(root) {
  const rootInfo=fs.lstatSync(root);
  assert.ok(rootInfo.isDirectory()&&!rootInfo.isSymbolicLink(),'Static output must be a real directory');
  const allowed=new Set(['index.html','assets','_headers','THIRD_PARTY_NOTICES.txt',manifestName]);
  for(const entry of fs.readdirSync(root)) assert.ok(allowed.has(entry),'Unexpected static output: '+entry);
  const assetsDir=path.join(root,'assets'), assetsInfo=fs.lstatSync(assetsDir);
  assert.ok(assetsInfo.isDirectory()&&!assetsInfo.isSymbolicLink(),'Static assets directory must not be a link');
  const assets=fs.readdirSync(assetsDir).sort().map(name=>'assets/'+name);
  assert.ok(assets.some(name=>name.endsWith('.js'))&&assets.some(name=>name.endsWith('.css')),'Missing entry assets');
  for(const asset of assets) assert.ok(HASHED_ASSET.test(asset),'Unexpected/unversioned asset: '+asset);
  const files=['index.html','THIRD_PARTY_NOTICES.txt',...assets].map(relative=>{
    const bytes=regularFile(root,relative), headers=headersFor(relative);
    assert.ok(bytes.length>0,'Empty static file: '+relative);
    return {path:relative,bytes:bytes.length,sha256:sha256(bytes),contentType:headers['Content-Type'],cacheControl:headers['Cache-Control']};
  });
  const config=regularFile(root,'_headers');
  assert.equal(config.toString('utf8').replace(/\r\n/g,'\n'),renderNetlifyHeaders(),'Static _headers drifted from the canonical response policy');
  const html=regularFile(root,'index.html').toString('utf8');
  assert.ok(html.includes('http-equiv="Content-Security-Policy" content="'+DOCUMENT_CSP+'"'),'Document defense-in-depth CSP is missing or changed');
  assert.ok(html.includes('<meta name="referrer" content="no-referrer">'),'Document referrer policy is missing');
  const available=new Set(assets);
  const scripts=[...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  const styles=[...html.matchAll(/<link\b[^>]*\brel=["']stylesheet["'][^>]*>/gi)];
  assert.ok(scripts.length>0&&styles.length>0,'Missing HTML entry references');
  for(const [,attributes,body] of scripts) {
    const url=attributes.match(/\bsrc=["']([^"']+)["']/i)?.[1];
    assert.ok(!body.trim()&&url?.startsWith('./assets/')&&available.has(url.slice(2))&&url.endsWith('.js'),'Script entry must be a relative packaged JavaScript asset');
  }
  for(const [tag] of styles) {
    const url=tag.match(/\bhref=["']([^"']+)["']/i)?.[1];
    assert.ok(url?.startsWith('./assets/')&&available.has(url.slice(2))&&url.endsWith('.css'),'Style entry must be a relative packaged CSS asset');
  }
  const payload={format:1,securityHeaders:SECURITY_HEADERS,netlifyHeadersSha256:sha256(config),files};
  return {...payload,buildSha256:sha256(JSON.stringify(payload))};
}
export function writeStaticManifest(root) {
  const manifest=inspectStaticDistribution(root);
  // Vite empties the output each build. Refuse an unexpected prior manifest.
  fs.writeFileSync(path.join(root,manifestName),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
  return manifest;
}
export function verifyStaticManifest(root) {
  const expected=inspectStaticDistribution(root);
  const actual=JSON.parse(regularFile(root,manifestName).toString('utf8'));
  assert.deepEqual(actual,expected,'Static manifest does not match packaged bytes, paths or policy');
  return actual;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const root=fileURLToPath(new URL('../dist/',import.meta.url));
  const manifest=process.argv.includes('--verify')?verifyStaticManifest(root):writeStaticManifest(root);
  console.log(JSON.stringify({staticBuildSha256:manifest.buildSha256,files:manifest.files.length,bytes:manifest.files.reduce((sum,file)=>sum+file.bytes,0)}));
}
