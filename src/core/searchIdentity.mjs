import traditional from 'opencc-js/dict/TSCharacters';

// Use the character dictionary only. Never rewrite the spelling shown to a
// reader, nor use a fuzzy search token as a key for resuming a book.
const simplified = new Map(traditional.split('|').map(pair=>pair.split(' ')));
const asText = value => typeof value==='string' ? value.trim() : '';
function fold(value) {
  const text=asText(value).normalize('NFKC').toLowerCase();
  return Array.from(text,c=>simplified.get(c)??c).join('').replace(/\s+/gu,' ');
}

export const normalizeCredit=fold;

export function cleanTitle(raw) {
  const title=asText(raw);
  // An isolated rating at the very end is a common part of a card container.
  // Keep bare numbers, episode counts, decimals in titles and short titles.
  const cleaned=title.replace(/(?:\s+(?:[0-9](?:[.．]\d{1,2})?|10(?:[.．]0+)?)\s*分|(?<!\d)[0-9][.．]\d{1,2}\s*分|\s*(?:[[(（【]\s*)?(?:评[分價价]|評[分價价]|豆瓣(?:评分|評分)?)\s*[:：]?\s*(?:[0-9](?:[.．]\d{1,2})?|10(?:[.．]0+)?)\s*分?\s*[\])）】]?|\s*[[(（【]\s*(?:[0-9](?:[.．]\d{1,2})?|10(?:[.．]0+)?)\s*分\s*[\])）】])$/u,'').trim();
  return cleaned || title;
}

export function normalizeTitle(title) {
  return fold(cleanTitle(title)).replace(/^《(.+)》$/u,'$1')
    .replace(/(?<=\p{Script=Han}) (?=\p{Script=Han})/gu,'');
}

