const CN_NUM_MAP = {
  一: '1',
  二: '2',
  三: '3',
  四: '4',
  五: '5',
  六: '6',
  七: '7',
  八: '8',
  九: '9',
  十: '10',
};

const ROMAN_UNICODE_MAP = {
  Ⅰ: '1',
  Ⅱ: '2',
  Ⅲ: '3',
  Ⅳ: '4',
  Ⅴ: '5',
  Ⅵ: '6',
  Ⅶ: '7',
  Ⅷ: '8',
};

function cnToDigit(str) {
  if (/^\d+$/.test(str)) return str;
  if (CN_NUM_MAP[str]) return CN_NUM_MAP[str];
  if (str.length === 2 && str[0] === '十' && CN_NUM_MAP[str[1]]) {
    return String(10 + Number(CN_NUM_MAP[str[1]]));
  }
  return str;
}

/**
 * Extract canonical base title + season/type tags so identical seasons across
 * different sites merge into one card while Season 1 / 2 / 3 / Part 2 / OVA stay separate.
 */
export function buildAnimeGroupInfo(rawTitle) {
  let work = String(rawTitle || '').trim();
  const tags = new Set();

  // Replace unicode roman numerals anywhere (e.g. 无职转生Ⅱ)
  work = work.replace(/[ⅠⅡⅢⅣⅤⅥⅦⅧ]/g, (ch) => {
    const num = ROMAN_UNICODE_MAP[ch];
    if (num && num !== '1') tags.add(`s${num}`);
    return ' ';
  });

  // Extract explicit Season / 第X季 / 第X部 / 第X期
  work = work.replace(/第\s*([一二三四五六七八九十\d]+)\s*[季部期]/g, (_, n) => {
    const d = cnToDigit(n);
    if (d && d !== '1') tags.add(`s${d}`);
    return ' ';
  });

  work = work.replace(/(?:Season|SEASON|season)\s*(\d{1,2})/g, (_, n) => {
    if (n !== '1') tags.add(`s${Number(n)}`);
    return ' ';
  });

  work = work.replace(/(?:^|[\s~～:：\-])S(\d{1,2})(?=$|[\s~～:：\-])/g, (_, n) => {
    if (n !== '1') tags.add(`s${Number(n)}`);
    return ' ';
  });

  // ASCII Roman numerals II / III / IV / V (not attached to ASCII letters)
  work = work.replace(/(?<![A-Za-z])(III|II|IV|VI|V)(?![A-Za-z])/g, (_, rom) => {
    const map = { II: '2', III: '3', IV: '4', V: '5', VI: '6' };
    if (map[rom]) tags.add(`s${map[rom]}`);
    return ' ';
  });

  // Part 2 / 第二部分 / 上下篇 / 前后篇
  work = work.replace(/(?:Part|PART|part)\s*(\d{1,2})/g, (_, n) => {
    tags.add(`part${Number(n)}`);
    return ' ';
  });
  work = work.replace(/第\s*([一二三四\d]+)\s*部分/g, (_, n) => {
    tags.add(`part${cnToDigit(n)}`);
    return ' ';
  });
  work = work.replace(/([前后])篇/g, (_, side) => {
    tags.add(side === '前' ? 'part1' : 'part2');
    return ' ';
  });

  // Special editions: OVA / OAD / 剧场版 / SP / 总集篇
  work = work.replace(/(?<![A-Za-z])(OVA|OAD|SP)(?![A-Za-z])/gi, (m) => {
    tags.add(m.toLowerCase());
    return ' ';
  });
  work = work.replace(/(剧场版|电影版|特别篇|总集篇|総集編)/g, (m) => {
    if (m === '剧场版' || m === '电影版') tags.add('movie');
    else if (m === '特别篇') tags.add('sp');
    else tags.add('recap');
    return ' ';
  });

  // Trailing standalone season digit e.g. "葬送的芙莉莲 2"
  work = work.replace(/\s+([2-9])$/, (_, n) => {
    tags.add(`s${n}`);
    return ' ';
  });

  // Strip decorative punctuation and spaces
  const base = work
    .toLowerCase()
    .replace(/[\s~～:：\-—·•「」『』【】()（）!！?？、，,。.・/\\'"`]+/g, '');

  const sortedTags = Array.from(tags).sort();
  const key = `${base}::${sortedTags.join(',')}`;
  return { key, base, tags: sortedTags };
}

const TRAD_CHARS =
  '蓮國龍劍滅宮飯進級獨電鋸隸與樂隊記時畫話傳邊萬門風雲戀愛學園書聖將開關無為個們來裡說見動實體戰術師義頭顏氣長飛機車點變雙發過這還對題錯總結線網紅藍綠黃歲終夢後裏轉生異界終焉';
const SIMP_CHARS =
  '莲国龙剑灭宫饭进级独电锯隶与乐队记时画话传边万门风云恋爱学园书圣将开关无为个们来里说见动实体战术师义头颜气长飞机车点变双发过这还对题错总结线网红蓝绿黄岁终梦后里转生异界终焉';

export function normalizeSearchText(raw = '') {
  const s = String(raw || '')
    .toLowerCase()
    .replace(/[\s~～:：\-—·•「」『』【】()（）!！?？、，,。.・/\\'"`]+/g, '');
  let out = '';
  for (const ch of s) {
    const idx = TRAD_CHARS.indexOf(ch);
    out += idx >= 0 ? SIMP_CHARS[idx] : ch;
  }
  return out;
}

/**
 * Score how closely a title (+ optional author/artist/album) matches the user query.
 * Higher score = stronger match. Exact matches > prefix > substring > partial token/char overlap.
 */
export function scoreSearchRelevance(title = '', query = '', extraText = '') {
  const qNorm = normalizeSearchText(query);
  if (!qNorm) return 0;

  const tNorm = normalizeSearchText(title);
  if (tNorm) {
    if (tNorm === qNorm) return 10000;
    if (tNorm.startsWith(qNorm)) {
      return 8500 - Math.min(400, tNorm.length - qNorm.length);
    }
    const subIdx = tNorm.indexOf(qNorm);
    if (subIdx >= 0) {
      return 7000 - Math.min(300, subIdx * 20) - Math.min(400, tNorm.length - qNorm.length);
    }
  }

  // Multi-word tokens (e.g. space-separated query terms)
  const rawTokens = String(query || '')
    .trim()
    .split(/\s+/)
    .map((tok) => normalizeSearchText(tok))
    .filter(Boolean);
  if (rawTokens.length > 1 && tNorm) {
    const matchedTok = rawTokens.filter((tok) => tNorm.includes(tok)).length;
    if (matchedTok === rawTokens.length) {
      return 5500 - Math.min(400, tNorm.length);
    }
    if (matchedTok > 0) {
      return 2500 + matchedTok * 500 - Math.min(200, tNorm.length);
    }
  }

  // Character-level overlap & in-order subsequence
  let bestPartial = 0;
  if (tNorm) {
    const tChars = new Set(tNorm);
    const qChars = [...qNorm];
    let hitCount = 0;
    for (const ch of qChars) {
      if (tChars.has(ch)) hitCount += 1;
    }
    if (hitCount > 0) {
      let seqIdx = 0;
      for (const ch of tNorm) {
        if (ch === qNorm[seqIdx]) seqIdx += 1;
        if (seqIdx >= qNorm.length) break;
      }
      const coverage = hitCount / qNorm.length;
      const seqBonus = seqIdx === qNorm.length ? 2200 : (seqIdx / qNorm.length) * 600;
      bestPartial = Math.round(coverage * 1800 + seqBonus - Math.min(300, tNorm.length * 4));
    }
  }

  // Secondary match on author / artist / album
  const eNorm = normalizeSearchText(extraText);
  if (eNorm) {
    if (eNorm === qNorm) bestPartial = Math.max(bestPartial, 4200);
    else if (eNorm.includes(qNorm)) bestPartial = Math.max(bestPartial, 3400);
  }

  return bestPartial;
}

export function sortItemsByRelevance(items = [], query = '', sourcePriorityMap = null) {
  if (!Array.isArray(items) || items.length <= 1 || !String(query || '').trim()) {
    return items || [];
  }
  return items
    .map((item, idx) => {
      const title = item.title || item.name || '';
      const extra = [item.author, item.artist, item.album, item.remarks].filter(Boolean).join(' ');
      const rel = scoreSearchRelevance(title, query, extra);
      const prio = sourcePriorityMap ? sourcePriorityMap.get(item.sourceId) ?? 50 : 50;
      return { item, idx, rel, prio };
    })
    .sort((a, b) => {
      if (b.rel !== a.rel) return b.rel - a.rel;
      if (a.prio !== b.prio) return a.prio - b.prio;
      return a.idx - b.idx;
    })
    .map((x) => x.item);
}

/**
 * Group search results across sources by normalized season key.
 * Preserves source priority order for the merged source list, and ranks groups by query relevance.
 */
export function groupSearchResults(results, sourcePriorityMap = new Map(), query = '') {
  const groupsMap = new Map();

  for (const srcGroup of results) {
    for (const item of srcGroup.items || []) {
      const { key } = buildAnimeGroupInfo(item.title);
      if (!key || key === '::') continue;

      let existing = groupsMap.get(key);
      if (!existing) {
        existing = {
          groupKey: key,
          title: item.title,
          cover: item.cover || '',
          remarks: item.remarks || '',
          blurb: item.blurb || '',
          matchedSources: [],
          _seenKeys: new Set(),
        };
        groupsMap.set(key, existing);
      }

      const itemUid = `${item.sourceId}::${item.detailUrl}`;
      if (!existing._seenKeys.has(itemUid)) {
        existing._seenKeys.add(itemUid);
        existing.matchedSources.push(item);
      }

      if (!existing.cover && item.cover) existing.cover = item.cover;
      if (!existing.blurb && item.blurb) existing.blurb = item.blurb;
      if (!existing.remarks && item.remarks) existing.remarks = item.remarks;
    }
  }

  return Array.from(groupsMap.values())
    .map((g) => {
      const sortedSources = [...g.matchedSources].sort(
        (a, b) =>
          (sourcePriorityMap.get(a.sourceId) ?? 99) -
          (sourcePriorityMap.get(b.sourceId) ?? 99)
      );
      const bestTitle = sortedSources[0]?.title || g.title;
      const relevanceScore = query ? scoreSearchRelevance(bestTitle, query, g.remarks) : 0;
      return {
        groupKey: g.groupKey,
        title: bestTitle,
        cover: g.cover,
        remarks: g.remarks,
        blurb: g.blurb,
        primaryItem: sortedSources[0],
        matchedSources: sortedSources,
        _relevanceScore: relevanceScore,
      };
    })
    .sort((a, b) => {
      if (query) {
        // Put high relevance tiers cleanly ahead, using source count as tie-breaker
        const aComposite = a._relevanceScore + a.matchedSources.length * 140;
        const bComposite = b._relevanceScore + b.matchedSources.length * 140;
        if (bComposite !== aComposite) return bComposite - aComposite;
      }
      return b.matchedSources.length - a.matchedSources.length;
    });
}
