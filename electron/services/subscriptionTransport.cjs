const { AsyncLocalStorage } = require('node:async_hooks');
const { publicUrl, downloadPublicText } = require('./publicDownload.cjs');
const checkRequest = new AsyncLocalStorage();

const allowedOrigins = s => new Set([s.baseURL, s.searchApiConfig?.request?.url, s.chapterApiConfig?.request?.url,
  s.searchApiConfig?.sourceTemplate, s.searchURL].filter(Boolean).map(u=>new URL(u).origin));

function subscriptionTransport(source, read, signal) {
  const origins = allowedOrigins(source);
  let remaining=3;
  return async (url,headers,requestSignal) => {
    if (--remaining<0 || !origins.has(new URL(url).origin)) throw Error('目录地址已变化');
    const safe = {};
    for (const key of ['User-Agent','Accept','Referer']) if (headers?.[key]) safe[key]=headers[key];
    return read(url,{headers:safe, signal:signal ? AbortSignal.any([signal,requestSignal]) : requestSignal});
  };
}

function publicLink(url) {
  try {return !!publicUrl(url);} catch {return false;}
}

function validEpisode(ep) {
  return ep?.name && publicLink(ep.url) && (!ep.directVideoUrl || publicLink(ep.directVideoUrl));
}

// Subscribe only to declarative, public data. Keep the same host checks for
// subsequent searches and detail requests, even after the sample passed.
function managedLoad(fn) {
  return async function (source,...args) {
    if (!source?._subscribed || checkRequest.getStore()) return fn(source,...args);
    const value = await checkRequest.run(subscriptionTransport(source,downloadPublicText),fn,source,...args);
    if (value?.roads) value.roads = value.roads.map(road=>({...road,episodes:road.episodes.filter(validEpisode)}))
      .filter(road=>road.episodes.length);
    if (value?.chapters) value.chapters = value.chapters.filter(ch=>validEpisode(ch) &&
      new URL(ch.url).origin===new URL(source.baseURL).origin);
    return value;
  };
}

module.exports = {checkRequest,subscriptionTransport,allowedOrigins,publicLink,validEpisode,managedLoad};
