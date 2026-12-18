const crypto = require('crypto');
const { execFile } = require('child_process');
const WebSocket = require('ws');

const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const SEC_MS_GEC_VERSION = '1-143.0.3650.75';
const EDGE_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0';

const TTS_VOICES = [
  { id: 'zh-CN-XiaoxiaoNeural', label: '晓晓 (温柔女声)', gender: 'Female' },
  { id: 'zh-CN-YunxiNeural', label: '云希 (少年男声)', gender: 'Male' },
  { id: 'zh-CN-XiaoyiNeural', label: '晓伊 (清亮女声)', gender: 'Female' },
  { id: 'zh-CN-YunjianNeural', label: '云健 (沉稳播音)', gender: 'Male' },
  { id: 'zh-TW-HsiaoChenNeural', label: '晓臻 (台湾女声)', gender: 'Female' },
];

let clockSkewSeconds = 0;

function generateSecMsGec() {
  const unixNow = Math.floor(Date.now() / 1000) + clockSkewSeconds;
  const ticks = unixNow + 11644473600;
  const rounded = ticks - (ticks % 300);
  const winTicks = rounded * 10000000;
  return crypto.createHash('sha256').update(`${winTicks}${TRUSTED_CLIENT_TOKEN}`).digest('hex').toUpperCase();
}

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function synthesizeEdgeOnce(text, voice, rate) {
  const secMsGec = generateSecMsGec();
  const connId = crypto.randomUUID().replace(/-/g, '');
  const muid = crypto.randomBytes(16).toString('hex').toUpperCase();
  const wsUrl = `wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}&Sec-MS-GEC=${secMsGec}&Sec-MS-GEC-Version=${SEC_MS_GEC_VERSION}&ConnectionId=${connId}`;

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      try {
        ws.terminate();
      } catch {}
      reject(new Error('Edge TTS timeout'));
    }, 10000);

    const chunks = [];
    const ws = new WebSocket(wsUrl, {
      headers: {
        Origin: 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
        'User-Agent': EDGE_UA,
        Cookie: `muid=${muid};`,
      },
    });

    ws.on('unexpected-response', (_, res) => {
      clearTimeout(timer);
      const serverDate = res.headers?.date ? Date.parse(res.headers.date) : NaN;
      if (Number.isFinite(serverDate)) {
        clockSkewSeconds = Math.floor(serverDate / 1000) - Math.floor(Date.now() / 1000);
      }
      reject(new Error(`EDGE_HTTP_${res.statusCode}`));
    });

    ws.on('open', () => {
      ws.send(
        `X-Timestamp:${new Date().toISOString()}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}`
      );
      const reqId = crypto.randomUUID().replace(/-/g, '');
      const ssml =
        `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='zh-CN'>` +
        `<voice name='${voice}'><prosody rate='${rate}' pitch='+0Hz'>${escapeXml(text)}</prosody></voice></speak>`;
      ws.send(
        `X-RequestId:${reqId}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${new Date().toISOString()}\r\nPath:ssml\r\n\r\n${ssml}`
      );
    });

    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
        const headerMarker = Buffer.from('Path:audio\r\n');
        const idx = buf.indexOf(headerMarker);
        if (idx >= 0) {
          chunks.push(buf.subarray(idx + headerMarker.length));
        }
      } else if (data.toString().includes('Path:turn.end')) {
        clearTimeout(timer);
        ws.close();
        resolve(Buffer.concat(chunks));
      }
    });

    ws.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function synthesizeWindowsSapi(text, rate = '+0%') {
  return new Promise((resolve, reject) => {
    const rateMatch = String(rate).match(/([+-]?\d+)/);
    const pct = rateMatch ? Number(rateMatch[1]) : 0;
    const sapiRate = Math.max(-6, Math.min(8, Math.round(pct / 15)));

    // The command line contains only a fixed program and a bounded integer.
    // Pass the paragraph through stdin and return PCM/WAV through stdout.
    const script = [
      '$ErrorActionPreference = "Stop";',
      'Add-Type -AssemblyName System.Speech;',
      '$reader = [IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.Encoding]::UTF8);',
      'try { $text = $reader.ReadToEnd() } finally { $reader.Dispose() };',
      '$wave = New-Object System.IO.MemoryStream;',
      '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer;',
      `try { $s.Rate = ${sapiRate}; $s.SetOutputToWaveStream($wave); $s.Speak($text) } finally { $s.Dispose() };`,
      '$bytes = $wave.ToArray(); $wave.Dispose();',
      '$out = [Console]::OpenStandardOutput(); $out.Write($bytes,0,$bytes.Length); $out.Flush();',
    ].join(' ');

    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    const child = execFile(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      {timeout:15000,windowsHide:true,encoding:'buffer',maxBuffer:32*1024*1024},
      (err, buffer) => {
        if (err || !Buffer.isBuffer(buffer) || buffer.length <= 44 ||
            buffer.toString('ascii',0,4) !== 'RIFF' || buffer.toString('ascii',8,12) !== 'WAVE') {
          reject(Error('Windows 语音合成失败'));
        } else resolve(buffer);
      }
    );
    child.stdin.on('error',reject);
    child.stdin.end(text,'utf8');
  });
}

async function synthesizeTts({text,mode,voice,rate} = {}) {
  if (mode !== 'online' && mode !== 'local') {
    return {ok:false,requiresChoice:true,error:'请先选择听书方式'};
  }
  const cleanText = String(text || '').trim().slice(0, 1200);
  if (!cleanText) {
    return { ok: false, error: '空文本' };
  }

  if (!['-10%','+0%','+20%','+45%'].includes(rate)) rate = '+0%';
  if (mode === 'online') {
    if (!TTS_VOICES.some(item => item.id === voice)) voice = TTS_VOICES[0].id;
    for (let attempt=0;attempt<2;attempt++) {
      try {
        const mp3 = await synthesizeEdgeOnce(cleanText, voice, rate);
        if (mp3?.length) return {
          ok:true,engine:'edge-neural',dataUrl:`data:audio/mpeg;base64,${mp3.toString('base64')}`,
        };
        break;
      } catch (error) {
        if (error?.message !== 'EDGE_HTTP_403') break;
      }
    }
  }

  if (process.platform === 'win32') {
    try {
      const wav = await synthesizeWindowsSapi(cleanText, rate);
      if (wav && wav.length > 0) {
        return {
          ok: true,
          engine: 'windows-sapi',
          dataUrl: `data:audio/wav;base64,${wav.toString('base64')}`,
        };
      }
    } catch {
      // Never try the network when the user chose local speech.
    }
  }

  return mode === 'online' ? {ok:false,fallbackWebSpeech:true} :
    {ok:false,error:'Windows 本机语音不可用，请检查系统语音设置'};
}

module.exports = {
  TTS_VOICES,
  synthesizeTts,
};
