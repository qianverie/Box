const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { resolveEpisodeStream } = require('./sniffer.cjs');

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function sanitizeFileName(name) {
  return String(name || 'video')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
}

function findFfmpegPath() {
  try {
    const { execSync } = require('child_process');
    const out = execSync('where.exe ffmpeg', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find(Boolean);
    if (out && fs.existsSync(out)) return out;
  } catch {
    // ignore
  }
  return null;
}

class DownloadManager {
  constructor(store, streamProxy, { onProgressBroadcast, adBlockEnabledFn }) {
    this.store = store;
    this.streamProxy = streamProxy;
    this.onProgressBroadcast = onProgressBroadcast || (() => {});
    this.adBlockEnabledFn = adBlockEnabledFn || (() => true);
    this.ffmpegPath = findFfmpegPath();
    this.activeControllers = new Map();
    this.tasks = this.store.getDownloads().map((t) =>
      t.status === 'downloading' || t.status === 'resolving'
        ? { ...t, status: 'failed', error: '应用重启导致任务中断' }
        : t
    );
    this.store.saveDownloads(this.tasks);
    this._lastEmitAt = 0;
  }

  list() {
    return this.tasks;
  }

  _persistAndNotify(force = false) {
    try {
      if (fs.existsSync(this.store.dataDir)) {
        this.store.saveDownloads(this.tasks);
      }
    } catch {
      // ignore write errors if dataDir is tearing down
    }
    const now = Date.now();
    if (force || now - this._lastEmitAt > 350) {
      this._lastEmitAt = now;
      this.onProgressBroadcast(this.tasks);
    }
  }

  _updateTask(id, patch, forceBroadcast = false) {
    if (!this.tasks.some((t) => t.id === id)) return;
    this.tasks = this.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t));
    this._persistAndNotify(forceBroadcast);
  }

  async enqueue({ animeTitle, episode, source, streamInfo }) {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const downloadDir = this.store.getSettings().downloadDir;
    fs.mkdirSync(downloadDir, { recursive: true });

    const baseName = sanitizeFileName(`${animeTitle} - ${episode.name}`);
    const task = {
      id,
      animeTitle,
      episodeName: episode.name,
      sourceName: source?.title || source?.name || '',
      category: source?.category || 'anime',
      status: 'resolving',
      percent: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      speedBps: 0,
      filePath: '',
      error: '',
      createdAt: Date.now(),
    };

    this.tasks = [task, ...this.tasks];
    this._persistAndNotify(true);

    const controller = new AbortController();
    this.activeControllers.set(id, controller);

    this._runDownload(id, baseName, downloadDir, episode, source, streamInfo, controller).catch(
      (err) => {
        if (controller.signal.aborted) {
          this._updateTask(id, { status: 'cancelled', speedBps: 0 }, true);
        } else {
          this._updateTask(id, { status: 'failed', error: err.message, speedBps: 0 }, true);
        }
      }
    );

    return task;
  }

  cancel(id) {
    const ctrl = this.activeControllers.get(id);
    if (ctrl) {
      ctrl.abort();
      this.activeControllers.delete(id);
    }
    this._updateTask(id, { status: 'cancelled', speedBps: 0 }, true);
    return this.tasks;
  }

  remove(id, deleteFile = false) {
    this.cancel(id);
    const target = this.tasks.find((t) => t.id === id);
    if (deleteFile && target?.filePath && fs.existsSync(target.filePath)) {
      try {
        fs.unlinkSync(target.filePath);
      } catch {
        // ignore
      }
    }
    this.tasks = this.tasks.filter((t) => t.id !== id);
    this._persistAndNotify(true);
    return this.tasks;
  }

  async _runDownload(id, baseName, downloadDir, episode, source, preStreamInfo, controller) {
    let stream = preStreamInfo;
    if (!stream?.ok || !stream?.rawStreamUrl) {
      stream = await resolveEpisodeStream({
        episode,
        source,
        adBlockEnabledFn: this.adBlockEnabledFn,
        timeoutMs: 18000,
      });
      if (!stream.ok) {
        throw new Error(stream.reason || '未能提取到可下载的视频流');
      }
    }

    if (controller.signal.aborted) throw new Error('已取消');

    const streamUrl = stream.rawStreamUrl || stream.streamUrl;
    const referer = stream.referer || source?.referer || source?.baseURL || '';
    const ua = stream.userAgent || DEFAULT_UA;
    const isHls = stream.format === 'hls' || /\.m3u8(\?|$)/i.test(streamUrl);

    this._updateTask(id, { status: 'downloading' }, true);

    if (isHls) {
      await this._downloadHls(id, baseName, downloadDir, streamUrl, referer, ua, controller);
    } else {
      await this._downloadDirectFile(id, baseName, downloadDir, streamUrl, referer, ua, controller);
    }

    this.activeControllers.delete(id);
  }

  _buildHeaders(referer, ua) {
    const h = { 'User-Agent': ua || DEFAULT_UA, Accept: '*/*' };
    if (referer) {
      h.Referer = referer;
      try {
        h.Origin = new URL(referer).origin;
      } catch {
        // ignore
      }
    }
    return h;
  }

  async _downloadDirectFile(id, baseName, downloadDir, url, referer, ua, controller) {
    const resp = await fetch(url, {
      headers: this._buildHeaders(referer, ua),
      signal: controller.signal,
    });
    if (!resp.ok || !resp.body) throw new Error(`HTTP ${resp.status}`);

    const totalBytes = Number(resp.headers.get('content-length')) || 0;
    const extMatch = url.match(/\.(mp4|flv|webm|mkv)(\?|$)/i);
    const ext = extMatch ? extMatch[1].toLowerCase() : 'mp4';
    const outPath = this._uniqueFilePath(downloadDir, baseName, ext);
    const tmpPath = `${outPath}.part`;

    const writer = fs.createWriteStream(tmpPath);
    const reader = resp.body.getReader();
    let downloadedBytes = 0;
    let lastSampleTime = Date.now();
    let lastSampleBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (controller.signal.aborted) throw new Error('已取消');
        writer.write(Buffer.from(value));
        downloadedBytes += value.byteLength;

        const now = Date.now();
        const elapsed = (now - lastSampleTime) / 1000;
        let speedBps = 0;
        if (elapsed >= 0.5) {
          speedBps = Math.round((downloadedBytes - lastSampleBytes) / elapsed);
          lastSampleTime = now;
          lastSampleBytes = downloadedBytes;
        }
        const percent = totalBytes > 0 ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)) : 0;
        this._updateTask(id, {
          downloadedBytes,
          totalBytes,
          percent,
          ...(speedBps ? { speedBps } : {}),
        });
      }
      await new Promise((res, rej) => {
        writer.end((err) => (err ? rej(err) : res()));
      });
      fs.renameSync(tmpPath, outPath);
      this._updateTask(
        id,
        {
          status: 'completed',
          percent: 100,
          downloadedBytes,
          totalBytes: downloadedBytes,
          speedBps: 0,
          filePath: outPath,
        },
        true
      );
    } catch (err) {
      writer.destroy();
      if (fs.existsSync(tmpPath)) {
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // ignore
        }
      }
      throw err;
    }
  }

  async _downloadHls(id, baseName, downloadDir, m3u8Url, referer, ua, controller) {
    const headers = this._buildHeaders(referer, ua);
    const fetchText = async (u) => {
      const r = await fetch(u, { headers, signal: controller.signal });
      if (!r.ok) throw new Error(`拉取清单失败 HTTP ${r.status}`);
      return { text: await r.text(), finalUrl: r.url || u };
    };

    let { text: playlist, finalUrl } = await fetchText(m3u8Url);

    // Handle Master Playlist -> select highest resolution/bandwidth variant
    if (playlist.includes('#EXT-X-STREAM-INF')) {
      const lines = playlist.split(/\r?\n/);
      let bestUrl = '';
      let bestScore = -1;
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i].trim();
        if (line.startsWith('#EXT-X-STREAM-INF')) {
          const bw = Number(line.match(/BANDWIDTH=(\d+)/)?.[1] || 0);
          const resM = line.match(/RESOLUTION=\d+x(\d+)/);
          const height = Number(resM?.[1] || 0);
          const score = height * 1e9 + bw;
          const nextLine = (lines[i + 1] || '').trim();
          if (nextLine && !nextLine.startsWith('#') && score > bestScore) {
            bestScore = score;
            bestUrl = new URL(nextLine, finalUrl).toString();
          }
        }
      }
      if (!bestUrl) throw new Error('未能从主播放列表找到可用子流');
      const sub = await fetchText(bestUrl);
      playlist = sub.text;
      finalUrl = sub.finalUrl;
    }

    const cfg = this.store.getSettings();
    if (cfg.filterM3u8Ads !== false && this.streamProxy?._stripSplicedAdsFromM3u8) {
      playlist = this.streamProxy._stripSplicedAdsFromM3u8(playlist, finalUrl);
    }

    // Parse segments + optional AES-128 keys
    const segments = [];
    let currentKey = null;
    let mediaSeq = 0;
    const seqMatch = playlist.match(/#EXT-X-MEDIA-SEQUENCE:(\d+)/);
    if (seqMatch) mediaSeq = Number(seqMatch[1]) || 0;

    for (const rawLine of playlist.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      if (line.startsWith('#EXT-X-KEY:')) {
        const method = line.match(/METHOD=([^,]+)/)?.[1] || '';
        const uri = line.match(/URI="([^"]+)"/)?.[1] || '';
        const ivHex = line.match(/IV=0x([0-9a-fA-F]+)/)?.[1] || '';
        if (method === 'AES-128' && uri) {
          const keyUrl = new URL(uri, finalUrl).toString();
          const keyResp = await fetch(keyUrl, { headers, signal: controller.signal });
          if (keyResp.ok) {
            currentKey = {
              keyBuf: Buffer.from(await keyResp.arrayBuffer()),
              ivBuf: ivHex ? Buffer.from(ivHex.padStart(32, '0'), 'hex') : null,
            };
          }
        } else if (method === 'NONE') {
          currentKey = null;
        }
      } else if (!line.startsWith('#')) {
        segments.push({
          idx: segments.length,
          seq: mediaSeq + segments.length,
          url: new URL(line, finalUrl).toString(),
          key: currentKey,
        });
      }
    }

    if (segments.length === 0) throw new Error('M3U8 列表为空');

    const segBuffers = new Array(segments.length);
    let doneCount = 0;
    let downloadedBytes = 0;
    let lastSampleAt = Date.now();
    let lastSampleBytes = 0;
    let cursor = 0;

    const downloadOne = async (seg) => {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (controller.signal.aborted) throw new Error('已取消');
        try {
          const r = await fetch(seg.url, { headers, signal: controller.signal });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          let buf = Buffer.from(await r.arrayBuffer());
          if (seg.key?.keyBuf) {
            let iv = seg.key.ivBuf;
            if (!iv) {
              iv = Buffer.alloc(16, 0);
              iv.writeUInt32BE(seg.seq, 12);
            }
            const decipher = crypto.createDecipheriv('aes-128-cbc', seg.key.keyBuf, iv);
            buf = Buffer.concat([decipher.update(buf), decipher.final()]);
          }
          segBuffers[seg.idx] = buf;
          doneCount += 1;
          downloadedBytes += buf.byteLength;

          const now = Date.now();
          const elapsed = (now - lastSampleAt) / 1000;
          let speedBps = 0;
          if (elapsed >= 0.5) {
            speedBps = Math.round((downloadedBytes - lastSampleBytes) / elapsed);
            lastSampleAt = now;
            lastSampleBytes = downloadedBytes;
          }
          const percent = Math.min(98, Math.round((doneCount / segments.length) * 98));
          this._updateTask(id, {
            downloadedBytes,
            percent,
            ...(speedBps ? { speedBps } : {}),
          });
          return;
        } catch (err) {
          if (attempt === 2 || controller.signal.aborted) throw err;
        }
      }
    };

    const workers = Array.from({ length: Math.min(5, segments.length) }, async () => {
      while (cursor < segments.length) {
        const idx = cursor;
        cursor += 1;
        await downloadOne(segments[idx]);
      }
    });
    await Promise.all(workers);

    const tsPath = this._uniqueFilePath(downloadDir, baseName, 'ts');
    const outStream = fs.createWriteStream(tsPath);
    for (const b of segBuffers) {
      if (b) outStream.write(b);
    }
    await new Promise((res, rej) => outStream.end((err) => (err ? rej(err) : res())));

    let finalPath = tsPath;
    if (this.ffmpegPath) {
      const mp4Path = this._uniqueFilePath(downloadDir, baseName, 'mp4');
      try {
        await new Promise((resolve, reject) => {
          execFile(
            this.ffmpegPath,
            ['-y', '-i', tsPath, '-c', 'copy', '-bsf:a', 'aac_adtstoasc', mp4Path],
            { windowsHide: true },
            (err) => (err ? reject(err) : resolve())
          );
        });
        fs.unlinkSync(tsPath);
        finalPath = mp4Path;
      } catch {
        // Fallback: keep valid .ts file if remux flags differ for a particular stream
        if (fs.existsSync(mp4Path)) {
          try {
            fs.unlinkSync(mp4Path);
          } catch {
            // ignore
          }
        }
      }
    }

    const statSize = fs.existsSync(finalPath) ? fs.statSync(finalPath).size : downloadedBytes;
    this._updateTask(
      id,
      {
        status: 'completed',
        percent: 100,
        downloadedBytes: statSize,
        totalBytes: statSize,
        speedBps: 0,
        filePath: finalPath,
      },
      true
    );
  }

  _uniqueFilePath(dir, baseName, ext) {
    let candidate = path.join(dir, `${baseName}.${ext}`);
    let i = 1;
    while (fs.existsSync(candidate) || fs.existsSync(`${candidate}.part`)) {
      candidate = path.join(dir, `${baseName} (${i}).${ext}`);
      i += 1;
    }
    return candidate;
  }
}

module.exports = { DownloadManager };
