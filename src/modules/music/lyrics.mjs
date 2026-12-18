// Nemu Music's multi-stamp LRC and centisecond translation matching, shared by
// the full player and detached controls. No invented timing for untimed text.
function timedLines(raw) {
  const lines = [];
  for (const line of String(raw || '').split(/\r?\n/)) {
    const row = line.trim().match(/^((?:\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\])+)(.*)$/);
    if (!row) continue;
    const text = row[2].replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g,'').trim();
    if (!text || /^\[(?:ar|ti|al|by|offset|length):.*\]$/i.test(text)) continue;
    for (const [,min,sec,frac] of row[1].matchAll(/\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g)) {
      if (Number(sec) >= 60) continue;
      const millis = (Number(min)*60 + Number(sec))*1000 + Number((frac || '').padEnd(3,'0'));
      lines.push({time:millis/1000,text});
    }
  }
  return lines.sort((a,b) => a.time-b.time);
}

export function parseLrc(raw, translated) {
  const lines = timedLines(raw);
  if (!translated) return lines;
  const translations = new Map(timedLines(translated).map(l => [Math.round(l.time * 100), l.text]));
  for (const line of lines) {
    const hit = translations.get(Math.round(line.time * 100));
    if (hit && hit !== line.text) line.translation = hit;
  }
  return lines;
}

// Seek and playback must select the same line in every window.
// Positive offsets bring lyrics forward. The media clock itself is never adjusted.
export function lyricIndex(lines, time, offsetMs = 0) {
  const at = time + (Number.isFinite(offsetMs) ? offsetMs / 1000 : 0) + 0.15;
  let lo = 0, hi = lines.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (lines[mid].time <= at) lo = mid+1;
    else hi = mid;
  }
  return lo-1;
}
