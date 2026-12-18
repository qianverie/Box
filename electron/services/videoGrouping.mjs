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
  if (/^\d+$/.test(str)) return str.replace(/^0+(?=\d)/, '');
  if (CN_NUM_MAP[str]) return CN_NUM_MAP[str];
  const tens = str.match(/^([一二三四五六七八九]?)十([一二三四五六七八九]?)$/);
  if (tens) {
    return String(10 * Number(CN_NUM_MAP[tens[1]] || 1) + Number(CN_NUM_MAP[tens[2]] || 0));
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

  // Keep 第一季, Season 01 and S01 equivalent to the unnumbered first season.
  // A 部分 is a part of a season, not a new season.
  const season = (_, n) => {
    const d = cnToDigit(n);
    if (d && d !== '1') tags.add(`s${d}`);
    return ' ';
  };
  work = work.normalize('NFKC')
    .replace(/第\s*([一二三四五六七八九十\d]+)\s*(?:[季期]|部(?!\s*分))/g, season)
    .replace(/(?<![a-z\d])(?:season\s*|s)(\d{1,2})(?![a-z\d])/gi, season);

  // ASCII Roman numerals II / III / IV / V (not attached to ASCII letters)
  work = work.replace(/(?<![A-Za-z])(III|II|IV|VI|V)(?![A-Za-z])/g, (whole, rom, position) => {
    if (!position) return whole;
    const map = { II: '2', III: '3', IV: '4', V: '5', VI: '6' };
    if (map[rom]) tags.add(`s${map[rom]}`);
    return ' ';
  });

  // Part 2 / 第二部分 / 上下篇 / 前后篇
  work = work.replace(/(?<![a-z\d])part\s*(\d{1,2})(?![a-z\d])/gi, (_, n) => {
    tags.add(`part${Number(n)}`);
    return ' ';
  });
  work = work.replace(/第\s*([一二三四五六七八九十\d]+)\s*部\s*分/g, (_, n) => {
    tags.add(`part${cnToDigit(n)}`);
    return ' ';
  });
  work = work.replace(/([前后後上下])篇/g, (_, side) => {
    tags.add(side === '前' || side === '上' ? 'part1' : 'part2');
    return ' ';
  });

  // Special editions: OVA / OAD / 剧场版 / SP / 总集篇
  work = work.replace(/(?<![A-Za-z])(OVA|OAD|SP)(?![A-Za-z])(?:\s*(\d{1,2})(?![A-Za-z\d]))?/gi, (_, type, number) => {
    // "OVA 2" and "season 2 OVA" can be different videos.
    tags.add(type.toLowerCase() + (number ? Number(number) : ''));
    return ' ';
  });
  work = work.replace(/(剧场版|劇場版|电影版|電影版|特别篇|特別篇|总集篇|總集篇|総集編)/g, (m) => {
    if (m.endsWith('版')) tags.add('movie');
    else if (m.startsWith('特')) tags.add('sp');
    else tags.add('recap');
    return ' ';
  });

  // Trailing standalone season digit e.g. "葬送的芙莉莲 2"
  work = work.trim().replace(/\s+([2-9])$/, (_, n) => {
    tags.add(`s${n}`);
    return ' ';
  });

  // Strip decorative punctuation and spaces
  const base = work
    .toLowerCase()
    .replace(/[\s~～:：\-—·•「」『』【】()（）!！?？、，,。.・/\\'"\x60\[\]]+/g, '');

  const sortedTags = Array.from(tags).sort();
  const key = `${base}::${sortedTags.join(',')}`;
  return { key, base, tags: sortedTags };
}

function releaseYear(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const year = String(value).trim();
  return /^(?:18|19|20)\d{2}$/.test(year) ? year : '';
}

// Only explicit formats distinguish works. Genres, resolution and update
// status vary by provider and do not identify a release.
function videoFormat(type) {
  if (/^(?:OVA|OAD|SP|剧场版|电影版|特别篇|总集篇|真人版|预告片|电影解说|影视解说)$/i.test(type)) return type.toLowerCase();
  if (/^(?:动画电影|动漫电影|动画片|动画大电影)$/.test(type)) return 'animated-film';
  if (/^(?:国产|日本|日韩|欧美|海外|港台|其他)?(?:动漫|动画|番剧)$/.test(type)) return 'animation';
  if (/^(?:短剧|微短剧|短剧大全)$/.test(type)) return 'short';
  if (/^(?:电影|影片|动作片|爱情片|科幻片|剧情片|悬疑片|惊悚片|恐怖片|喜剧片|战争片|犯罪片|奇幻片|灾难片|冒险片|其他片)$/.test(type)) return 'film';
  if (/^(?:电视剧|连续剧|剧集|国产剧|大陆剧|内地剧|港台剧|台湾剧|香港剧|日剧|韩剧|泰剧|日本剧|韩国剧|欧美剧|海外剧|美剧|英剧)$/.test(type)) return 'series';
  if (/^(?:大陆|港台|日韩|欧美)?综艺$/.test(type)) return 'variety';
  if (/^(?:纪录片|记录片)$/.test(type)) return 'documentary';
  return '';
}

// Preserve the small subset of search metadata needed to check a later resume.
// A MacCMS index card can carry "year · format · status" in remarks. A bare
// count such as 2024, an update label or an arbitrary number is not a year.
export function videoWorkMetadata(item) {
  const [first, second] = String(item?.remarks || '').split('·', 2).map(part => part.trim());
  const indexYear = videoFormat(second) && releaseYear(first);
  const year = releaseYear(item?.year) || releaseYear(item?.releaseYear) || releaseYear(item?.vod_year) || indexYear;
  const typeName = String(item?.typeName || item?.type_name || (indexYear ? second : first) || '').trim();
  return {
    ...(year && { year }),
    ...(videoFormat(typeName) && { typeName }),
  };
}

// Exact playback identity shared by search, the player and main-process
// recovery. Missing release information cannot bridge two different remakes.
export function videoWorkKey(item) {
  const title = typeof item?.title === 'string' ? item.title.trim() : '';
  if (!title) return '';
  const category = item.category || 'anime';
  const { year, typeName } = videoWorkMetadata(item);
  const suffix = title.match(/(?:[（(【\[]\s*((?:18|19|20)\d{2})\s*[）)】\]]|\s+((?:18|19|20)\d{2}))$/);
  const suffixYear = suffix && suffix.index > 0 ? suffix[1] || suffix[2] : '';
  // Retain conflicting dates in the title instead of silently choosing one.
  const useSuffix = suffixYear && (!year || year === suffixYear);
  const { base, tags } = buildAnimeGroupInfo(useSuffix ? title.slice(0, suffix.index) : title);
  // A short title can consist entirely of what normally is an edition tag.
  // Retain it literally rather than dropping the card or guessing a family.
  if (!base && !/[\p{L}\p{N}]/u.test(title)) return '';
  const format = videoFormat(typeName);
  const kind = category === 'anime' && format === 'animation' ? '' : format;
  return JSON.stringify([category, kind, base || title, tags, year || suffixYear]);
}

// Do not silently choose the first same-name directory on a provider. Repeated
// rows with the very same detail URL are harmless.
export function uniqueVideoSources(items) {
  const byId = new Map();
  for (const item of items) {
    if (!item?.sourceId || !item.detailUrl) continue;
    if (!byId.has(item.sourceId)) byId.set(item.sourceId, item);
    else if (byId.get(item.sourceId)?.detailUrl !== item.detailUrl) byId.set(item.sourceId, null);
  }
  return [...byId.values()].filter(Boolean);
}