export function searchText(value) {
  return fold(value).replace(/[\s~～:：\-—·•「」『』【】()（）!！?？、，,。.・/\\'"\x60《》\[\]]+/gu,'');
}

// Relationships carry no provider IDs. They can rank another edition, but
// never turn it into an interchangeable reading/playback source.
const catalogue=[
  // https://magazine.jp.square-enix.com/gfantasy/story/horimiya/
  ['hori','original',['堀桑与宫村君','堀さんと宮村くん'],['HERO']],
  ['hori','adaptation',['堀与宫村','ホリミヤ','Horimiya'],['HERO','萩原ダイスケ','萩原大辅','Daisuke Hagiwara']],
  // https://e-comi.shogakukan.co.jp/books/091270970000d0000000
  ['alice','original',['弥留之国的爱丽丝','今际之国的爱丽丝','今際の国のアリス','Alice in Borderland'],['麻生羽吕','Haro Aso']],
  // https://e-comi.shogakukan.co.jp/books/098503650000d0000000
  ['alice','sequel',['弥留之国的爱丽丝 RETRY','今际之国的爱丽丝 RETRY','今際の国のアリス RETRY','Alice in Borderland Retry'],['麻生羽吕','Haro Aso']],
  // https://e-comi.shogakukan.co.jp/books/091574310000d0000000
  ['alice','extra',['弥留之路的爱丽丝','今際の路のアリス','Alice on Border Road'],['麻生羽吕','黑田高祥','Haro Aso']],
  // https://www.shonengahosha.co.jp/book_Info.php?id=11575
  ['spirit','original',['魂环','Spirit Circle','Spirit Circle-魂環','スピリットサークル'],['水上悟志','Satoshi Mizukami']],
].map(([family,kind,names,authors])=>({family,kind,names,authors:authors.map(searchText)}));
const indexed=new Map(catalogue.flatMap(entry=>entry.names.map(title=>[searchText(title),entry])));

export function knownEdition(item) {
  if ((item.mediaType||item.category)!=='comic') return;
  const record=indexed.get(searchText(cleanTitle(item.title)));
  if (!record) return;
  const byline=fold(item.originalAuthor||item.author||item.artist);
  const names=byline.split(/[,，、;；|/·&]+/u)
    .map(name=>searchText(name.trim().replace(/^(?:原作|原著|作者|作画|绘者)\s*:\s*/u,'')))
    .filter(name=>name&&!/^(?:未知|佚名|不详|暂无|匿名|unknown)(?:作者)?$/.test(name));
  if(names.length && !record.authors.some(a=>names.includes(a))) return;
  return record;
}

const markers = [
  ['extra',/(?:外传|番外(?:篇)?|特别篇|特别编|短篇集|衍生篇|spin[- ]?off|(?<![a-z])(?:ova|oad|sp))$/iu],
  ['remake',/(?:重制(?:版)?|重绘(?:版)?|重画版|重拍版|重置版|新版|新装版|完全版|重编版|remake)$/iu],
  ['adaptation',/(?:改编(?:版)?|漫画版|动画版|漫画改编|小说版|电影版|剧场版|真人版|电视剧版)$/u],
  ['sequel',/(?:续(?:篇|作|集|传)|第\s*(?:[2-9]|[1-9]\d+|[一二三四五六七八九十两]{2,}|[二三四五六七八九十两])\s*[季部期]|(?<![a-z])(?:retry|(?:season\s*|s)0*(?:[2-9]|[1-9]\d+)))$/iu],
  ['original',/(?:原作版|原著版|原典版|原作|原著)$/u],
];
const explicitKinds=new Set(markers.map(([kind])=>kind));

export function editionMarker(value) {
  const name=fold(cleanTitle(value)).replace(/[\s)】\]》]+$/u,'');
  for(const [kind,pattern] of markers) {
    const m=name.match(pattern);
    if(!m) continue;
    const base=name.slice(0,m.index).replace(/[\s(【\[《:·-]+$/u,'');
    if (!base || /^(?:原作|原著)$/u.test(m[0]) && /(?:根据|来自|改编自)$/u.test(base)) continue;
    return {kind,base};
  }
  return {kind:'unknown',base:name};
}

function labelKind(label) {
  const tag=fold(label);
  if (!tag || tag.length>12) return;
  return markers.find(([,pattern])=>tag.match(pattern)?.index===0)?.[0];
}

export function editionKind(item) {
  const titleKind=editionMarker(item?.title).kind;
  // A sequel or adaptation can also credit an original author.
  if (titleKind!=='unknown' && titleKind!=='original') return titleKind;
  if (explicitKinds.has(item?.editionKind) && item.editionKind!=='original') return item.editionKind;
  const explicit=labelKind(item?.editionLabel)||labelKind(item?.edition);
  const note=labelKind(item?.remarks);
  if (explicit && explicit!=='original') return explicit;
  if (note && note!=='original') return note;
  const record=item&&knownEdition(item);
  if (record) return record.kind;
  if (item?.isOriginal===true||item?.editionKind==='original') return 'original';
  return explicit||note||titleKind;
}

export const editionLabels={original:'原作',adaptation:'改编',remake:'重制版',extra:'外传',sequel:'续作'};

export function installmentKey(item) {
  const name=normalizeTitle(item?.title);
  const match=name.match(/第\s*([零〇一二两三四五六七八九十百\d]+)\s*([季部期卷册])$/u);
  if (!match) {
    const latin=name.match(/(?<![a-z])(?:season|s)\s*(\d{1,3})$/i);
    if (latin) return Number(latin[1])+'季';
    return name.match(/(?:part\s*\d+|(?:上|中|下)篇)$/iu)?.[0]||'';
  }
  const num=match[1].replaceAll('两','二').replaceAll('〇','零');
  const digit=c=>'零一二三四五六七八九'.indexOf(c);
  const tens=num.match(/^([一二三四五六七八九]?)十([一二三四五六七八九]?)$/);
  const value=tens?10*(tens[1]?digit(tens[1]):1)+(tens[2]?digit(tens[2]):0):
    /^\d+$/.test(num)?Number(num):num.length===1&&digit(num)>=0?digit(num):num;
  return value+match[2];
}
