// Keep the same checks on Windows and Unix, including machines without a global npm shim.
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const root = path.resolve(__dirname,'..');
function run(...args) {
  const r = spawnSync(process.execPath, args, {cwd:root, stdio:'inherit', windowsHide:true});
  if (r.error) throw r.error;
  if (r.status !== 0) process.exit(r.status || 1);
}
run('--test','--test-concurrency=2','--unhandled-rejections=strict','--test-reporter=spec','tests/*.test.*');
run('scripts/source-inventory.cjs','--check');
run('node_modules/vite/bin/vite.js','build');
if (process.platform==='win32') run('scripts/credentials-check.cjs');
run('scripts/music-audio-check.cjs');
run('scripts/desktop-check.cjs');
if (process.argv.includes('--package')) run('scripts/package-win.cjs', ...process.argv.slice(2).filter(x => x !== '--package'));
