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
