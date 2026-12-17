const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');

// Exercise the same parsers as the app, without starting a player, requesting
// images or forwarding the user's recent queries to new sites.
async function validateCatalogue(domain, source, testKeyword, read, signal) {
  const { checkRequest, subscriptionTransport, allowedOrigins, validEpisode } = require('./subscriptionTransport.cjs');
  const origins = allowedOrigins(source);
  const request = subscriptionTransport(source,read,signal);
  return checkRequest.run(request, async () => {
    const s = {...source, enabled:true};
    let search, details;
    if (domain === 'video') {
      const {searchSource,fetchSourceDetails} = require('./sourceEngine.cjs');
      search = await searchSource(s,testKeyword,8000,signal);
      details = item => fetchSourceDetails(s,item,7000);
    } else if (domain === 'comic' && s.mode === 'custom') {
      const {searchComicsAll,fetchComicDetails} = require('./comicEngine.cjs');
      [search] = await searchComicsAll([s],testKeyword,{signal});
      details = item => fetchComicDetails(s,item);
    } else if (domain === 'novel' && s.mode === 'legado') {
      const {searchNovelsAll,fetchNovelDetails} = require('./novelEngine.cjs');
      [search] = await searchNovelsAll([s],testKeyword,{signal});
      details = item => fetchNovelDetails(s,item);
    } else return false;
    const fold = s => String(s).normalize('NFKC').toLowerCase().replace(/\s+/g,'');
    const hit = search?.items.find(x=>x.title && fold(x.title).includes(fold(testKeyword)));
    if (!hit || search.issue || !hit.detailUrl) return false;
    if (s.chapterMode === 'api' && !s.searchApiConfig?.sourceTemplate) {
      if (!/^[a-z\d_-]{1,100}$/i.test(hit.detailUrl)) return false;
    } else if (!origins.has(new URL(hit.detailUrl).origin)) return false;
    const detail = await details(hit);
    const episodes = domain === 'video' ? detail?.roads?.flatMap(r=>r.episodes) : detail?.chapters;
    return !!episodes?.length && episodes.every(ep=>validEpisode(ep) &&
      (domain==='video' || origins.has(new URL(ep.url).origin)));
  });
}

// Keep large HTML documents and XPath evaluation off the desktop main thread.
// No provider-supplied script runs in this worker.
function probeCandidate(domain, source, keyword, signal) {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise(resolve => {
    const worker = new Worker(__filename, {workerData:{domain,source,keyword},resourceLimits:{maxOldGenerationSizeMb:128}});
    const timer = setTimeout(cancel, 16000);
    let done = false;
    function cancel() { finish(false); }
    function finish(ok) {
      if (done) return;
      done = true;
      signal.removeEventListener('abort',cancel);
      clearTimeout(timer);
      worker.terminate().catch(()=>{});
      resolve(ok === true);
    }
    signal.addEventListener('abort',cancel,{once:true});
    worker.once('message',finish);
    worker.once('error',cancel);
    worker.once('exit',cancel);
  });
}

if (!isMainThread && require.main === module) {
  const {downloadPublicText} = require('./sourceSubscriptions.cjs');
  const {domain,source,keyword} = workerData;
  validateCatalogue(domain,source,keyword,downloadPublicText,AbortSignal.timeout(14500))
    .then(value=>parentPort.postMessage(value),()=>parentPort.postMessage(false));
}
module.exports = {probeCandidate,validateCatalogue};
