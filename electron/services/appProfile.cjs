const path = require('node:path');
const fs = require('node:fs');

// Resolve before taking the single-instance lock or creating a Chromium session.
// Keep old installations in place. Never override an explicit profile.
function useExistingProfile(app, productName) {
  if (app.commandLine.hasSwitch('user-data-dir')) return;
  const root = app.getPath('appData');
  const legacy = path.join(root,'anime-box');
  const current = app.getPath('userData');
  if (path.relative(current,legacy) && path.relative(current,path.join(root,productName))) return;
  if (!fs.existsSync(path.join(legacy,'anime-box-data'))) return;
  app.setPath('userData',legacy);
  app.setPath('sessionData',legacy);
}

module.exports={useExistingProfile};
