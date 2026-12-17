function register(handle, {searches}) {
  handle('search:run', (payload, sender) => searches.run(sender, payload));
  handle('search:cancel', (token, sender) => searches.cancel(sender, token));
}

module.exports = { id:'search', register };
