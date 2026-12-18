const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { writeAtomic } = require('./backups.cjs');
const { sniffImageMime } = require('./streamProxy.cjs');

const types = new Map(Object.entries({
  mp3:'audio/mpeg', flac:'audio/flac', wav:'audio/wav', ogg:'audio/ogg', opus:'audio/ogg', m4a:'audio/mp4', aac:'audio/aac',
}));
const extension = file => path.extname(file).slice(1).toLowerCase();
const canonical = file => process.platform==='win32' ? file.toLowerCase() : file;
const idOf = file => 'local-'+createHash('sha256').update(canonical(file)).digest('hex');
function clean(value) {
  const label=typeof value==='string'?value.replace(/[\x00-\x1f]/g,' ').trim().slice(0,320):'';
  return /(?:\\|[a-z]:\/|^(?:\/|~\/)|(?:https?|file):\/\/|(?:^|\/)\.\.\/)/i.test(label)?'':label;
}

function decodeLyrics(bytes) {
  const encoding=bytes.readUInt16LE(0);
  if (encoding===0xfeff || encoding===0xfffe)
    return new TextDecoder(encoding===0xfeff?'utf-16le':'utf-16be').decode(bytes);
  try {return new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
  catch {return new TextDecoder('gb18030').decode(bytes);}
}
const pickCover = data => {
  const picture=data.common.picture?.find(pic=>pic.data?.length && pic.data.length<=6*1024*1024);
  if(!picture) return null;
  const bytes=Buffer.from(picture.data);
  const mime=sniffImageMime(bytes,'',true);
  return /^image\/(jpeg|png|webp|gif|avif)$/.test(mime) ? {bytes,mime} : null;
};
async function checked(file, directory=false) {
  const info=await fsp.lstat(file);
  if (info.isSymbolicLink() || !(directory ? info.isDirectory() : info.isFile()) ||
      canonical(await fsp.realpath(file))!==canonical(file)) throw Error('文件位置已变更');
  return info;
}

async function inspect(file, old) {
  const stat=await checked(file);
  if (old && !old.unavailable && old.bytes===stat.size && old.mtime===stat.mtimeMs) return old;
  const {parseFile}=await import('music-metadata');
  const data=await parseFile(file,{duration:false});
  const {format,common}=data;
  if(!format.codec || format.hasVideo || !(format.sampleRate>0 || format.duration>0)) throw Error('无有效音频');
  const name=path.basename(file,path.extname(file));
  const split=name.indexOf(' - ');
  const title=clean(common.title)||clean(split>0 ? name.slice(split+3) : name)||'未命名歌曲';
  const artist=clean(common.artist)||clean(common.albumartist)||clean(split>0 ? name.slice(0,split):'')||'未知歌手';
  return {
    id:idOf(file),file,mtime:stat.mtimeMs,bytes:stat.size,title,artist,album:clean(common.album),
    hasCover:!!pickCover(data),durationSec:Math.max(0,Math.round(format.duration||0)),
    br:Math.round((format.bitrate||0)/1000),format:extension(file).toUpperCase(),
  };
}

// Local paths never cross IPC. Persist only the user's explicit selections
// and the index on this PC. No music files are copied, edited or deleted.
class LocalMusic {
  constructor(dataDir, port, enabled=()=>true) {
    this.file=path.join(dataDir,'local-music-v1.json');
    this.port=port;
    this.enabled=enabled;
    this.extensions=[...types.keys()];
    this.tokens=new Map();
    this.handles=new Map();
    this.rows=new Map();
    this.folders=[];
    this.ignored=new Set();
    this.loaded=false;
    this.busy=false;
  }
  load() {
    if (this.loaded) return;
    if (fs.existsSync(this.file)) {
      try {
        const info=fs.lstatSync(this.file);
        if (!info.isFile() || info.isSymbolicLink()) throw Error();
        const saved=JSON.parse(fs.readFileSync(this.file,'utf8'));
        const valid=file=>typeof file==='string' && path.isAbsolute(file) && path.resolve(file)===file;
        if(saved.version!==1 || !Array.isArray(saved.folders)||!saved.folders.every(valid)||
            !Array.isArray(saved.tracks)||!saved.tracks.every(t=>valid(t.file)&&
              types.has(extension(t.file)) && idOf(t.file)===t.id)) throw Error();
        this.folders=saved.folders;
        this.ignored=new Set(saved.ignored);
        this.rows=new Map(saved.tracks.map(t=>[t.id,t]));
      } catch { throw Error('本地音乐索引无法读取，已保留原文件'); }
    }
    this.loaded=true;
  }
  commit(rows, folders, ignored) {
    if(!this.enabled()) throw Error('音乐模块已停用');
    try {
      writeAtomic(this.file,JSON.stringify({version:1,folders,ignored:[...ignored],tracks:[...rows.values()]}));
    } catch { throw Error('本地音乐索引未保存，请检查磁盘空间'); }
    for (const [id,handles] of this.handles) {
      if(!rows.has(id) || rows.get(id)!==this.rows.get(id)) {
        for(const token of Object.values(handles)) this.tokens.delete(token);
        this.handles.delete(id);
      }
    }
    this.rows=rows;
    this.folders=folders;
    this.ignored=ignored;
  }
  resource(row,kind) {
    if (!this.handles.has(row.id)) this.handles.set(row.id,{});
    const handles=this.handles.get(row.id);
    if (!handles[kind]) {
      const token=randomBytes(24).toString('hex');
      handles[kind]=token;
      this.tokens.set(token,{id:row.id,kind});
    }
    return 'http://127.0.0.1:'+this.port()+'/local-'+kind+'/'+handles[kind];
  }
  lookup(id, includeMissing=false) {
    this.load();
    const row=this.rows.get(id);
    if(!row || (row.unavailable && !includeMissing)) return null;
    const {title,artist,album,durationSec}=row;
    return {id,provider:'local',sourceId:'local',sourceName:'本地音乐',title,artist,album,durationSec,
      ...(row.unavailable && {unavailable:true}),
      cover:row.hasCover && !row.unavailable ? this.resource(row,'art') : ''};
  }
  list() {
    this.load();
    return {tracks:[...this.rows.keys()].map(id=>this.lookup(id,true)),folderCount:this.folders.length};
  }
  remove(ids) {
    this.load();
    if(this.busy) throw Error('正在扫描，请稍后再试');
    if (!Array.isArray(ids)||!ids.length||!ids.every(id=>this.rows.has(id))) throw Error('歌曲列表已变更，请刷新');
    const next=new Map(this.rows), ignored=new Set(this.ignored);
    for (const id of ids) {next.delete(id);ignored.add(id);}
    this.commit(next,this.folders,ignored);
    return this.list();
  }
  rescan() {
    this.load();
    return this.importPaths(this.folders,true,true);
  }
  async importPaths(selected, folder, rescan=false) {
    this.load();
    if(this.busy) throw Error('正在扫描，请稍后再试');
    this.busy=true;
    try {
      const dirs=new Map(this.folders.map(f=>[canonical(f),f]));
      const ignored=new Set(this.ignored), next=new Map(this.rows);
      const candidates=new Map(), visited=new Set();
      let skipped=0,added=0,updated=0;
      const add=file=>{
        if(!types.has(extension(file))) return;
        const id=idOf(file);
        if(!rescan) ignored.delete(id);
        if(!ignored.has(id)) candidates.set(id,file);
      };
      async function walk(dir) {
        const key=canonical(dir);
        if(visited.has(key)) return;
        visited.add(key);
        try {
          await checked(dir,true);
          const entries=await fsp.readdir(dir,{withFileTypes:true});
          for (const entry of entries) {
            if(entry.isSymbolicLink()) continue;
            const file=path.join(dir,entry.name);
            if(entry.isDirectory()) await walk(file);
            else if(entry.isFile()) add(file);
          }
        } catch {skipped++;}
      }
      if (rescan) for (const row of next.values()) add(row.file);
      for(const raw of selected) {
        try {
          const file=rescan ? raw : await fsp.realpath(raw);
          if(folder) {dirs.set(canonical(file),file);await walk(file);}
          else add(file);
        } catch {skipped++;}
      }
      const queue=[...candidates.values()];
      // Bound simultaneous file handles, ID3 decoding and artwork buffers.
      let pos=0;
      const worker=async()=>{
        while(pos<queue.length && this.enabled()) {
          const file=queue[pos++], id=idOf(file), old=this.rows.get(id);
          try {
            const track=await inspect(file,old);
            next.set(id,track);
            if (!old) added++;
            else if (old!==track) updated++;
          } catch {
            if(old) next.set(id,{...old,unavailable:true});
            skipped++;
          }
        }
      };
      await Promise.all([worker(),worker(),worker()]);
      this.commit(next,[...dirs.values()],ignored);
      return {...this.list(),added,updated,skipped};
    } finally {this.busy=false;}
  }
  async resolve(id) {
    try {
      this.load();
      const row=this.rows.get(id);
      if(!row || row.unavailable || !this.enabled()) throw Error();
      const stat=await checked(row.file);
      if(stat.size!==row.bytes||stat.mtimeMs!==row.mtime) return {ok:false,reason:'文件已变更，请重新扫描本地音乐'};
      let lyric='';
      const sidecar=row.file.slice(0,-path.extname(row.file).length)+'.lrc';
      try {
        const info=await checked(sidecar);
        if(info.size>1 && info.size<=1024*1024) lyric=decodeLyrics(await fsp.readFile(sidecar));
      } catch { /* Lyrics are optional. */ }
      if (this.rows.get(id)!==row || !this.enabled()) throw Error();
      return {ok:true,playUrl:this.resource(row,'music'),cover:this.lookup(id).cover,lyric,tlyric:'',
        format:row.format,br:row.br,level:'local',resolvedVia:'local'};
    } catch {return {ok:false,reason:'本地音乐不可用，请检查文件位置或重新扫描'};}
  }

  // Only a current in-process capability can address an indexed file.
  async serve(req,res,pathname) {
    const fail=status=>{if(!res.headersSent) res.writeHead(status,{'Cache-Control':'no-store'});res.end()};
    if(!['HEAD','GET'].includes(req.method)) return fail(405);
    const match=/^\/local-(music|art)\/([0-9a-f]{48})$/.exec(pathname);
    const grant=match && this.tokens.get(match[2]);
    const row=grant && grant.kind===match[1] && this.rows.get(grant.id);
    const origin=req.headers.origin;
    if(!row || !this.enabled() || (origin && origin!=='null' && origin!=='http://localhost:5173')) return fail(403);
    const headers={'Content-Type':types.get(extension(row.file)),'Cache-Control':'no-store',
      'Access-Control-Allow-Origin':origin || 'null','X-Content-Type-Options':'nosniff'};
    try {
      const stat=await checked(row.file);
      if(stat.size!==row.bytes || stat.mtimeMs!==row.mtime || this.rows.get(row.id)!==row) return fail(404);
      if(match[1]==='art') {
        if(!row.hasCover) return fail(404);
        const {parseFile}=await import('music-metadata');
        const picture=pickCover(await parseFile(row.file));
        if(!picture || this.rows.get(row.id)!==row) return fail(404);
        res.writeHead(200,{...headers,'Content-Type':picture.mime,'Content-Length':picture.bytes.length});
        return res.end(req.method==='HEAD'?undefined:picture.bytes);
      }
      const size=stat.size;
      let start=0,end=size-1;
      if(req.headers.range) {
        const range=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
        if(range && (range[1] || range[2])) {
          start=range[1]?Number(range[1]):Math.max(0,size-Number(range[2]));
          if (range[1]&&range[2]) end=Math.min(size-1,Number(range[2]));
        } else start=size;
        if(start>end || start>=size) {
          res.writeHead(416,{...headers,'Content-Range':'bytes */'+size});
          return res.end();
        }
        headers['Content-Range']='bytes '+start+'-'+end+'/'+size;
      }
      headers['Accept-Ranges']='bytes';
      headers['Content-Length']=end-start+1;
      res.writeHead(req.headers.range ? 206 : 200,headers);
      if(req.method==='HEAD') return res.end();
      await pipeline(fs.createReadStream(row.file,{start,end}),res);
    } catch {fail(404);}
  }
}
module.exports={LocalMusic};
