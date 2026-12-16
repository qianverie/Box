const { createHash } = require('node:crypto');
const media = row => row.mediaType || 'video';
function workId(row) {
  return row.workId || 'w1-' + createHash('sha256').update(media(row) + '\0' + row.key).digest('hex');
}

// Legacy keys stay readable. An explicit migration carries the original id across sources.
function identify(row, existing) {
  if (!['video', 'comic', 'novel'].includes(media(row)) || !row.key) return row;
  const prior = existing?.find(item => item.key === row.key && media(item) === media(row));
  return { ...row, workId: workId(prior || row) };
}

function sourceKey(type, item) {
  return (type === 'video' ? '' : type + '::') + item.sourceId + '::' + item.detailUrl;
}

module.exports = { identify, media, workId, sourceKey };
