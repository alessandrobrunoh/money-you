// Fills the CSP template with the SHA-256 hashes of the inline <script> blocks in the built index.html.
//
// Angular's critical-CSS inlining (beasties) adds a small inline script that switches the deferred stylesheet from
// media="print" to "all". A strict `script-src 'self'` would block it and leave the app unstyled, so its hash is
// allowed explicitly. Computing it at build time keeps the policy right when Angular changes that snippet.
//
// Usage: node csp-hashes.mjs <index.html> <template> > security-headers.conf
// The template's `__CSP_SCRIPT_HASHES__` placeholder becomes e.g. `'sha256-abc…=' 'sha256-def…='`.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const [indexPath, templatePath] = process.argv.slice(2);
if (!indexPath || !templatePath) {
  console.error('usage: node csp-hashes.mjs <index.html> <template>');
  process.exit(2);
}

const html = readFileSync(indexPath, 'utf8');
const hashes = new Set();
for (const match of html.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi)) {
  const [, attributes = '', body] = match;
  if (/\ssrc\s*=/i.test(attributes) || body.length === 0) continue;
  hashes.add(`'sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}'`);
}

const template = readFileSync(templatePath, 'utf8');
if (!template.includes('__CSP_SCRIPT_HASHES__')) {
  console.error(`${templatePath} has no __CSP_SCRIPT_HASHES__ placeholder`);
  process.exit(1);
}
process.stdout.write(template.replaceAll('__CSP_SCRIPT_HASHES__', [...hashes].join(' ')));
console.error(`csp-hashes: ${hashes.size} inline script(s) allowed`);
