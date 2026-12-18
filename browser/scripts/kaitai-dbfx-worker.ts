import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

// This load hook applies only to the single pinned Kaitai runtime file inside
// the local-worker build. The generated DBF parser uses raw byte reads and
// ASCII field names; the strict adapter decodes approved CP1252 via the
// browser's TextDecoder. Compression and legacy Node codec paths are never
// valid input paths. Replace them with explicit throws rather than bundling a
// polyfill, unresolved bare import, or importScripts fallback.
const runtimeSha256 = '56ff5c27c949aa70cd615a3164914dc8d8446b4bc673f2a0d146745b3c2f9b55';
function replaceMethod(code: string, signature: string, replacement: string): string {
  const start = code.indexOf(signature);
  const closing = '\n        };';
  const end = code.indexOf(closing,start);
  if (start<0 || end<0 || code.indexOf(signature,start+signature.length)!==-1) throw new Error('Pinned Kaitai method layout changed; re-review the browser adapter.');
  return code.slice(0,start)+replacement+code.slice(end+closing.length);
}
export function kaitaiDbfWorkerOnly(): Plugin {
  return {
    name:'edgeview-kaitai-dbf-worker-only', enforce:'pre',
    load(id) {
      if (!id.replace(/\\/g,'/').endsWith('/node_modules/kaitai-struct/KaitaiStream.js')) return null;
      const bytes=readFileSync(id);
      if (createHash('sha256').update(bytes).digest('hex')!==runtimeSha256) throw new Error('Pinned Kaitai runtime bytes changed; re-review before building.');
      let code=bytes.toString('utf8');
      code=replaceMethod(code,'        KaitaiStream.bytesToStr = function (arr, encoding) {',`        KaitaiStream.bytesToStr = function (arr, encoding) {
            if (encoding == null || encoding.toLowerCase() === "ascii") return KaitaiStream.createStringFromArray(arr);
            throw new Error("Only ASCII structural names are decoded by Kaitai in the DBF worker");
        };`);
      code=replaceMethod(code,'        KaitaiStream.processZlib = function (buf) {',`        KaitaiStream.processZlib = function () {
            throw new Error("Compression is unavailable in the bounded DBF worker");
        };`);
      if (/\bimportScripts\s*\(|\brequire\s*\(\s*['"](?:iconv-lite|(?:node:)?(?:zlib|fs))['"]|\bBuffer\.from\s*\(/.test(code)) throw new Error('Unexpected Node or network fallback remains in the Kaitai browser runtime.');
      return {code,map:null};
    },
  };
}
