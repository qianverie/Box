const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {EventEmitter} = require('node:events');

// There is no live speech service or system output in this fixture.
function fixture({network='ok',local=true,platform='win32'}={}) {
  const calls=[], sockets=[], sent=[];
  class Socket extends EventEmitter {
    constructor(address) {
      super();
      sockets.push(new URL(address).hostname);
      queueMicrotask(()=>{
        if (network==='denied') this.emit('unexpected-response',null,{statusCode:403,headers:{}});
        else if (network==='offline') this.emit('error',Error('network unavailable'));
        else this.emit('open');
      });
    }
    send(payload) {
      sent.push(payload);
      if (payload.includes('Path:ssml')) {
        this.emit('message',Buffer.from('Path:audio\r\nfixture'),true);
        this.emit('message','Path:turn.end',false);
      }
    }
    close() {}
  }
  const execFile = (file,args,options,callback) => {
    const call = {file,args,options};
    calls.push(call);
    const stdin = new EventEmitter();
    stdin.end = (input,encoding)=>{
      call.input = input;
      call.encoding = encoding;
      const wav = Buffer.alloc(78);
      wav.write('RIFF');wav.write('WAVE',8);
      queueMicrotask(()=>callback(local ? null : Error('no voice'),wav));
    };
    return {stdin};
  };
  const src=fs.readFileSync(require.resolve('../electron/services/ttsEngine.cjs'),'utf8');
  const mod={exports:{}};
  new Function('module','require','process',src)(mod,
    id=>id==='ws'?Socket:id==='child_process'?{execFile}:require(id),{platform});
  return {calls,sockets,sent,speak:mod.exports.synthesizeTts};
}

test('legacy settings and invalid modes never send speech text or start a local process',async()=>{
  const f=fixture();
  for (const mode of [undefined,null,'','edge',true,1]) {
    const reply=await f.speak({mode,text:'内容',voice:'zh-CN-XiaoxiaoNeural'});
    assert.equal(reply.ok,false);
    assert.equal(reply.requiresChoice,true);
  }
  assert.deepEqual(f.sockets,[]);
  assert.deepEqual(f.calls,[]);
});

test('Windows speech passes private text through stdin only, never a command line or temporary file',async()=>{
  const f=fixture();
  const text='这是测试正文。Quotation " & $\' 🔊';
  const reply=await f.speak({mode:'local',text,rate:'+45%'});
  assert.equal(reply.engine,'windows-sapi');
  assert.match(reply.dataUrl,/^data:audio\/wav;base64,/);
  assert.deepEqual(f.sockets,[]);
  const [call]=f.calls;
  assert.equal(call.input,text);
  assert.equal(call.encoding,'utf8');
  assert.equal(call.options.windowsHide,true);
  const program=Buffer.from(call.args.at(-1),'base64').toString('utf16le');
  assert.match(program,/OpenStandardInput/);
  assert.match(program,/SetOutputToWaveStream/);
  assert.match(program,/OpenStandardOutput/);
  assert.doesNotMatch(program,/SetOutputToWaveFile/);
  for (const value of [text,Buffer.from(text,'utf8').toString('base64')]) {
    assert.ok(!call.args.join(' ').includes(value) && !program.includes(value));
  }
});

test('local failure stays offline on every platform, including systems without SAPI',async()=>{
  for (const platform of ['win32','linux','darwin']) {
    const f=fixture({local:false,platform});
    const result=await f.speak({mode:'local',text:'本机'});
    assert.equal(result.ok,false);
    assert.equal(result.fallbackWebSpeech,undefined);
    assert.deepEqual(f.sockets,[]);
  }
});

test('only explicit online mode contacts the speech host and failure still falls back to Windows voices',async()=>{
  const f=fixture();
  const response=await f.speak({mode:'online',text:'正文 <&>',voice:"' injected",rate:"' injected"});
  assert.equal(response.engine,'edge-neural');
  assert.deepEqual(f.sockets,['speech.platform.bing.com']);
  assert.match(f.sent[1],/正文 &lt;&amp;&gt;/);
  assert.doesNotMatch(f.sent[1],/injected/);
  assert.deepEqual(f.calls,[]);
  for (const network of ['offline','denied']) {
    const fallback=fixture({network});
    assert.equal((await fallback.speak({mode:'online',text:'短句'})).engine,'windows-sapi');
    assert.equal(fallback.sockets.length,network==='denied'?2:1);
    assert.equal(fallback.calls.length,1);
  }
  const offline=fixture({network:'offline',local:false});
  assert.equal((await offline.speak({mode:'online',text:'短句'})).fallbackWebSpeech,true);
});
