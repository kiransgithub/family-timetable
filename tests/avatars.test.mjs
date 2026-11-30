import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AVATARS, cropSquare, defaultAvatar, moveCrop, prepareProfilePhoto, readProfileArt, saveProfileArt,
} from '../js/ui/avatars.js';

function memoryStorage() {
  const values = new Map();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}

test('empty profiles get a stable bundled character and no photo', () => {
  const storage = memoryStorage();
  const store = { mode: 'local' };
  const p = readProfileArt(store, 'test-member', storage);
  assert.equal(p.avatar, defaultAvatar('test-member'));
  assert.ok(Object.hasOwn(AVATARS, p.avatar));
  assert.equal(p.photo, null);
  assert.equal(Object.keys(AVATARS).length, 6);
});

test('photo and fallback persist separately by store and member; avatar replaces photo', () => {
  const storage = memoryStorage();
  const config = { owner: 'test', repo: 'private-test', branch: 'main', path: 'data.json' };
  const store = { mode: 'github', config };
  const art = { avatar: 'robot', photo: 'data:image/jpeg;base64,AAAA' };
  saveProfileArt(store, 'one', art, storage);
  assert.deepEqual(readProfileArt({ mode: 'github', config: { ...config, owner: 'TEST' } }, 'one', storage), art);
  assert.equal(readProfileArt(store, 'two', storage).photo, null);
  assert.equal(readProfileArt({ mode: 'local' }, 'one', storage).photo, null);
  assert.equal(readProfileArt({ mode: 'github', config: { ...config, repo: 'different' } }, 'one', storage).photo, null);
  saveProfileArt(store, 'one', { avatar: 'fox', photo: null }, storage);
  assert.deepEqual(readProfileArt(store, 'one', storage), { avatar: 'fox', photo: null });
});

test('remote URLs, SVGs, oversized data, invalid IDs and storage failures do not silently save', () => {
  const store = { mode: 'local' };
  const storage = memoryStorage();
  for (const photo of ['https://example.com/photo.jpg', 'data:image/svg+xml;base64,aaaa', 'data:image/jpeg;base64,' + 'A'.repeat(200000)]) {
    assert.throws(() => saveProfileArt(store, 'sample', { avatar: 'fox', photo }, storage), /valid/);
  }
  assert.throws(() => saveProfileArt(store, 'sample', { avatar: '__proto__' }, storage), /valid/);
  assert.throws(() => saveProfileArt(store, 'sample', { avatar: 'fox' }, {
    setItem: () => { throw new Error('full'); },
  }), /full/);
  assert.equal(readProfileArt(store, 'sample', { getItem: () => 'not json' }).photo, null);
});

test('photo preparation rejects unsupported or oversized files and centers crops', async () => {
  await assert.rejects(prepareProfilePhoto({ type: 'image/svg+xml', size: 10 }), /JPEG/);
  await assert.rejects(prepareProfilePhoto({ type: 'image/png', size: 21 * 1024 * 1024 }), /20 MB/);
  assert.deepEqual(cropSquare(1920, 1080), [420, 0, 1080, 1080]);
  assert.deepEqual(cropSquare(1080, 1920), [0, 420, 1080, 1080]);
  assert.deepEqual(cropSquare(256, 256), [0, 0, 256, 256]);
});

test('zoom and drag isolate an off-center face and always keep the crop inside the source', () => {
  const crop = moveCrop(1200, 600, { zoom: 1, x: .5, y: .5 }, -90, 60, 240, 3);
  assert.deepEqual(cropSquare(1200, 600, crop), [575, 150, 200, 200]);
  const corner = moveCrop(1200, 600, crop, -1e6, 1e6, 240, 30);
  assert.deepEqual(cropSquare(1200, 600, corner), [1100, 0, 100, 100]);
  const portrait = moveCrop(600, 1200, { zoom: 1, x: .5, y: .5 }, 0, -1e6, 240, 2);
  assert.deepEqual(cropSquare(600, 1200, portrait), [150, 900, 300, 300]);
});
