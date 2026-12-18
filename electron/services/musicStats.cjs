const fs = require('node:fs');
const path = require('node:path');
const {writeAtomic} = require('./backups.cjs');
const {normalizeTrack} = require('./musicCatalog.cjs');
const {songId} = require('./neteaseMedia.cjs');
const {neteaseRequest,neteaseId,requireAccountOwner,verifyMusicAccount} = require('./musicNetease.cjs');

const pad = n => String(n).padStart(2,'0');
const dayKey = day => [day.getFullYear(),pad(day.getMonth()+1),pad(day.getDate())].join('-');
const count = n => Number.isSafeInteger(n) && n >= 0;
const emptyHours = () => Array(24).fill(0);
const filePattern = /^\d{4}-\d\d-\d\d\.jsonl$/;
const broken = () => Error('听歌统计文件异常，已保留原文件');
const sum = values => values.reduce((a,b) => a+b,0);

// Only public song identity and credits are retained. Local songs use their
// existing opaque ID, and never file paths, server handles or artwork URLs.
function label(value) {
  if (typeof value !== 'string' || /(?:\\|[a-z]:\/|^\s*\/|(?:file|https?):|(?:cookie|music_u|token|authorization)\s*[=:])/i.test(value)) return '';
  return value.replace(/[\x00-\x1f]/g,' ').trim().slice(0,180);
}
function safeTrack(raw) {
  const local = raw?.provider === 'local' && raw.sourceId === 'local';
  const id = local && typeof raw.id === 'string' && /^local-[a-f0-9]{64}$/.test(raw.id) ? raw.id : songId(raw);
  if (!id) return null;
  const artists = !local && Array.isArray(raw.artists) ? raw.artists.slice(0,64)
    .map(a => ({id:neteaseId(a?.id),name:label(a?.name)})).filter(a => a.name) : [];
  return {
    id,provider:local ? 'local' : 'netease',sourceId:local ? 'local' : 'netease-web',
    title:label(raw.title) || '未命名歌曲',artist:label(raw.artist) || artists.map(a => a.name).join(' / '),
    artists,album:label(raw.album),albumId:local ? '' : neteaseId(raw.albumId),
    durationSec:Number.isFinite(raw.durationSec) && raw.durationSec > 0 && raw.durationSec < 86400
      ? Math.round(raw.durationSec) : 0,
  };
}

function range(params,now) {
  const {period='day',date=dayKey(now),sort='plays'} = params || {};
  if (!['day','week','month','year'].includes(period) || !['plays','time'].includes(sort) ||
      typeof date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(date)) throw Error('统计周期无效');
  const start = new Date(date+'T00:00:00');
  if (dayKey(start) !== date || start.getFullYear() < 1970 || start.getFullYear() > 9998) throw Error('统计日期无效');
  if (period === 'week') start.setDate(start.getDate() - (start.getDay()+6)%7);
  if (period === 'month') start.setDate(1);
  if (period === 'year') start.setMonth(0,1);
  const end = new Date(start);
  if (period === 'week') end.setDate(end.getDate()+6);
  if (period === 'month') end.setMonth(end.getMonth()+1,0);
  if (period === 'year') end.setMonth(11,31);
  return {period,date,sort,start:dayKey(start),end:dayKey(end),today:dayKey(now)};
}

function fresh(day) {
  return {day,tracks:new Map(),hours:emptyHours(),changes:0};
}
function add(day,delta) {
  if (!Array.isArray(delta)) throw broken();
  const [hour,id,ms,starts,metadata] = delta;
  const row = day.tracks.get(id);
  const track = metadata ? safeTrack(metadata) : row?.track;
  if (!track || track.id !== id || !count(hour) || hour >= 24 || !count(ms) || !ms || ms > 60000 ||
      ![0,1].includes(starts)) throw broken();
  day.hours[hour] += ms;
  day.tracks.set(id,{track,ms:(row?.ms || 0)+ms,plays:(row?.plays || 0)+starts});
  day.changes++;
}

// Each daily file begins with one compact summary. Short deltas append to it
// between compactions. A heartbeat never rewrites months of listening history.
function decode(day,raw) {
  if (!raw.endsWith('\n')) throw broken();
  const [header,...changes] = raw.slice(0,-1).split('\n');
  const data = JSON.parse(header);
  if (data?.version !== 1 || data.day !== day || !Array.isArray(data.tracks) ||
      !Array.isArray(data.hours) || data.hours.length !== 24 || !data.hours.every(count)) throw broken();
  const state = fresh(day);
  state.hours = data.hours;
  for (const row of data.tracks) {
    const track = safeTrack(row?.track);
    if (!track || state.tracks.has(track.id) || !count(row.ms) || !count(row.plays)) throw broken();
    state.tracks.set(track.id,{track,ms:row.ms,plays:row.plays});
  }
  if (sum(data.hours) !== sum(data.tracks.map(row => row.ms))) throw broken();
  for (const line of changes) add(state,JSON.parse(line));
  return state;
}

