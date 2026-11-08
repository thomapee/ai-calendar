// Writes eval/agent/seed.json into a fresh SQLite file through the app's own `openDb` (with its
// migrations) and `seedFromG0` (src/server/mcp/g0-seed.ts), so the real /mcp tools serve the
// frozen G0 calendar.
// usage: node eval/agent/load-seed.mjs <new-file.db>
import fs from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const SRC = path.join(ROOT, 'src');

// The server code is TypeScript with "@/" and extensionless relative imports, which plain Node
// does not resolve. These hooks map such imports to their .ts file and compile it in memory.
const asTsFile = (base) => [base, `${base}.ts`, path.join(base, 'index.ts')].find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
registerHooks({
  resolve(specifier, context, nextResolve) {
    const fromTs = context.parentURL?.endsWith('.ts') && specifier.startsWith('.');
    const base = specifier.startsWith('@/') ? path.join(SRC, specifier.slice(2)) : fromTs ? fileURLToPath(new URL(specifier, context.parentURL)) : null;
    const file = base && asTsFile(base);
    if (file) return { url: pathToFileURL(file).href, shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (!url.startsWith('file:') || !url.endsWith('.ts')) return nextLoad(url, context);
    const source = stripTypeScriptTypes(fs.readFileSync(fileURLToPath(url), 'utf8'), { mode: 'transform' });
    return { format: 'module', source, shortCircuit: true };
  },
});

const out = process.argv[2];
if (!out) {
  console.error('usage: node eval/agent/load-seed.mjs <new-file.db>');
  process.exit(2);
}
if (fs.existsSync(out)) {
  console.error(`refusing to overwrite ${out}: the seed goes into a fresh file`);
  process.exit(2);
}
fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });

const { openDb } = await import(pathToFileURL(path.join(SRC, 'server/db/client.ts')).href);
const { seedFromG0 } = await import(pathToFileURL(path.join(SRC, 'server/mcp/g0-seed.ts')).href);
const seed = JSON.parse(fs.readFileSync(path.join(HERE, 'seed.json'), 'utf8'));
const db = openDb(out, path.join(ROOT, 'drizzle'));
seedFromG0(db, seed);
db.$client.close();
console.log(`seeded ${path.resolve(out)} (now ${seed.now}: ${seed.blocks.length} blocks, ${seed.items.length} items)`);
