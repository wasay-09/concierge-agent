#!/usr/bin/env node
/**
 * Builds docs/index.html — the single self-contained live demo.
 *
 * The tenant configs and knowledge documents are read from the SAME
 * seed/tenants/ directory the server ingests, so the demo can never drift
 * from the real product. The template already contains a faithful browser
 * port of the retrieval and answering logic; this script only injects data
 * and copies the real widget.js alongside it.
 *
 *   node scripts/build-demo.mjs
 */
import { copyFileSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const seedDir = join(root, 'seed', 'tenants');
const docsDir = join(root, 'docs');

function titleFromFilename(filename) {
  return filename
    .replace(/\.(md|markdown|txt|html?)$/i, '')
    .replace(/^\d+[-_]/, '')
    .replace(/[-_]/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

const tenants = [];
for (const entry of readdirSync(seedDir).sort()) {
  const dir = join(seedDir, entry);
  if (!statSync(dir).isDirectory()) continue;

  const tenant = JSON.parse(readFileSync(join(dir, 'tenant.json'), 'utf8'));
  tenant.documents = readdirSync(dir)
    .filter((file) => /\.(md|markdown|txt|html?)$/i.test(file))
    .sort()
    .map((file) => ({
      title: titleFromFilename(file),
      content: readFileSync(join(dir, file), 'utf8'),
    }));

  tenants.push(tenant);
}

if (tenants.length === 0) {
  throw new Error(`no tenants found under ${seedDir}`);
}

const template = readFileSync(join(here, 'demo-template.html'), 'utf8');
if (!template.includes('__TENANTS__')) {
  throw new Error('demo template is missing the __TENANTS__ placeholder');
}

// `</script>` inside the JSON would close the host <script> tag early.
const payload = JSON.stringify(tenants).replace(/<\//g, '<\\/');
const html = template.replace('__TENANTS__', payload);

mkdirSync(docsDir, { recursive: true });
writeFileSync(join(docsDir, 'index.html'), html, 'utf8');
copyFileSync(join(root, 'public', 'widget.js'), join(docsDir, 'widget.js'));
// Tell GitHub Pages not to run the output through Jekyll.
writeFileSync(join(docsDir, '.nojekyll'), '', 'utf8');

const chunks = tenants.reduce((sum, t) => sum + t.documents.length, 0);
const bytes = Buffer.byteLength(html, 'utf8');
process.stdout.write(
  `docs/index.html written — ${tenants.length} tenants, ${chunks} documents, ${(bytes / 1024).toFixed(0)} KB\n`,
);
