import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import initSqlJs from 'sql.js';
import JSZip from 'jszip';
import { spawn } from 'node:child_process';
import { unusedTestPort } from './test-server-port.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'edgeview-duplicate-source-'));
const port = await unusedTestPort();
const base = `http://127.0.0.1:${port}`;
let child = spawn(process.execPath, ['dist/server.cjs'], { cwd: process.cwd(), env: { ...process.env, PORT: String(port), NODE_ENV: 'test', EDGEVIEW_TEST_MODE: '1', EDGEVIEW_TEST_DB_DIR: root, EDGEVIEW_JSON_DB: path.join(root, 'persistence.json'), EDGEVIEW_SQLITE_DB: path.join(root, 'operational.db'), EDGEVIEW_CONFIG: path.join(root, 'config.json'), EDGEVIEW_V1_DATA_DIR: path.join(root, 'runs'), SERPER_API_KEY: '', HUNTER_API_KEY: '', NVIDIA_API_KEY: '', GROQ_API_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
let stderr = ''; child.stderr.on('data', chunk => { stderr += String(chunk); });
const fields = [{ name: 'BE_LINK', type: 'C', length: 8 }, { name: 'QTY', type: 'N', length: 4 }, { name: 'BE_DATE', type: 'D', length: 8 }];
const recordLength = 1 + fields.reduce((sum, field) => sum + field.length, 0);
const headerLength = 32 + fields.length * 32 + 1 + 263;
const buffer = Buffer.alloc(headerLength + recordLength + 1, 0);
buffer[0] = 0x30; buffer.writeUInt32LE(1, 4); buffer.writeUInt16LE(headerLength, 8); buffer.writeUInt16LE(recordLength, 10); buffer[29] = 3;
for (const [index, field] of fields.entries()) { const offset = 32 + index * 32; buffer.write(field.name, offset, 'ascii'); buffer[offset + 11] = field.type.charCodeAt(0); buffer[offset + 16] = field.length; }
buffer[32 + fields.length * 32] = 0x0d; buffer[headerLength] = 0x20; buffer.write('LINK0001', headerLength + 1, 'latin1'); buffer.write('   2', headerLength + 9, 'latin1'); buffer.write('20260101', headerLength + 13, 'latin1'); buffer[headerLength + recordLength] = 0x1a;
async function upload() { const form = new FormData(); form.append('file', new Blob([buffer]), 'duplicate-source.nvl'); return fetch(`${base}/api/files/upload`, { method: 'POST', body: form }); }
async function stop() { if (child.exitCode === null && child.signalCode === null) { const stopped = new Promise(resolve => child.once('exit', resolve)); child.kill('SIGTERM'); await stopped; } }
try {
  for (let attempt = 0; attempt < 200; attempt++) { try { const response = await fetch(`${base}/api/health`); if (response.ok) break; } catch {} await new Promise(resolve => setTimeout(resolve, 250)); }
  const first = await upload(); assert.equal(first.status, 201, stderr.slice(-1000));
  const created = await first.json(); const id = created.data?.id || created.id;
  const initialExport = await fetch(`${base}/api/files/${id}/source-export`); assert.equal(initialExport.status, 200);
  const duplicate = await upload(); assert.equal(duplicate.status, 200);
  const duplicateBody = await duplicate.json(); assert.equal(duplicateBody.duplicate, true);
  assert.ok(duplicateBody.data?.source_manifest || duplicateBody.source_manifest, 'duplicate response must preserve provenance');
  const runtimeExport = await fetch(`${base}/api/files/${id}/source-export`);
  assert.equal(runtimeExport.status, 200, 'duplicate upload must not discard source manifest in runtime state');
  const archive = await JSZip.loadAsync(Buffer.from(await runtimeExport.arrayBuffer()));
  assert.deepEqual(Buffer.from(await archive.file('source.dbf').async('uint8array')), buffer);
  await stop();
  const restarted = spawn(process.execPath, ['dist/server.cjs'], { cwd: process.cwd(), env: { ...process.env, PORT: String(port), NODE_ENV: 'test', EDGEVIEW_TEST_MODE: '1', EDGEVIEW_TEST_DB_DIR: root, EDGEVIEW_JSON_DB: path.join(root, 'persistence.json'), EDGEVIEW_SQLITE_DB: path.join(root, 'operational.db'), EDGEVIEW_CONFIG: path.join(root, 'config.json'), EDGEVIEW_V1_DATA_DIR: path.join(root, 'runs'), SERPER_API_KEY: '', HUNTER_API_KEY: '', NVIDIA_API_KEY: '', GROQ_API_KEY: '' }, stdio: ['ignore', 'ignore', 'pipe'] });
  child = restarted;
  for (let attempt = 0; attempt < 200; attempt++) { try { const response = await fetch(`${base}/api/health`); if (response.ok) break; } catch {} await new Promise(resolve => setTimeout(resolve, 250)); }
  assert.equal((await fetch(`${base}/api/files/${id}/source-export`)).status, 200, 'restart must retain exact source export');
  console.log('PASS duplicate NVL upload preserves source manifest and lossless export before and after restart');
} finally { await stop(); fs.rmSync(root, { recursive: true, force: true }); }
