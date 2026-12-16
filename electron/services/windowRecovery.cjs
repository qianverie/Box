// Retry one isolated renderer failure. A second failure within the cooldown
// always requires a decision, including when loading the application file fails.
function manageWindowRecovery(win, {
  load, confirm, quit, release, stopping, now = Date.now, cooldown = 60000,
}) {
  let lastRetry = -Infinity;
  let attempt = 0;
  let prompting = false;
  const alive = () => !stopping() && !win.isDestroyed();
  async function retryOrExit() {
    if (prompting || !alive()) return;
    prompting = true;
    let retry = false;
    try { retry = await confirm(); }
    catch { /* The window can disappear while the native prompt is open. */ }
    finally { prompting = false; }
    if (!alive()) return;
    if (!retry) return quit();
    lastRetry = now();
    return start();
  }
  async function start() {
    if (!alive()) return;
    const id = ++attempt;
    try { await load(); }
    catch {
      if (id === attempt && alive()) return retryOrExit();
    }
  }
  win.webContents.on('render-process-gone', (_e, info) => {
    if (!alive() || info?.reason === 'clean-exit') return;
    ++attempt;
    release();
    if (prompting) return;
    const time = now();
    if (time - lastRetry < cooldown) return void retryOrExit();
    lastRetry = time;
    void start();
  });
  return start();
}
module.exports = {manageWindowRecovery};
