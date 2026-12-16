const fs = require('node:fs/promises');
const { pipeline } = require('node:stream/promises');

// The number of pending *and completed but not yet written* parts must stay bounded.
// Refill only after the consumer has accepted the next part, even if part 0 is slow.
async function* orderedParts(parts, load, signal, limit = 5) {
  const stop = new AbortController();
  const group = AbortSignal.any([signal, stop.signal]);
  const queue = [];
  let cursor = 0;
  try {
    while (cursor < parts.length || queue.length) {
      group.throwIfAborted();
      while (cursor < parts.length && queue.length < limit) {
        const part = parts[cursor++];
        queue.push(Promise.resolve().then(() => load(part, group)).catch(error => {
          // Observe failures immediately, including those later in the queue.
          stop.abort(error);
        }));
      }
      const next = await queue.shift();
      group.throwIfAborted();
      yield next;
    }
  } finally {
    stop.abort();
    await Promise.allSettled(queue);
  }
}

// Exclusively create the staging file. A failed transfer never replaces a previous download.
async function writeDownload(filePath, source, signal) {
  signal.throwIfAborted();
  const partial = filePath + '.part';
  const file = await fs.open(partial, 'wx');
  try {
    await pipeline(source, file.createWriteStream(), {signal});
    signal.throwIfAborted();
    await fs.rename(partial, filePath);
  } catch (error) {
    await file.close().catch(() => {});
    await fs.unlink(partial).catch(() => {});
    throw error;
  }
}

module.exports = { orderedParts, writeDownload };
