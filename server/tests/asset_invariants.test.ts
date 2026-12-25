import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (file: string) => fs.readFileSync(path.join(root, file));
const readText = (file: string) => read(file).toString('utf8');
const publicMark = 'public/edgeview-mark.png';
const duplicateMark = 'assets/branding/edgeview-mark.png';
const windowsIcon = 'assets/branding/EdgeView.ico';

const png = read(publicMark);
assert.ok(png.length > 0, 'public brand mark must not be empty');
assert.deepEqual(
  [...png.subarray(0, 8)],
  [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  'public brand mark must be a valid PNG',
);
assert.equal(fs.existsSync(path.join(root, duplicateMark)), false, 'duplicate branding PNG must remain removed');

const ico = read(windowsIcon);
assert.ok(ico.length > 0, 'Windows desktop branding icon must not be empty');
assert.deepEqual([...ico.subarray(0, 4)], [0x00, 0x00, 0x01, 0x00], 'Windows desktop branding icon must be a valid ICO');

assert.match(readText('index.html'), /<link rel="icon" type="image\/png" href="\/edgeview-mark\.png" \/>/, 'favicon must use the public brand mark');
assert.match(readText('src/components/Sidebar.tsx'), /src="\/edgeview-mark\.png"/, 'sidebar logo must use the public brand mark');
for (const file of ['index.html', 'src/components/Sidebar.tsx', 'vite.config.ts', 'scripts/package-windows.mjs']) {
  assert.equal(readText(file).includes(duplicateMark), false, `${file} must not reference the duplicate brand mark`);
}

console.log('PASS asset invariants: active public logo and Windows icon preserved, duplicate branding PNG removed');
