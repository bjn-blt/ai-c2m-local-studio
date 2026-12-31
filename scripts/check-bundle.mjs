import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const directory = 'dist/assets';
const files = readdirSync(directory);
const budgets = [
  { name: 'Application entry', pattern: /^index-.*\.js$/, bytes: 350_000, gzip: 110_000 },
  { name: 'Lazy Monaco editor', pattern: /^CodeEditor-.*\.js$/, bytes: 3_600_000, gzip: 950_000 },
  { name: 'Lazy 3D model viewer', pattern: /^ModelViewer-.*\.js$/, bytes: 750_000, gzip: 200_000 },
  { name: 'Lazy PDF viewer', pattern: /^PdfViewer-.*\.js$/, bytes: 600_000, gzip: 180_000 },
  { name: 'On-demand TypeScript worker', pattern: /^ts\.worker-.*\.js$/, bytes: 6_500_000 },
  { name: 'On-demand PDF worker', pattern: /^pdf\.worker\.min-.*\.mjs$/, bytes: 1_500_000 },
];
for (const budget of budgets) {
  const file = files.find((file) => budget.pattern.test(file));
  if (!file) throw new Error(`Missing expected build output: ${budget.name}`);
  const content = readFileSync(join(directory, file));
  if (content.byteLength > budget.bytes)
    throw new Error(
      `${budget.name} exceeds its reviewed raw bundle budget (${content.byteLength} > ${budget.bytes} bytes).`,
    );
  if (budget.gzip && gzipSync(content).byteLength > budget.gzip)
    throw new Error(`${budget.name} exceeds its reviewed gzip bundle budget.`);
}
const total = (folder) =>
  readdirSync(folder).reduce((sum, file) => {
    const path = join(folder, file);
    return sum + (statSync(path).isDirectory() ? total(path) : statSync(path).size);
  }, 0);
if (total('dist') > 18_000_000)
  throw new Error('Production assets exceed the reviewed 18 MB total budget.');
console.log(
  `Bundle budgets passed (${budgets.length} reviewed entry/lazy modules and 18 MB total ceiling).`,
);
