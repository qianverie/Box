import {cleanTitle,normalizeTitle,searchText,knownEdition,editionKind,editionMarker,installmentKey} from './searchIdentity.mjs';
import {buildAnimeGroupInfo} from '../../electron/services/videoGrouping.mjs';

const namesOf=item=>Array.isArray(item.aliases)?item.aliases.filter(s=>typeof s==='string').slice(0,12):[];
const compareName=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'}).compare;
const roles=['original','adaptation','remake','sequel','extra'];
const rolePriority=kind=>kind==='original'?0:kind==='unknown'?1:roles.indexOf(kind)+1;
const orderSign=(a,b)=>a<b?-1:a>b?1:0;
const installmentTitle=title=>searchText(normalizeTitle(title).replace(
  /(?:第\s*[零〇一二两三四五六七八九十百\d]+\s*[季部期卷册]|(?<![a-z])(?:season|part|s)\s*\d+|[上中下]篇)$/iu,''));

// Score only to order weak suggestions. Two loose characters cannot promote
// a long unrelated title into the directly matched results.
function overlap(haystack,needle) {
  const chars=new Set(haystack);
  let hit=0,advance=0;
  for (const c of needle) if (chars.has(c)) hit++;
  for (const c of haystack) if (c===needle[advance]) advance+=c.length;
  return hit*40+advance*8-Math.min(30,haystack.length);
}

export function searchIntent(query,domain) {
  const raw=cleanTitle(query),marker=editionMarker(raw);
  const exact=searchText(raw),base=searchText(marker.base);
  const lookup=title=>knownEdition({title,mediaType:domain});
  const named=lookup(raw);
  const record=named||lookup(marker.base);
  const role=marker.kind!=='unknown'?marker.kind:
    named && ['extra','sequel','remake'].includes(named.kind)?named.kind:'unknown';
  const season=domain==='video'?buildAnimeGroupInfo(raw):null;
  return {raw,exact,base,role,record,domain,season,tokens:raw.split(/\s+/).map(searchText).filter(Boolean)};
}

export function assess(item,intent) {
  const kind=editionKind(item);
  const {exact:q,base,record,role,tokens}=intent;
  const title=searchText(cleanTitle(item.title||item.name));
  const core=searchText(editionMarker(item.title).base);
  const known=knownEdition(item);
  const sameFamily=!!record && record.family===known?.family;
  const alias=namesOf(item).map(searchText);
  const credits=[item.author,item.artist,item.originalAuthor,item.director].map(searchText).filter(Boolean);
  const sameBase=!!base && (core===base || title===base || alias.includes(base));
  const inFamily=sameBase||sameFamily;
  const literal=title===q||alias.includes(q);
  const video=intent.season?buildAnimeGroupInfo(cleanTitle(item.title)):null;
  const sameSeries=video?.base && searchText(video.base)===searchText(intent.season.base);
  const sameSeason=sameSeries && video.tags.join(',')===intent.season.tags.join(',');
  const part=installmentKey({title:intent.raw});
  const matchingPart=part && installmentKey(item)===part && (inFamily||
    (installmentTitle(intent.raw) && installmentTitle(item.title)===installmentTitle(intent.raw)));
  const requested=(part||intent.season?.tags.length)
    ? title===q || (video?sameSeason:matchingPart)
    : role!=='unknown' && (title===q || (kind===role && inFamily));
  let score=0;
  if (!q) score=1;
  else if (title===q) score=10000;
  else if (alias.includes(q)||known && record===known) score=9600;
  else if (requested) score=9300;
  else if (inFamily||sameSeries) score=8800;
  // A subtitle boundary must not invent a match, e.g. 车魂：环法 versus 魂环.
  else if (title.includes(q) && normalizeTitle(item.title).includes(normalizeTitle(intent.raw)))
    score=(title.startsWith(q)?8000:7400)-Math.min(200,title.length-q.length);
  else if (namesOf(item).some(a=>normalizeTitle(a).includes(normalizeTitle(intent.raw)))) score=7000;
  else if (credits.some(a=>a===q)) score=6700;
  else if (tokens.length>1 && tokens.every(t=>[title,...alias,...credits].some(v=>v.includes(t)))) score=6300;
  else if (q.length>=2 && credits.some(a=>a.includes(q))) score=5900;
  else score=Math.min(999,overlap(title,q));
  // Only a relevant original may outrank an exact title. Explicit sequels,
  // extras and remakes stay in front when the user asks for one by name.
  const primary=score>=5000 || !q;
  const priority=requested?(title===q?4:3):kind==='original' && (literal||inFamily)?2:0;
  return {kind,primary,score,priority};
}

export function compareMatch(a,b,mode='original') {
  return Number(b.primary)-Number(a.primary)
    || (mode==='original'?b.priority-a.priority:0)
    || b.score-a.score
    || rolePriority(a.kind)-rolePriority(b.kind);
}

export function orderWorks(rows,mode='original') {
  return [...rows].sort((a,b)=>
    (mode==='title'?compareName(normalizeTitle(a.title),normalizeTitle(b.title)):0)
    || compareMatch(a,b,mode)
    || (b.confidence||0)-(a.confidence||0)
    || (b.support||0)-(a.support||0)
    || (a.rank??99)-(b.rank??99)
    || compareName(a.title,b.title)
    || orderSign(a.key,b.key));
}

// Only collapse cards for display. A missing byline is never evidence for
// automatic source switching. Every uncertain variant stays accessible.
export function compactReadingRows(rows) {
  const buckets=new Map();
  for(const row of rows) {
    const item=row.item,record=knownEdition(item);
    const label=record?record.names[0]:item.title;
    const key=JSON.stringify([normalizeTitle(label),row.kind,installmentKey(item)]);
    const group=buckets.get(key)||[];
    group.push(row);
    buckets.set(key,group);
  }
  const out=[];
  for(const [id,group] of buckets) {
    const credited=group.filter(row=>row.item.author||row.item.originalAuthor||row.item.artist);
    // Don't hide a second author, an artist disagreement, or an explicit
    // conflicting identifier behind a better looking but unrelated cover.
    if(credited.length>1) {out.push(...group);continue;}
    const sorted=[...group].sort((a,b)=>Number(b.primary)-Number(a.primary)
      || Number(!!b.preferred)-Number(!!a.preferred)|| b.confidence-a.confidence
      || b.score-a.score || a.rank-b.rank || orderSign(a.key,b.key));
    const lead=sorted[0];
    const best=orderWorks(group)[0];
    out.push({...lead,key:'book:'+id,primary:best.primary,priority:best.priority,score:best.score,
      variants:sorted.length>1?sorted:undefined});
  }
  return out;
}
