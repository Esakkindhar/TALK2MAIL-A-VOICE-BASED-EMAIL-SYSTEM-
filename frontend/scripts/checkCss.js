// Verifies that every CSS class referenced in JSX has a matching rule in src/styles.css.
// Usage: npm run check:css   (exits 1 and lists missing classes if any)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
const defined = new Set([...css.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((m) => m[1]));

// Classes intentionally styled through a parent selector or used only as JS hooks.
const IGNORE = new Set(['icon']);

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? walk(path.join(dir, d.name)) : /\.jsx?$/.test(d.name) ? [path.join(dir, d.name)] : []
  );
}

const used = new Map();
const add = (cls, file) => {
  if (!used.has(cls)) used.set(cls, new Set());
  used.get(cls).add(path.relative(root, file));
};
const literals = (expr) => [...expr.matchAll(/'([^']*)'|"([^"]*)"/g)].map((x) => x[1] ?? x[2]).join(' ');

for (const file of walk(root)) {
  const src = fs.readFileSync(file, 'utf8');
  const chunks = [];
  for (const m of src.matchAll(/className="([^"]*)"/g)) chunks.push(m[1]);
  // className={`a ${cond ? 'b' : ''} c-${x}`}
  for (const m of src.matchAll(/className=\{`([^`]*)`\}/g)) {
    chunks.push(m[1].replace(/\$\{([^}]*)\}/g, (_, expr) => ` ${literals(expr)} `).replace(/(\S)-\s/g, '$1-* '));
  }
  // className={cond ? 'a' : 'b'} and similar expressions
  for (const m of src.matchAll(/className=\{(?!`)([^{}]*)\}/g)) chunks.push(literals(m[1]));
  for (const raw of chunks) {
    for (const cls of raw.split(/\s+/).filter(Boolean)) {
      if (/^[_a-zA-Z][\w-]*\*?$/.test(cls)) add(cls, file);
    }
  }
}

const missing = [...used.keys()]
  .filter((c) => {
    if (IGNORE.has(c)) return false;
    // Dynamic families such as tone-${tone}: at least one rule with that prefix must exist.
    if (c.endsWith('-*')) return ![...defined].some((d) => d.startsWith(c.slice(0, -1)));
    return !defined.has(c);
  })
  .sort();

if (missing.length) {
  console.error(`Missing CSS rules for ${missing.length} class(es):`);
  for (const c of missing) console.error(`  .${c}  (${[...used.get(c)].join(', ')})`);
  process.exit(1);
}
console.log(`CSS check passed: ${used.size} classes used in JSX, all defined in styles.css.`);
