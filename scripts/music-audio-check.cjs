// Offline Chromium audio regression. Run with node scripts/music-audio-check.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');

const prefix = 'interlude-audio-check-';
const tmp = fs.realpathSync(os.tmpdir());
if (!process.versions.electron) {
  const dir = fs.mkdtempSync(path.join(tmp,prefix));
  try {
    const env = {...process.env, INTERLUDE_AUDIO_TEST:dir};
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawnSync(require('electron'), [
      __filename, '--user-data-dir=' + dir, '--mute-audio', '--disable-background-networking',
      '--no-proxy-server', '--disable-component-update',
    ], {env,stdio:'inherit',windowsHide:true,timeout:30000});
    if (child.error) throw child.error;
    assert.equal(child.status,0,'Chromium audio check failed');
  } finally {
    if (fs.existsSync(dir) && fs.realpathSync(dir) === dir && path.dirname(dir) === tmp &&
        path.basename(dir).startsWith(prefix)) fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});
  }
} else {
  const {app,BrowserWindow,dialog} = require('electron');
  function fail(error) {
    console.error(error);
    app.exit(1);
  }
  dialog.showErrorBox = (title,message) => fail(Error(title + ' ' + message));
  process.on('uncaughtException',fail);
  process.on('unhandledRejection',fail);
  const dir = fs.realpathSync(process.env.INTERLUDE_AUDIO_TEST);
  assert.equal(path.dirname(dir),tmp);
  assert.ok(path.basename(dir).startsWith(prefix));
  assert.ok(app.commandLine.hasSwitch('mute-audio'));
  app.setPath('userData',dir);
  app.setPath('sessionData',dir);
  app.whenReady().then(async () => {
    const wav = tone();
    const code = fs.readFileSync(path.join(__dirname,'../src/modules/music/equalizer.mjs'));
    let origin;
    const server = http.createServer((req,res) => {
      res.setHeader('Access-Control-Allow-Origin','*');
      if (req.url === '/equalizer.mjs') {
        res.writeHead(200,{'Content-Type':'text/javascript'});
        return res.end(code);
      }
      if (req.url !== '/proxy-audio?fixture=pcm') return res.writeHead(404).end();
      origin = req.headers.origin;
      const start = Number(/^bytes=(\d+)-/.exec(req.headers.range)?.[1]) || 0;
      if (start >= wav.length) return res.writeHead(416).end();
      if (req.headers.range) res.setHeader('Content-Range',`bytes ${start}-${wav.length-1}/${wav.length}`);
      res.writeHead(req.headers.range ? 206 : 200,{
        'Content-Type':'audio/wav', 'Accept-Ranges':'bytes', 'Content-Length':wav.length-start,
      });
      res.end(wav.subarray(start));
    });
    server.on('error',fail);
    await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
    const base = 'http://127.0.0.1:' + server.address().port;
    const win = new BrowserWindow({
      show:false,focusable:false,skipTaskbar:true,
      webPreferences:{
        partition:'audio-check',sandbox:true,contextIsolation:true,nodeIntegration:false,
        backgroundThrottling:false,autoplayPolicy:'no-user-gesture-required',
      },
    });
    const wc = win.webContents;
    wc.setAudioMuted(true);
    assert.ok(wc.isAudioMuted() && !win.isVisible());
    wc.session.webRequest.onBeforeRequest(({url},done) => {
      done({cancel:!url.startsWith('data:') && !url.startsWith(base + '/')});
    });
    wc.on('console-message',({level,message}) => {
      if (level === 'error') console.error(message);
    });
    // A data document has an opaque origin, like the packaged file renderer.
    const html = `<script type="module">
      import {createEqualizer,EQ_PRESETS} from '${base}/equalizer.mjs';
      window.result = (${probe.toString()})(createEqualizer,EQ_PRESETS,'${base}/proxy-audio?fixture=pcm');
    </script>`;
    const timer = setTimeout(() => fail(Error('Audio probe timed out')),18000);
    await win.loadURL('data:text/html;base64,' + Buffer.from(html).toString('base64'));
    const result = await wc.executeJavaScript('window.result');
    clearTimeout(timer);
    assert.ok(wc.isAudioMuted() && !win.isVisible());
    assert.equal(origin,'null','the media request must exercise cross-origin playback');
    assert.ok(result,'renderer did not load the equalizer');
    const {outputPeak,...rms} = result;
    const {flat,cut,rock,restored} = rms;
    assert.equal(outputPeak,0,'output after the silence node must be zero');
    assert.ok(flat > 0.10 && flat < 0.17,'unexpected flat RMS ' + flat);
    const drop = 20 * Math.log10(cut/flat);
    assert.ok(Math.abs(drop + 12) < 0.8,'unexpected 910 Hz attenuation ' + drop);
    assert.ok(rock > cut && rock < flat,'preset did not change the tone');
    assert.ok(Math.abs(restored/flat - 1) < 0.05,'return to flat lost level');
    console.log(JSON.stringify({chrome:process.versions.chrome,muted:true,outputPeak,hz:910,rms,cutDb:drop}));
    win.destroy();
    server.close();
    app.exit(0);
  }).catch(fail);
}

