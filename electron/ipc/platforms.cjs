const { defaultPlatforms, withSiteDefaults, validatePlatforms } = require('../services/platformSites.cjs');

function register(handle, { store, refreshPlatformFilters }) {
  // An empty list is a saved choice. Leave existing favorites in their original order.
  handle('platforms:list', () => store.getJsonList('platforms', defaultPlatforms()).map(withSiteDefaults));
  handle('platforms:defaults', defaultPlatforms);
  handle('platforms:save', list => {
    const saved = store.saveJsonList('platforms', validatePlatforms(list));
    refreshPlatformFilters?.();
    return saved;
  });
}

module.exports = { id: 'platforms', register };