function summarize(bounds,days,warning,oldest) {
  const songs = new Map(), artists = new Map(), albums = new Map(), repeats = [];
  const hours = emptyHours(), timeline = [];
  let plays = 0, repeatPlays = 0, activeDays = 0, streak = 0, longestStreak = 0, peakDay = null;
  // Use local calendar arithmetic, including short or long daylight-saving days.
  const cursor = new Date(bounds.start+'T00:00:00');
  while (dayKey(cursor) <= bounds.end) {
    const date = dayKey(cursor);
    const day = days.get(date);
    const ms = day ? sum(day.hours) : 0;
    if (ms) {
      activeDays++;
      longestStreak = Math.max(longestStreak,++streak);
      if (!peakDay || peakDay.ms < ms) peakDay = {date,ms};
      day.hours.forEach((amount,i) => {hours[i] += amount;});
      for (const row of day.tracks.values()) {
        const previous = songs.get(row.track.id);
        songs.set(row.track.id,{track:row.track,ms:row.ms+(previous?.ms||0),plays:row.plays+(previous?.plays||0)});
        plays += row.plays;
      }
    } else streak = 0;
    if (bounds.period === 'year') {
      if (cursor.getDate() === 1) timeline.push({date,ms:0});
      timeline.at(-1).ms += ms;
    } else if (bounds.period !== 'day') timeline.push({date,ms});
    cursor.setDate(cursor.getDate()+1);
  }
  if (bounds.period === 'day') hours.forEach((ms,hour) => timeline.push({hour,ms}));
  function credit(map,key,info,row) {
    const group = map.get(key) || {...info,plays:0,ms:0,songCount:0};
    group.plays += row.plays;
    group.ms += row.ms;
    group.songCount++;
    map.set(key,group);
  }
  for (const row of songs.values()) {
    const {track} = row;
    if (row.plays > 1) {
      repeats.push(row);
      repeatPlays += row.plays - 1;
    }
    const people = track.artists.length ? track.artists : track.artist.split(' / ').map(name => ({id:'',name}));
    const credited = new Set();
    for (const artist of people) {
      const key = artist.id || 'name:'+artist.name.toLowerCase();
      if (!artist.name || credited.has(key)) continue;
      credited.add(key);
      credit(artists,key,artist,row);
    }
    if (track.album) {
      const key = track.albumId || JSON.stringify([track.provider,track.album,track.artist]);
      credit(albums,key,{id:track.albumId,name:track.album,artist:track.artist},row);
    }
  }
  const byPlays = (a,b) => b.plays-a.plays || b.ms-a.ms;
  const compare = bounds.sort === 'time' ? (a,b) => b.ms-a.ms || byPlays(a,b) : byPlays;
  const ranked = map => [...map.values()].sort(compare).slice(0,100);
  return {
    ...bounds,warning,oldest,totalMs:sum(hours),plays,activeDays,longestStreak,repeatPlays,
    songCount:songs.size,artistCount:artists.size,albumCount:albums.size,peakDay,
    hours,peakHour:activeDays ? hours.indexOf(Math.max(...hours)) : null,timeline,
    songs:ranked(songs),artists:ranked(artists),albums:ranked(albums),repeats:repeats.sort(byPlays).slice(0,100),
  };
}

async function rank(params,auth,checkCurrent,proxy) {
  const {userId,period} = params || {};
  const uid = requireAccountOwner(auth,userId);
  if (!['week','all'].includes(period)) throw Error('请选择最近一周或全部时间');
  await verifyMusicAccount(auth,checkCurrent);
  let data;
  try {
    data = await neteaseRequest('/weapi/v1/play/record',{uid:Number(uid),type:period === 'week' ? 1 : 0},auth.cookie);
  } catch (error) {
    checkCurrent?.();
    if ([-2,403].includes(error.status)) throw Error('网易云未开放此账号的听歌排行，请检查登录状态和隐私设置');
    throw error;
  }
  checkCurrent?.();
  const rows = period === 'week' ? data.weekData : data.allData;
  if (!Array.isArray(rows) || data.demote || data.algReturnDemote) throw Error('网易云暂未提供此时段的听歌排行');
  const items = [];
  for (const item of rows.slice(0,100)) {
    if (!songId(item?.song) || !label(item.song.name)) continue;
    const track = normalizeTrack(item.song,'netease-web','网易云听歌排行','netease',proxy);
    items.push({track,playCount:count(item.playCount) ? item.playCount : null,
      score:count(item.score) ? item.score : null});
  }
  if (rows.length && !items.length) throw Error('无法识别网易云返回的排行内容，请稍后重试');
  return {period,items};
}

