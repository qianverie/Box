// Offline catalogue audit. Never construct AppStore, load a user profile,
// download a subscription, or contact a content provider.
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {DEFAULT_SOURCES} = require('../electron/services/defaultSources.cjs');
const {DEFAULT_COMIC_SOURCES} = require('../electron/services/comicEngine.cjs');
const {DEFAULT_NOVEL_SOURCES} = require('../electron/services/novelEngine.cjs');
const {DEFAULT_MUSIC_SOURCES} = require('../electron/services/musicEngine.cjs');
const {NETEASE_BASE} = require('../electron/services/musicNetease.cjs');
const {defaultPlatforms} = require('../electron/services/platformSites.cjs');
const {DEFAULT_SETTINGS} = require('../electron/services/store.cjs');
const {maintenancePreferences} = require('../electron/services/sourceMaintenance.cjs');

const document = path.join(__dirname,'../THIRD_PARTY_SOURCES.md');
const begin = '<!-- source-inventory:start -->';
const end = '<!-- source-inventory:end -->';
const labels = {anime:'动漫',movie:'电影与剧集',comic:'漫画',novel:'小说',music:'音乐'};

function declaredHosts(row) {
  const urls = [row.baseURL,row.url,row.referer,row.releasePage,row.searchURL,
    row.searchApiConfig?.request?.url,row.searchApiConfig?.sourceTemplate,
    row.chapterApiConfig?.request?.url,row.chapterApiConfig?.episodePage?.url];
  const hosts = new Map();
  for (const raw of urls.filter(Boolean)) {
    const {hostname,protocol} = new URL(raw);
    if (!['https:','http:'].includes(protocol)) throw Error('请核对协议 ' + row.id);
    const scheme = protocol.slice(0,-1);
    hosts.set(scheme+hostname,{scheme,hostname});
  }
  return [...hosts.values()];
}

function inventory() {
  const {automatic,discover} = maintenancePreferences();
  const groups = Object.keys(labels).map(category=>{
    const rows = category==='comic' ? DEFAULT_COMIC_SOURCES : category==='novel' ? DEFAULT_NOVEL_SOURCES :
      category==='music' ? DEFAULT_MUSIC_SOURCES : DEFAULT_SOURCES.filter(source=>source.category===category);
    const sources = rows.map(row=>({
      id:row.id,enabled:row.enabled!==false && (category!=='movie'||DEFAULT_SETTINGS.enableMovieSources!==false),
      mode:row.mode || row.provider || row.searchMode+' → '+row.chapterMode,
      version:row.version || '',hosts:declaredHosts(category==='music'?{...row,baseURL:NETEASE_BASE}:row),
    }));
    return {category,enabled:sources.filter(row=>row.enabled).length,sources};
  });
  const websites = defaultPlatforms().map(row=>({id:row.id,filter:row.filter,hosts:declaredHosts(row)}));
  const sources = groups.flatMap(group=>group.sources);
  if (groups[0].sources.length + groups[1].sources.length !== DEFAULT_SOURCES.length) {
    throw Error('影视分类发生变化，请复核来源范围');
  }
  for (const rows of [...groups.map(group=>group.sources),websites]) {
    if (rows.some(row=>!/^[-.\w]+$/.test(row.id)) || new Set(rows.map(row=>row.id)).size!==rows.length) {
      throw Error('来源 ID 不合规或重复，请核对清单');
    }
  }
  return {
    groups,websites,total:sources.length,enabled:groups.reduce((n,g)=>n+g.enabled,0),
    plainHttp:sources.filter(row=>row.hosts.some(host=>host.scheme==='http')).map(row=>row.id),
    automatic,discover,videoPackCheck:DEFAULT_SETTINGS.checkVideoRules===true,
  };
}

function markdown(data) {
  const ids = rows => rows.map(row=>'`'+row.id+'`').join('、');
  const state = value => value ? '开启' : '关闭';
  const hash = createHash('sha256').update(JSON.stringify(data)).digest('hex');
  return [
    begin,
    '| 类别 | 默认启用 / 内置 | 规则 ID |',
    '| --- | ---: | --- |',
    ...data.groups.map(g=>'| '+labels[g.category]+' | '+g.enabled+' / '+g.sources.length+' | '+ids(g.sources)+' |'),
    '| 搜索来源合计 | **'+data.enabled+' / '+data.total+'** | 不含本地文件、网页入口和订阅索引 |',
    '',
    '分栏预置 '+data.websites.length+' 个网页入口（'+ids(data.websites)+'）。'+
      (data.plainHttp.length ? '清单中有明文 HTTP 地址的规则为 '+ids(data.plainHttp.map(id=>({id})))+'。'
        : '清单中未发现明文 HTTP 地址。'),
    '',
    '定期检查与修复默认'+state(data.automatic)+'。接入新来源默认'+state(data.discover)+
      '。独立影视规则包的自动检查默认'+state(data.videoPackCheck)+'。',
    '<!-- source-inventory:sha256 '+hash+' -->',
    end,
  ].join('\n');
}

function replaceBlock(text,block) {
  const first=text.indexOf(begin), last=text.indexOf(end);
  if (first<0 || last<first || first!==text.lastIndexOf(begin) || last!==text.lastIndexOf(end)) {
    throw Error('来源清单标记缺失或重复');
  }
  return text.slice(0,first)+block+text.slice(last+end.length);
}

if (require.main===module) {
  const option = process.argv[2], data = inventory(), block = markdown(data);
  if (!option) console.log(block);
  else if (option==='--json') console.log(JSON.stringify(data,null,2));
  else if (option==='--check' || option==='--write') {
    const raw = fs.readFileSync(document,'utf8');
    const next = replaceBlock(raw,raw.includes('\r\n') ? block.replaceAll('\n','\r\n') : block);
    if (option==='--write') { if (raw!==next) fs.writeFileSync(document,next); }
    else if (next!==raw) throw Error('内置来源或开关已变，请人工复核后运行 node scripts/source-inventory.cjs --write');
    console.log('来源清单已核对，默认启用 '+data.enabled+' / '+data.total+' 项，网页入口 '+data.websites.length+' 个。');
  } else throw Error('仅支持 --check、--write 或 --json');
}
module.exports={inventory,markdown,replaceBlock};
