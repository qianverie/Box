const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { orderedParts, writeDownload } = require('./downloadStream.cjs');
const { buildZipBuffer, buildEpubBuffer, fetchNovelChapterContent } = require('./novelEngine.cjs');
const { fetchComicPages } = require('./comicEngine.cjs');

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function sanitizeFileName(name) {
  return String(name || 'video')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
}

// Reject obvious site error pages, including HTML served as a media type.
// Some legitimate CDNs use a generic MIME type, so no strict allow-list here.
function checkMedia(prefix, contentType) {
  if (!prefix.length) throw Error('下载内容为空，请检查来源');
  const type = (contentType || '').split(';')[0].trim().toLowerCase();
  const text = prefix.subarray(0,512).toString('utf8').trimStart();
  if (['text/html','application/xhtml+xml','application/json','application/problem+json'].includes(type) ||
      /^(?:<!doctype\s+html|<(?:html|head|body|script|title|form|div|h1)\b|\{\s*"[^"]+"\s*:)/i.test(text)) {
    throw Error('来源返回了网页或错误信息，未保存为媒体文件');
  }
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
    this.pending = new Set();
    this.closing = false;
    this.tasks = this.store.getDownloads().map((t) =>
      t.status === 'downloading' || t.status === 'resolving'
        ? { ...t, status: 'failed', error: '应用重启导致任务中断' }
        : t
    );
    this.store.saveDownloads(this.tasks);
    this._lastEmitAt = 0;
    this._lastSaveAt = 0;
  }

  list() {
    return this.tasks;
  }

  _persistAndNotify(force = false) {
    const now = Date.now();
    // Byte progress is volatile. Always checkpoint creation, state changes and removals.
    if (force || now - this._lastSaveAt >= 1000) {
      this._lastSaveAt = now;
      try {
        if (fs.existsSync(this.store.dataDir)) this.store.saveDownloads(this.tasks);
      } catch (error) {
        console.warn('无法保存下载进度', error.message);
      }
    }
    if (force || now - this._lastEmitAt > 350) {
      this._lastEmitAt = now;
      this.onProgressBroadcast(this.tasks);
    }
  }

  _updateTask(id, patch, forceBroadcast = false) {
    const task = this.tasks.find(t => t.id === id);
    if (!task || ['completed', 'cancelled', 'failed'].includes(task.status)) return;
    Object.assign(task, patch);
    this._persistAndNotify(forceBroadcast || !!patch.status);
  }

  async shutdown() {
    this.closing = true;
    for (const controller of this.activeControllers.values()) controller.abort();
    await Promise.allSettled([...this.pending]);
  }

  _createAndRunTask(taskFields, runner) {
    if (this.closing) throw new Error('正在退出，无法启动下载');
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const task = {
      id,
      status: 'resolving',
      percent: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      speedBps: 0,
      filePath: '',
      error: '',
      createdAt: Date.now(),
      ...taskFields,
    };

    this.tasks = [task, ...this.tasks];
    this._persistAndNotify(true);

    const controller = new AbortController();
    this.activeControllers.set(id, controller);

    const job = Promise.resolve()
      .then(() => {
        controller.signal.throwIfAborted();
        return runner(id, controller);
      })
      .catch((err) => {
        if (controller.signal.aborted) {
          this._updateTask(id, { status: 'cancelled', speedBps: 0 }, true);
        } else {
          this._updateTask(id, { status: 'failed', error: err.message, speedBps: 0 }, true);
        }
      })
      .finally(() => {
        this.activeControllers.delete(id);
        this.pending.delete(job);
      });
    this.pending.add(job);

    return task;
  }

  async enqueue({ animeTitle, episode, source, streamInfo }) {
    const downloadDir = this.store.getSettings().downloadDir;
    fs.mkdirSync(downloadDir, { recursive: true });
    const baseName = sanitizeFileName(`${animeTitle} - ${episode.name}`);
    return this._createAndRunTask(
      {
        mediaType: 'video',
        animeTitle,
        episodeName: episode.name,
        sourceName: source?.title || source?.name || '',
        category: source?.category || 'anime',
      },
      (id, controller) =>
        this._runDownload(id, baseName, downloadDir, episode, source, streamInfo, controller)
    );
  }

  async enqueueComicChapter({ comicTitle, chapter, source, format = 'cbz' }) {
    const downloadDir = path.join(this.store.getSettings().downloadDir, 'Comics');
    fs.mkdirSync(downloadDir, { recursive: true });
    const baseName = sanitizeFileName(`${comicTitle} - ${chapter.name}`);

    return this._createAndRunTask(
      {
        mediaType: 'comic',
        animeTitle: comicTitle,
        episodeName: chapter.name,
        sourceName: source?.name || '',
        category: source?.category || 'comic',
      },
      async (id, controller) => {
        const res = await fetchComicPages(source, chapter, this.streamProxy);
        const rawUrls = res?.rawUrls || [];
        if (res?.ok === false || !rawUrls.length || (res.expectedPages != null && rawUrls.length !== res.expectedPages)) {
          throw new Error(res?.errorReason || '未获取到完整的漫画章节图片，请重试');
        }
        if (controller.signal.aborted) throw new Error('已取消');

        this._updateTask(id, { status: 'downloading' }, true);
        const referer = res.referer || source.baseURL || '';
        const headers = this._buildHeaders(referer, DEFAULT_UA);
        const files = new Array(rawUrls.length);
        let completed = 0;
        let downloadedBytes = 0;

        const fetchPage = async ({url,index}, signal) => {
          const resp = await fetch(url, { headers, signal });
          if (!resp.ok) throw new Error('第 ' + (index + 1) + ' 页下载失败 (' + resp.status + ')');
          const data = Buffer.from(await resp.arrayBuffer());
          const ct = resp.headers.get('content-type') || '';
          checkMedia(data,ct);
          const ext = ct.includes('webp') ? 'webp' : ct.includes('png') ? 'png' : 'jpg';
          return { name: String(index + 1).padStart(4,'0') + '.' + ext, data };
        };
        const parts = rawUrls.map((url,index) => ({url,index}));
        for await (const file of orderedParts(parts, fetchPage, controller.signal, 4)) {
          files[completed++] = file;
          downloadedBytes += file.data.length;
          this._updateTask(id, { percent:Math.round(completed / rawUrls.length * 98), downloadedBytes });
        }
        controller.signal.throwIfAborted();

        let finalPath = '';
        if (format === 'folder') {
          let suffix = 1;
          finalPath = path.join(downloadDir, baseName);
          while (fs.existsSync(finalPath)) finalPath = path.join(downloadDir, baseName + ' (' + suffix++ + ')');
          fs.mkdirSync(finalPath);
          for (const f of files) {
            fs.writeFileSync(path.join(finalPath, f.name), f.data);
          }
        } else {
          finalPath = this._uniqueFilePath(downloadDir, baseName, 'cbz');
          const zipBuf = buildZipBuffer(files.map((f) => ({ ...f, storeOnly: true })));
          fs.writeFileSync(finalPath, zipBuf);
        }

        this._updateTask(
          id,
          {
            status: 'completed',
            percent: 100,
            downloadedBytes,
            totalBytes: downloadedBytes,
            speedBps: 0,
            filePath: finalPath,
          },
          true
        );
      }
    );
  }

  async enqueueNovelExport({ novelTitle, author, chapters, source, format = 'epub' }) {
    const downloadDir = path.join(this.store.getSettings().downloadDir, 'Novels');
    fs.mkdirSync(downloadDir, { recursive: true });
    const baseName = sanitizeFileName(novelTitle);

    return this._createAndRunTask(
      {
        mediaType: 'novel',
        animeTitle: novelTitle,
        episodeName: `${chapters.length} 章 (${format.toUpperCase()})`,
        sourceName: source?.name || '',
        category: source?.category || 'novel',
      },
      async (id, controller) => {
        if (!chapters?.length) throw new Error('章节列表为空');
        this._updateTask(id, { status: 'downloading' }, true);

        const failed = [];
        const loaded = new Array(chapters.length);
        let done = 0;
        let downloadedBytes = 0;
        let cursor = 0;
        const workers = Array.from({ length: Math.min(4, chapters.length) }, async () => {
          while (cursor < chapters.length) {
            if (controller.signal.aborted) throw new Error('已取消');
            const idx = cursor++;
            const ch = chapters[idx];
            try {
              const res = await fetchNovelChapterContent(source, ch);
              if (res?.ok === false || !res?.text?.trim()) throw Error('正文为空');
              const text = res.text;
              loaded[idx] = { title: ch.name, text };
              downloadedBytes += Buffer.byteLength(text, 'utf8');
            } catch {
              failed.push(ch.name || '第' + (idx + 1) + '章');
            }
            done += 1;
            this._updateTask(id, {
              percent: Math.round((done / chapters.length) * 98),
              downloadedBytes,
            });
          }
        });
        await Promise.all(workers);
        controller.signal.throwIfAborted();

        if (failed.length) {
          throw Error(failed.length + '/' + chapters.length + ' 章加载失败，未导出。请重试或换源（' +
            failed.slice(0, 3).join('、') + (failed.length > 3 ? '等' : '') + '）');
        }
        const ext = format === 'txt' ? 'txt' : 'epub';
        const finalPath = this._uniqueFilePath(downloadDir, baseName, ext);
        if (ext === 'txt') {
          const fullText = `${novelTitle}\n作者：${author || '未知'}\n\n${loaded
            .map((c) => `${c.title}\n\n${c.text}\n`)
            .join('\n----------------------------------------\n\n')}`;
          fs.writeFileSync(finalPath, fullText, 'utf8');
        } else {
          const epubBuf = buildEpubBuffer({ title: novelTitle, author, chapters: loaded });
          fs.writeFileSync(finalPath, epubBuf);
        }

        const size = fs.statSync(finalPath).size;
        this._updateTask(
          id,
          {
            status: 'completed',
            percent: 100,
            downloadedBytes: size,
            totalBytes: size,
            speedBps: 0,
            filePath: finalPath,
          },
          true
        );
      }
    );
  }

  cancel(id) {
    const ctrl = this.activeControllers.get(id);
    ctrl?.abort();
    this._updateTask(id, { status: 'cancelled', speedBps: 0 }, true);
    return this.tasks;
  }

  remove(id, deleteFile = false) {
    this.cancel(id);
    const target = this.tasks.find((t) => t.id === id);
    if (deleteFile && target?.filePath && fs.existsSync(target.filePath)) {
      try {
        fs.rmSync(target.filePath, { recursive: true, force: true });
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
      const { resolveEpisodeStream } = require('./sniffer.cjs');
      stream = await resolveEpisodeStream({
        owner:id, signal:controller.signal,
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

    const extMatch = url.match(/\.(mp4|flv|webm|mkv)(\?|$)/i);
    const ext = extMatch ? extMatch[1].toLowerCase() : 'mp4';
    const outPath = this._uniqueFilePath(downloadDir, baseName, ext);
    const size = await this._writeResponse(id, resp, outPath, controller.signal);
    this._updateTask(id, {
      status: 'completed', percent: 100, downloadedBytes: size, totalBytes: size,
      speedBps: 0, filePath: outPath,
    }, true);
  }

  async _writeResponse(id, response, path, signal) {
    const totalBytes = Number(response.headers.get('content-length')) || 0;
    let bytes = 0;
    let lastTime = Date.now();
    let lastBytes = 0;
    const report = () => {
      const now = Date.now();
      const elapsed = now - lastTime;
      if (elapsed < 500) return;
      this._updateTask(id, {
        downloadedBytes:bytes, totalBytes,
        percent:totalBytes ? Math.min(99, Math.round(bytes / totalBytes * 100)) : 0,
        speedBps:Math.round((bytes - lastBytes) * 1000 / elapsed),
      });
      lastTime = now;
      lastBytes = bytes;
    };
    await writeDownload(path, async function* () {
      const prefix = Buffer.alloc(512);
      const type = response.headers.get('content-type');
      for await (const chunk of response.body) {
        if (bytes < prefix.length) {
          prefix.set(chunk.subarray(0, prefix.length - bytes), bytes);
          if (bytes + chunk.byteLength >= prefix.length) checkMedia(prefix, type);
        }
        bytes += chunk.byteLength;
        report();
        yield chunk;
      }
      if (bytes < prefix.length) checkMedia(prefix.subarray(0, bytes), type);
    }, signal);
    return bytes;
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
          if (!keyResp.ok) throw Error('分片信息加载失败，未保存文件');
          currentKey = {
            keyBuf: Buffer.from(await keyResp.arrayBuffer()),
            ivBuf: ivHex ? Buffer.from(ivHex.padStart(32, '0'), 'hex') : null,
          };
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

    let doneCount = 0;
    let downloadedBytes = 0;
    let lastSampleAt = Date.now();
    let lastSampleBytes = 0;

    const downloadOne = async (seg, signal) => {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        signal.throwIfAborted();
        try {
          const r = await fetch(seg.url, { headers, signal });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          let buf = Buffer.from(await r.arrayBuffer());
          checkMedia(buf, r.headers.get('content-type'));
          if (seg.key?.keyBuf) {
            let iv = seg.key.ivBuf;
            if (!iv) {
              iv = Buffer.alloc(16, 0);
              iv.writeUInt32BE(seg.seq, 12);
            }
            const decipher = crypto.createDecipheriv('aes-128-cbc', seg.key.keyBuf, iv);
            buf = Buffer.concat([decipher.update(buf), decipher.final()]);
          }
          signal.throwIfAborted();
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
          return buf;
        } catch (err) {
          if (attempt === 2 || signal.aborted) throw err;
        }
      }
    };

    const tsPath = this._uniqueFilePath(downloadDir, baseName, 'ts');
    await writeDownload(tsPath, ({signal}) => orderedParts(segments, downloadOne, signal), controller.signal);

    let finalPath = tsPath;
    if (this.ffmpegPath) {
      const mp4Path = this._uniqueFilePath(downloadDir, baseName, 'mp4');
      try {
        await new Promise((resolve, reject) => {
          execFile(
            this.ffmpegPath,
            ['-y', '-i', tsPath, '-c', 'copy', '-bsf:a', 'aac_adtstoasc', mp4Path],
            { windowsHide: true, signal:controller.signal },
            (err) => (err ? reject(err) : resolve())
          );
        });
        controller.signal.throwIfAborted();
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

    if (controller.signal.aborted) {
      await fs.promises.unlink(tsPath).catch(() => {});
      controller.signal.throwIfAborted();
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
