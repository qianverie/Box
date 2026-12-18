const { songId } = require('./neteaseMedia.cjs');
const { neteaseId, requireId, neteaseRequest, wrapImg } = require('./musicNetease.cjs');

const text = value => typeof value === 'string' ? value.trim() : '';
const count = value => Number.isSafeInteger(Number(value)) && value > 0 ? Number(value) : 0;
const validCursor = (value, hot) => (hot ? /^normalHot#\d{1,16}$/ : /^\d{1,16}$/).test(value);

function commentItem(raw, proxy) {
  const content = text(raw.content) || (raw.contentPicUrl ? '[图片]' :
    raw.voiceNosKey ? '[语音]' : raw.expressionUrl ? '[表情]' : '');
  const id = neteaseId(raw.commentId);
  if (!id || !content) return null;
  return {
    id, content, nickname:text(raw.user?.nickname) || '网易云用户',
    avatar:wrapImg(raw.user?.avatarUrl, proxy),
    time:count(raw.time), likes:count(raw.likedCount),
    replies:count(raw.showFloorComment?.replyCount ?? raw.replyCount),
    replyTo:text(raw.beReplied?.[0]?.user?.nickname),
  };
}

// Comments are public metadata. Never attach a login or return the full user,
// location, embedded URLs, links or other action data from the server.
async function fetchMusicComments(params, proxy) {
  const {sort = 'hot', parentId, offset = 0, limit = 20, cursor} = params || {};
  const id = songId(params);
  if (!id || params.requiresSearch) throw Error('只有有效的网易云歌曲可以查看评论');
  if (!['hot','new','replies'].includes(sort)) throw Error('请选择评论类型');
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw Error('评论分页参数无效');
  }

  const hot = sort === 'hot', floor = sort === 'replies';
  const threadId = 'R_SO_4_' + id;
  const parent = floor ? requireId(parentId, '评论') : '';
  if (cursor != null && !['string','number'].includes(typeof cursor)) throw Error('评论分页位置无效');
  // Hot rankings can move between requests. Keep at most two pages of public
  // comment IDs locally. Only the provider's cursor goes into the next request.
  const local = cursor == null ? '' : String(cursor);
  if (local.length > 1800) throw Error('评论分页位置无效');
  const [token, history, extra] = local.split('|');
  const previous = history ? history.split(',') : [];
  if (extra !== undefined || (history !== undefined && (!hot || !token || !history)) ||
      previous.length > 100 || previous.some(value => !neteaseId(value)) ||
      (token && !validCursor(token, hot)) ||
      (!hot && offset > 0 && !token)) throw Error('评论分页位置已失效，请刷新');
  const start = token || (hot ? 'normalHot#' + offset : floor ? '-1' : '0');
  const position = hot ? Number(start.slice('normalHot#'.length)) : offset;
  const response = floor
    ? await neteaseRequest('/weapi/resource/comment/floor/get', {
        threadId, parentCommentId:Number(parent), time:Number(start), limit,
      }, '')
    : await neteaseRequest('/weapi/v2/resource/comments', {
        threadId, pageNo:Math.ceil(position / limit) + 1, showInner:true, pageSize:limit,
        sortType:hot ? 2 : 3, cursor:start,
      }, '');
  const data = response.data;
  if (!Array.isArray(data?.comments) ||
      (floor && data.ownerComment?.commentId && neteaseId(data.ownerComment.commentId) !== parent) ||
      (!floor && data.sortType != null && Number(data.sortType) !== (hot ? 2 : 3))) {
    throw Error('暂时无法核对网易云评论，请稍后重试');
  }

  const comments = new Map();
  const seen = new Set(previous);
  for (const raw of data.comments) {
    if (!raw || (raw.threadId && raw.threadId !== threadId) ||
        (floor && raw.parentCommentId && neteaseId(raw.parentCommentId) !== parent)) continue;
    const item = commentItem(raw, proxy);
    if (item && !seen.has(item.id)) {
      comments.set(item.id, item);
      seen.add(item.id);
    }
  }
  const pageSize = data.comments.length;
  const total = data.totalCount == null ? offset + pageSize : count(data.totalCount);
  const fallback = hot ? 'normalHot#' + (position + pageSize) : data.comments.at(-1)?.time;
  const next = String((floor ? data.time : data.cursor) ?? fallback ?? '');
  const more = Boolean(data.hasMore ?? (offset + pageSize < total)) &&
    comments.size > 0 && next !== start && validCursor(next, hot);
  const continuation = hot ? next + '|' + [...seen].slice(-2 * limit).join(',') : next;
  return {items:[...comments.values()], total, more, cursor:more ? continuation : ''};
}

module.exports = {fetchMusicComments};
