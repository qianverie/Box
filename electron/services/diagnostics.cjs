const { version } = require('../../package.json');

// Only explicit counters and version fields leave this module. No IPC arguments,
// error strings, paths, document or session identifiers are retained.
const groups = ['desktop','settings','library','downloads','modules','video','comic','novel','music','platforms'];
function createDiagnostics() {
  const failures = {};
  const exits = { main:0, popup:0, guest:0 };
  return {
    failed(group) {
      if (groups.includes(group)) failures[group] = (failures[group] || 0) + 1;
    },
    lost(kind) {
      if (Object.hasOwn(exits, kind)) exits[kind]++;
    },
    report({metrics, store, modules, windows, guests}) {
      return {
        schema:1, version, createdAt:new Date().toISOString(),
        platform:process.platform, arch:process.arch,
        electron:process.versions.electron, chrome:process.versions.chrome, node:process.versions.node,
        uptimeSeconds:Math.floor(process.uptime()),
        windows, guests, processes:metrics.length,
        privateMiB:Math.round(metrics.reduce((n,m)=>n+(m.memory?.privateBytes||0),0)/1024),
        rendererLosses:{...exits}, failedRequests:{...failures},
        dataLocked:Boolean(store.dataLocked), progressLocked:Boolean(store.progressLocked),
        moduleConfigWarning:Boolean(modules.state.warning),
      };
    },
  };
}
module.exports = {createDiagnostics};
