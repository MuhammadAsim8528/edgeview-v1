import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { build } from 'esbuild';
import JSZip from 'jszip';
import ts from 'typescript';

const root = process.cwd();
const manifest = fs.readFileSync('docs/LEGACY_ARCHIVE_MANIFEST.md', 'utf8');
const retired = [...manifest.matchAll(/^\| `([^`]+)` \|[^|]+\|\s*(\d+)\s*\| `([a-f0-9]{64})`/gm)]
  .map(match => ({ path: match[1], bytes: Number(match[2]), sha256: match[3] }));
if (!retired.length) throw new Error('Legacy manifest has no parseable file inventory.');
const graphs = {};
const retiredProviderHosts = ['api.apify.com','api.firecrawl.dev','api.tavily.com','api.exa.ai','api.linkup.so'];
for (const [name, entry, platform] of [['backend','server.ts','node'], ['frontend','src/main.tsx','browser']]) {
  const result = await build({ entryPoints: [entry], bundle: true, platform, packages: 'external',
    write: false, metafile: true, logLevel: 'silent', format: 'esm', loader: { '.css': 'empty' } });
  for (const host of retiredProviderHosts) {
    if (result.outputFiles.some(file => file.text.includes(host))) throw new Error(`Retired provider transport remains in ${name}: ${host}`);
  }
  const inputs = Object.keys(result.metafile.inputs).map(file => file.replace(/\\/g, '/')).sort();
  for (const file of inputs.filter(file => /\.[cm]?[jt]sx?$/.test(file))) {
    const rawSource = fs.readFileSync(file, 'utf8');
    const source = ts.createSourceFile(file, rawSource, ts.ScriptTarget.Latest, true);
    // Bundler tree-shaking can hide dead transports while they still sit in
    // active source. Detect retired endpoints before tree-shaking as well.
    // Restrict to executable string/template literals (historical docs and
    // evidence records can legitimately cite retired providers).
    const visit = node => {
      if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
        for (const host of retiredProviderHosts) {
          if (node.text.includes(host)) throw new Error(`Retired provider endpoint remains in active source: ${file}: ${host}`);
        }
      }
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
        && (!node.arguments[0] || !ts.isStringLiteralLike(node.arguments[0]))) {
        throw new Error(`Computed dynamic import requires explicit dependency review: ${file}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  for (const file of retired) {
    if (inputs.includes(file.path)) throw new Error(`Retired module is reachable: ${file.path}`);
  }
  graphs[name] = { files: inputs, count: inputs.length,
    lines: inputs.reduce((sum, file) => sum + fs.readFileSync(file,'utf8').split(/\r?\n/).length, 0) };
}
for (const file of retired) if (fs.existsSync(path.join(root, file.path))) throw new Error(`Retired source restored into active tree: ${file.path}`);
const archivePath = '.archive/edgeview-pre-v1-legacy-2026-10-19.zip';
let archive = { verified: false, reason: 'Local archive not present; CI still verifies no retired imports or source paths.' };
if (fs.existsSync(archivePath)) {
  const bytes = fs.readFileSync(archivePath);
  const expected = manifest.match(/Archive SHA-256: `([a-f0-9]{64})`/)?.[1];
  const digest = crypto.createHash('sha256').update(bytes).digest('hex');
  if (digest !== expected) throw new Error('Legacy archive digest mismatch.');
  const zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
  const allowed = new Set([...retired.map(file => file.path), 'ARCHIVE_README.txt']);
  for (const name of Object.keys(zip.files)) if (!zip.files[name].dir && !allowed.has(name)) throw new Error(`Unexpected archived file: ${name}`);
  for (const file of retired) {
    const entry = zip.file(file.path);
    if (!entry) throw new Error(`Archive missing ${file.path}`);
    const content = await entry.async('nodebuffer');
    if (content.length !== file.bytes || crypto.createHash('sha256').update(content).digest('hex') !== file.sha256) throw new Error(`Archived file integrity mismatch: ${file.path}`);
  }
  archive = { verified: true, files: retired.length, sha256: digest };
}
const supplement = JSON.parse(fs.readFileSync('docs/RETIRED_PROVIDER_SOURCE.json', 'utf8'));
if (fs.existsSync('server/apify.ts')) throw new Error('Retired Apify source was restored.');
const settingsSource = fs.readFileSync('server/settings.ts', 'utf8');
for (const symbol of supplement.retired_symbols) {
  if (settingsSource.includes(`function ${symbol}(`)) throw new Error(`Retired provider test restored: ${symbol}`);
}
let supplementalArchiveVerified = false;
if (fs.existsSync(supplement.archive)) {
  const bytes = fs.readFileSync(supplement.archive);
  if (crypto.createHash('sha256').update(bytes).digest('hex') !== supplement.archive_sha256) throw new Error('Supplemental archive digest mismatch.');
  const zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
  for (const entry of supplement.files) {
    const content = await zip.file(entry.path)?.async('nodebuffer');
    if (!content || content.length !== entry.bytes || crypto.createHash('sha256').update(content).digest('hex') !== entry.sha256) throw new Error('Supplemental archived source integrity mismatch.');
  }
  supplementalArchiveVerified = true;
}
const report = { generated_at: new Date().toISOString(), ...graphs, retired_inputs: 0, archive, supplemental_archive_verified: supplementalArchiveVerified,
  note: 'esbuild dependency closure including literal dynamic imports; CSS excluded from source line count. No runtime data read.' };
fs.writeFileSync('docs/ACTIVE_DEPENDENCY_GRAPH.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ backend: graphs.backend.count, frontend: graphs.frontend.count, retired_inputs: 0, archive }));
