import { buildAnimeGroupInfo,videoWorkKey } from '../../electron/services/videoGrouping.mjs';
import {cleanTitle,searchText} from '../core/searchIdentity.mjs';
import {assess,compareMatch,orderWorks,searchIntent} from '../core/workSearch.mjs';

export { buildAnimeGroupInfo,searchText as normalizeSearchText };

export function scoreSearchRelevance(title='',query='',extraText='') {
  if(!String(query).trim()) return 0;
  return assess({title,author:extraText},searchIntent(query)).score;
}

export function sortItemsByRelevance(items=[],query='',sourcePriorityMap=new Map()) {
  if (!Array.isArray(items)||items.length<2) return items||[];
  const intent=searchIntent(query);
  return items.map((item,index)=>({item,index,match:assess(item,intent)}))
    .sort((a,b)=>compareMatch(a.match,b.match)
      || (sourcePriorityMap?.get(a.item.sourceId)??99)-(sourcePriorityMap?.get(b.item.sourceId)??99)
      || a.index-b.index).map(row=>row.item);
}

// Rank groups by their strongest title, independently from playback order.
// Popularity is a tie breaker, never a bonus added to relevance.
export function groupSearchResults(results,sourcePriorityMap=new Map(),query='') {
  const intent=searchIntent(query,'video');
  const buckets=new Map();
  const entries=new Map();
  for(const group of results) {
    for(const row of group.items||[]) {
      const item={...row,sourceId:row.sourceId||group.sourceId};
      const id=JSON.stringify([item.sourceId,item.detailUrl]);
      if(!item.detailUrl||!item.sourceId) continue;
      const key=videoWorkKey(item);
      if(!key)continue;
      const previous=entries.get(id);
      if (!previous) entries.set(id,{key,item});
      else if(previous.key!==key) previous.conflict=true;
    }
  }
  for(const [id,entry] of entries) {
    const key=entry.conflict?'isolated:'+id:entry.key;
    if(!buckets.has(key)) buckets.set(key,[]);
    buckets.get(key).push(entry.item);
  }
  const works=[];
  for (const [key,candidates] of buckets) {
    const ids=new Set(candidates.map(item=>item.sourceId));
    const ambiguous=ids.size<candidates.length;
    const groups=ambiguous?candidates.map(item=>[item]):[candidates];
    for(const items of groups) {
      const rank=item=>sourcePriorityMap.get(item.sourceId)??99;
      const matchedSources=[...items].sort((a,b)=>rank(a)-rank(b)
        || String(a.sourceId).localeCompare(String(b.sourceId)));
      const primaryItem=matchedSources[0];
      const groupKey=ambiguous?JSON.stringify([key,primaryItem.sourceId,primaryItem.detailUrl]):key;
      const best=matchedSources.map(item=>assess(item,intent)).sort((a,b)=>compareMatch(a,b))[0];
      works.push({...best,key:groupKey,groupKey,title:cleanTitle(primaryItem.title),
        primaryItem,matchedSources,cover:matchedSources.find(row=>row.cover)?.cover||'',
        remarks:primaryItem.remarks||'',blurb:primaryItem.blurb||'',
        rank:rank(primaryItem),support:matchedSources.length,_relevanceScore:best.score});
    }
  }
  return orderWorks(works);
}