function createMusicStats(store,proxy,now = Date.now) {
  const cached = new Map(), sessions = new Map();
  let warning = '', cleared;
  function directory() {
    const root = path.join(store.dataDir,'music-stats-v1');
    const info = fs.lstatSync(root,{throwIfNoEntry:false});
    if (!info) fs.mkdirSync(root,{mode:0o700});
    else if (!info.isDirectory() || info.isSymbolicLink()) throw broken();
    return root;
  }
  function stat(file) {
    const info = fs.lstatSync(file,{throwIfNoEntry:false});
    if (info && (!info.isFile() || info.isSymbolicLink() || info.size > 16*1024*1024)) throw broken();
    return info;
  }
  function since(root) {
    if (cleared === undefined) {
      const file = path.join(root,'cleared.json');
      const value = stat(file) ? JSON.parse(fs.readFileSync(file,'utf8')).since : 0;
      if (!count(value)) throw broken();
      cleared = value;
    }
    return cleared;
  }
  function remember(file,state,info) {
    cached.delete(file);
    cached.set(file,{state,modified:info.mtimeMs,size:info.size});
    if (cached.size > 64) cached.delete(cached.keys().next().value);
  }
  function load(file,day) {
    const info = stat(file);
    if (!info) return fresh(day);
    const cache = cached.get(file);
    if (cache && cache.modified === info.mtimeMs && cache.size === info.size) return cache.state;
    const state = decode(day,fs.readFileSync(file,'utf8'));
    remember(file,state,info);
    return state;
  }
  function append(file,state,delta) {
    try {
      add(state,delta);
      if (!stat(file) || state.changes >= 128) {
        const {day,hours,tracks} = state;
        writeAtomic(file,JSON.stringify({version:1,day,hours,tracks:[...tracks.values()]})+'\n');
        state.changes = 0;
      } else fs.appendFileSync(file,JSON.stringify(delta)+'\n');
      remember(file,state,stat(file));
    } catch (error) {
      cached.delete(file);
      throw error;
    }
  }
  function record(payload) {
    const {sessionId,sequence,startMs,endMs} = payload || {};
    const track = safeTrack(payload?.track);
    if (!track || typeof sessionId !== 'string' || !/^[a-zA-Z0-9_-]{1,96}$/.test(sessionId) ||
        !count(sequence) || !sequence || !count(startMs) || !count(endMs) ||
        endMs <= startMs || endMs-startMs > 60000 || endMs > now()+2000) throw Error('听歌统计片段无效');
    const prior = sessions.get(sessionId);
    if (prior && (prior.id !== track.id || sequence <= prior.sequence)) return {ok:true,addedMs:0};
    try {
      const root = directory();
      const begin = Math.max(startMs,since(root),prior?.endMs || 0);
      if (endMs <= begin) return {ok:true,addedMs:0};
      let cursor = begin;
      let first = !prior;
      while (cursor < endMs) {
        const local = new Date(cursor);
        const day = dayKey(local), hour = local.getHours();
        const end = Math.min(endMs,local.setHours(hour+1,0,0,0));
        if (end <= cursor) throw broken();
        const file = path.join(root,day+'.jsonl');
        const state = load(file,day);
        const delta = [hour,track.id,end-cursor,Number(first)];
        if (first || !state.tracks.has(track.id)) delta.push(track);
        append(file,state,delta);
        sessions.set(sessionId,{id:track.id,sequence,endMs:end});
        first = false;
        cursor = end;
      }
      if (sessions.size > 256) sessions.delete(sessions.keys().next().value);
      warning = '';
      return {ok:true,addedMs:endMs-begin};
    } catch {
      warning = '听歌统计未能保存，请检查本机数据目录和磁盘空间。已有文件已保留。';
      throw Error(warning);
    }
  }
  function summary(params) {
    const bounds = range(params,new Date(now()));
    const days = new Map();
    try {
      const root = directory();
      since(root);
      const files = fs.readdirSync(root).filter(name => filePattern.test(name)).sort();
      let skipped = 0;
      for (const name of files) {
        const day = name.slice(0,10);
        if (day < bounds.start || day > bounds.end) continue;
        try { days.set(day,load(path.join(root,name),day)); }
        catch { skipped++; }
      }
      return summarize(bounds,days,skipped ? skipped+' 天的统计文件无法读取，已保留原文件。' : warning,
        files[0]?.slice(0,10) || bounds.today);
    } catch { throw broken(); }
  }
  function clear() {
    try {
      const root = directory();
      const files = fs.readdirSync(root).filter(name => filePattern.test(name)).map(name => path.join(root,name));
      for (const file of files) stat(file);
      const marker = path.join(root,'cleared.json');
      stat(marker);
      const stamp = now();
      writeAtomic(marker,JSON.stringify({since:stamp}));
      cleared = stamp;
      cached.clear();
      sessions.clear();
      for (const file of files) fs.unlinkSync(file);
      warning = '';
      return {ok:true};
    } catch { throw Error('未能清空全部听歌统计，请检查本机数据目录后重试'); }
  }
  return {record,summary,clear,rank:(params,auth,checkCurrent) => rank(params,auth,checkCurrent,proxy)};
}

module.exports = {createMusicStats};
