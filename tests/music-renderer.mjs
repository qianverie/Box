import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { transformSync } from 'esbuild';

// Transform one UI source file in memory. All Electron, asset and network dependencies are supplied by the caller.
const require = createRequire(import.meta.url);
export function load(file, deps = {}) {
  const source = readFileSync(new URL('../src/' + file, import.meta.url), 'utf8');
  const { code } = transformSync(source, { loader:'jsx', format:'cjs' });
  const mod = {exports:{}};
  new Function('require','module',code)(id => deps[id] ?? require(id),mod);
  return mod.exports;
}
