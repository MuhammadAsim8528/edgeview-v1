import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
const sections = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];
const declared = Object.assign({}, ...sections.map(section => pkg[section] ?? {}));

for (const removed of ['motion', 'recharts', 'autoprefixer', '@eslint/js']) {
  assert.equal(Object.hasOwn(declared, removed), false, `${removed} must not be declared after dependency cleanup`);
  assert.equal(Object.hasOwn(lock.packages, `node_modules/${removed}`), false, `${removed} must not retain a direct lockfile entry`);
}
for (const active of [
  '@tailwindcss/vite', '@vitejs/plugin-react', 'compression', 'docx', 'dotenv', 'esbuild', 'exceljs',
  'express', 'jszip', 'lucide-react', 'mammoth', 'multer', 'pdfkit', 'react', 'react-dom', 'sql.js',
  'tailwindcss', 'vite', 'eslint', 'globals', 'saxes', 'tsx', 'typescript', 'typescript-eslint',
]) {
  assert.equal(Object.hasOwn(declared, active), true, `${active} must remain declared while used by source/build/test paths`);
}
assert.deepEqual(lock.packages[''].dependencies, pkg.dependencies, 'lockfile root dependencies must match package.json');
assert.deepEqual(lock.packages[''].devDependencies, pkg.devDependencies, 'lockfile root devDependencies must match package.json');
console.log('PASS dependency invariants: unused packages removed, active build/runtime/test declarations and lockfile root stay synchronized');
