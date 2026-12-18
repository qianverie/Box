// The main process owns both clocks. Having a detached player must not
// duplicate refreshes or start a second reconciliation against the same account.
const minute=60000;
function register(handle, {store,streamProxy,modules,getWindow,windows,withAccount,exclusive,isWriting}) {
  let statsService,updatesService,heartService;
  const stats=()=>statsService??=require('../services/musicStats.cjs').createMusicStats(store,streamProxy);
  const updates=()=>updatesService??=require('../services/musicUpdates.cjs').createMusicUpdates(store,streamProxy);
  const hearts=()=>heartService??=require('../services/musicHeartSync.cjs').createHeartSync(store,streamProxy);
  const broadcast=(type,extra={})=>windows?.broadcast('windows:event',{type,...extra});

  let running=false, stopped=false, epoch=0, pollTimer, changeTimer, firstTimer;
  let nextScan=0, nextSync=0, scanning=false;
  const currentUser=()=>{
    if (modules && !modules.enabled('music')) return '';
    const auth=store.getNeteaseAuth();
    return auth?.cookie && auth.profile?.userId ? String(auth.profile.userId) : '';
  };
  function scoped(fn) {
    if(stopped) throw Error('客户端正在关闭');
    const stamp=epoch;
    return withAccount((auth,check)=>fn(auth,()=>{
      if (stamp!==epoch) throw Error('音乐数据已变化，请刷新');
      check();
    }));
  }
  async function reconcile(params,sender) {
    const work=()=>scoped((auth,check)=>hearts().run(params,auth,check));
    if (params?.action==='status') return work();
    const immediate=params?.action==='disable'||params?.action==='cancel';
    if (params?.action==='disable') clearTimeout(changeTimer);
    const result=await (immediate ? work() : exclusive(work));
    if (result.localChanged) broadcast('refresh',{section:'favorites'});
    if (result.cloudChanged) windows?.broadcast('windows:event',{type:'music-cloud-changed'},sender);
    if (params.action!=='preview') broadcast('music-hearts-changed');
    return result;
  }
  async function review(params) {
    const result=await scoped((auth,check)=>updates().run(params,auth,check));
    if (params.action!=='list') {
      if (params.action==='refresh') nextScan=Date.now()+(result.partial?30:result.pending?5:120)*minute;
      if (params.action==='follow') nextScan=0;
      broadcast('music-updates-changed',{unread:result.unread});
    }
    return result;
  }
  async function autoSync(userId) {
    if (!running || !userId || currentUser()!==userId) return;
    if (isWriting()) { schedule(userId,5000); return; }
    const status=hearts().status(userId);
    if(!status.enabled || status.paused || status.needsConfirmation) return;
    try {await reconcile({action:'sync',userId});}
    catch { broadcast('music-hearts-changed',{failed:true}); }
  }
  function schedule(userId, delay=1500) {
    clearTimeout(changeTimer);
    if(!running || !userId) return;
    changeTimer=setTimeout(()=>autoSync(userId).catch(()=>{}),delay);
    changeTimer.unref?.();
  }
  async function poll() {
    if (!running) return;
    const userId=currentUser();
    if (!userId) return;
    if (Date.now()>=nextSync) {
      nextSync=Date.now()+15*minute;
      void autoSync(userId).catch(()=>{});
    }
    if(scanning || Date.now()<nextScan) return;
    const stamp=epoch;
    scanning=true;
    try {
      const last=await review({action:'list',userId});
      if (!running || stamp!==epoch || userId!==currentUser()) return;
      const due=(last.lastCheck||0)+(last.partial?30:last.pending?5:120)*minute;
      if (last.lastCheck && due>Date.now()) nextScan=due;
      else await review({action:'refresh',userId});
    } catch {
      if (stamp===epoch) nextScan=Date.now()+30*minute;
    } finally {scanning=false;}
  }
  function accountChanged() {
    epoch++;
    nextScan=nextSync=0;
    clearTimeout(changeTimer);
  }
  const note=change=>{
    if(stopped || !store?.dataDir || (change.side==='local' && change.item?.mediaType!=='music')) return;
    try {
      const auth=store.getNeteaseAuth();
      if (change.side==='local' && (!change.userId || auth?.stale ||
          String(auth?.profile?.userId)!==String(change.userId))) return;
      if(hearts().note(change,auth)) schedule(String(auth.profile.userId));
    } catch { broadcast('music-hearts-changed',{failed:true}); }
  };
  handle('music:comments',params=>require('../services/musicComments.cjs').fetchMusicComments(params,streamProxy));
  handle('music:updates',review);
  handle('music:hearts',reconcile);
  handle('music:statsRecord',(data,sender)=>{
    if (!sender || sender!==getWindow?.()?.webContents) throw Error('只能从主窗口记录播放');
    return stats().record(data);
  });
  handle('music:statsSummary',params=>stats().summary(params));
  handle('music:statsClear',()=>{
    const result=stats().clear();
    broadcast('music-stats-changed');
    return result;
  });
  handle('music:statsRank',params=>scoped((auth,check)=>stats().rank(params,auth,check)));
  return {
    note,accountChanged,
    invalidate(){
      accountChanged();
      if(store?.dataDir) {
        try {hearts().invalidate();}
        catch {throw Error('未能安全暂停红心同步，本机收藏未还原');}
      }
      broadcast('music-hearts-changed');
    },
    start(){
      if(running || !store?.dataDir) return;
      running=true;
      firstTimer=setTimeout(()=>poll().catch(()=>{}),90000);
      pollTimer=setInterval(()=>poll().catch(()=>{}),5*minute);
      firstTimer.unref?.();pollTimer.unref?.();
    },
    stop(){
      running=false;
      stopped=true;
      accountChanged();
      clearTimeout(firstTimer);
      clearInterval(pollTimer);
    },
  };
}
module.exports={register};
