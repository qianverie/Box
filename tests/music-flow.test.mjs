import test from 'node:test';
import assert from 'node:assert/strict';
import { asTrack, trackKey, indexLibrary, artwork } from '../src/modules/music/flow/library.mjs';
import { createTransport } from '../src/modules/music/transport.mjs';
import { dialRadius, findPositions, shelfGrid } from '../src/modules/music/flow/browse.mjs';

test('the shelf fits nineteen playlists, keeping room for names on narrow windows', () => {
  assert.deepEqual(shelfGrid(1280, 345, 19), { columns: 4, capacity: 5 });
  assert.deepEqual(shelfGrid(930, 324, 19), { columns: 3, capacity: 7 });
  assert.deepEqual(shelfGrid(680, 199, 19), { columns: 3, capacity: 4 });
  assert.equal(shelfGrid(1650, 500, 25).columns, 5);
});

test('the moving dial can show nine or seven distinct covers and never repeats short lists', () => {
  for (const [width, count, size] of [[1420, 210, 9], [1300, 100, 7], [1550, 8, 7], [870, 20, 5], [1440, 6, 5]]) {
    assert.equal(2 * dialRadius(width, count) + 1, size);
  }
});

test('scoped find returns original song positions for names, credits and 1-based jumps', () => {
  const songs = Array.from({ length: 1058 }, (_, i) => ({ title: '曲目 ' + (i + 1) }));
  songs[119] = songs[765] = { title: 'Color Your Night', artist: 'Lotus Juice', album: '夜曲' };
  assert.deepEqual(findPositions(songs, '夜曲 LOTUS'), [119, 765]);
  assert.deepEqual(findPositions(songs, 'Color your'), [119, 765]);
  assert.deepEqual(findPositions(songs, '＃１２０'), [119]);
  assert.deepEqual(findPositions(songs, '#1058'), [1057]);
  for (const value of ['#0', '#1059', 'no match']) assert.deepEqual(findPositions(songs, value), []);
});

test('the mounted player receives the current snapshot and stops receiving it on exit', () => {
  const port = createTransport();
  const received = [];
  port.publish({ id: '1', time: 10 });
  const stop = port.subscribe((s) => received.push(s.time));
  port.publish({ id: '1', time: 11 });
  stop();
  port.publish({ id: '1', time: 12 });
  assert.deepEqual(received, [10, 11]);
  assert.equal(port.snapshot().time, 12);
});

test('a replaced audio owner is not disconnected by a stale cleanup', () => {
  const owner = createTransport();
  const commands = [];
  const old = owner.bind(() => assert.fail('replaced handler'));
  const stop = owner.bind((a, v) => commands.push([a, v]));
  old();
  const remote = createTransport((msg) => owner.dispatch(msg.action, msg.value));
  remote.bind(() => assert.fail('the popup cannot own playback'));
  remote.dispatch('seek', 12.25);
  remote.dispatch('toggle');
  stop();
  remote.dispatch('prev');
  assert.deepEqual(commands, [
    ['seek', 12.25],
    ['toggle', undefined],
  ]);
});

test('the shelf uses canonical keys, fills restored cover gaps and keeps distinct songs with the same name', () => {
  const raw = {
    id: '123',
    title: 'Same title',
    artist: 'Artist',
    album: 'A',
    sourceId: 'netease-web',
    durationSec: 92,
  };
  const url = 'https://p1.music.126.net/example.jpg';
  const art = asTrack({ ...raw, cover: url });
  const restored = asTrack(raw);
  const other = asTrack({ ...raw, id: '456', cover: url });
  const { songs, albums } = indexLibrary([{ tracks: [art, other] }], [art], [restored]);
  assert.equal(songs.get(trackKey(restored)).art, url);
  assert.equal(songs.size, 2);
  assert.equal(albums.length, 1);
  assert.deepEqual(
    albums[0].tracks.map((t) => t.id),
    ['123', '456'],
  );
  assert.equal(restored.raw, raw);
  assert.equal(restored.dur, 92);
  assert.equal(raw.cover, undefined);
  const old = asTrack({ ...raw, key: 'music::old::123', requiresSearch: true });
  assert.equal(trackKey(old), 'music::old::123');
  assert.equal(old.raw.requiresSearch, true);
});

test('artwork can only use the music image endpoint or NetEase hosts', () => {
  for (const src of [
    'file:///x',
    'data:image/png,x',
    'https://other.invalid/x',
    'http://127.0.0.1:1234/proxy-audio',
    'https://example.music.126.net@other.invalid',
  ])
    assert.equal(artwork(src), '');
  const url = 'http://127.0.0.1:21010/proxy-image?url=https%3A%2F%2Fp1.music.126.net%2Fcover.jpg';
  assert.equal(artwork(url), url);
  assert.deepEqual(indexLibrary([], [], []).albums, []);
});