// Eight seconds of 16-bit mono PCM at 20 percent peak amplitude.
function tone() {
  const rate = 48000, count = rate * 8;
  const wav = Buffer.alloc(44 + count * 2);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8,4);
  wav.write('WAVEfmt ',8);
  wav.writeUInt32LE(16,16);
  wav.writeUInt16LE(1,20);
  wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(rate,24);
  wav.writeUInt32LE(rate * 2,28);
  wav.writeUInt16LE(2,32);
  wav.writeUInt16LE(16,34);
  wav.write('data',36);
  wav.writeUInt32LE(count * 2,40);
  for (let i=0; i<count; i++) {
    wav.writeInt16LE(Math.round(6553 * Math.sin(2*Math.PI*910*i/rate)),44+i*2);
  }
  return wav;
}

// Runs inside Chromium with real HTMLMediaElement, BiquadFilter and Analyser nodes.
async function probe(createEqualizer,presets,url) {
  const delay = ms => new Promise(resolve => setTimeout(resolve,ms));
  const audio = new Audio();
  audio.crossOrigin = 'anonymous';
  audio.muted = true;
  audio.loop = true;
  audio.src = url;
  await audio.play();
  let connected;
  const ready = new Promise(resolve => { connected = resolve; });
  const eq = createEqualizer(connected);
  const cutBands = [0,0,-12,0,0];
  eq.setBands(cutBands);
  eq.attach(audio);
  await ready;
  const {context,output,filters} = eq.output(audio);
  if (output !== filters.at(-1)) throw Error('EQ fell back to a direct connection');
  // Confirm the actual destination edge exists. Insert a hard zero downstream
  // of the analyser, in addition to the window mute and Chromium mute switch.
  const silence = context.createGain();
  silence.gain.value = 0;
  const meter = context.createAnalyser();
  const sink = context.createAnalyser();
  meter.fftSize = 4096;
  sink.fftSize = meter.fftSize;
  output.disconnect(context.destination);
  output.connect(meter);
  meter.connect(silence);
  silence.connect(sink);
  sink.connect(context.destination);
  const samples = new Float32Array(meter.fftSize);
  let outputPeak = 0;
  async function measure(bands) {
    eq.setBands(bands);
    await delay(450);
    const readings = [];
    for (let i=0;i<7;i++) {
      await delay(40);
      meter.getFloatTimeDomainData(samples);
      readings.push(Math.sqrt(samples.reduce((sum,x) => sum+x*x,0)/samples.length));
      sink.getFloatTimeDomainData(samples);
      outputPeak = samples.reduce((peak,x) => Math.max(peak,Math.abs(x)),outputPeak);
    }
    return readings.sort((a,b) => a-b)[3];
  }
  try {
    // Only the source feeding the muted graph is enabled. The output stays silent.
    audio.muted = false;
    const flat = presets.find(p => p.id === 'flat').bands;
    return {
      flat:await measure(flat),
      cut:await measure(cutBands),
      rock:await measure(presets.find(p => p.id === 'rock').bands),
      restored:await measure(flat),
      outputPeak,
    };
  } finally {
    audio.muted = true;
    audio.pause();
    eq.release(audio);
  }
}
