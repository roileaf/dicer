import { createThumbStore, cacheApiDisk, versionSignature, hashKey, thumbStore, _resetThumbStore } from '../../src/themes/thumb-store.js';

let urlN;
beforeEach(() => {
  urlN = 0;
  globalThis.URL.createObjectURL = vi.fn(() => `blob:s${++urlN}`);
  globalThis.URL.revokeObjectURL = vi.fn();
});

/** An in-memory Cache API: caches.open(name) -> {match, put, keys, delete}. */
function fakeCaches() {
  const store = new Map();
  const cache = {
    match: vi.fn(async (url) => (store.has(url) ? { blob: async () => store.get(url) } : undefined)),
    put: vi.fn(async (url, res) => store.set(url, res.__blob ?? (await res.blob()))),
    keys: vi.fn(async () => [...store.keys()].map((url) => ({ url }))),
    delete: vi.fn(async (req) => store.delete(typeof req === 'string' ? req : req.url)),
  };
  return { store, cache, caches: { open: vi.fn(async () => cache) } };
}

test('keeps URLs by key; the least recently used past the cap is revoked, nothing else', () => {
  const s = createThumbStore({ disk: null, cap: 2 });
  s.set('a', 'blob:a');
  s.set('b', 'blob:b');
  expect(s.get('a')).toBe('blob:a'); // a is now the most recent
  s.set('c', 'blob:c');
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:b');
  expect(s.get('b')).toBeUndefined();
  expect(s.get('a')).toBe('blob:a');
  expect(s.size).toBe(2);
});

test('a new URL for a key revokes the old one', () => {
  const s = createThumbStore({ disk: null });
  s.set('a', 'blob:1');
  s.set('a', 'blob:2');
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:1');
  expect(s.get('a')).toBe('blob:2');
});

test('blobs go to disk under the version signature; a later store (a reload) loads them back', async () => {
  const disk = { files: new Map(), get: vi.fn(async (id) => disk.files.get(id) ?? null), put: vi.fn(async (id, b) => disk.files.set(id, b)), prune: vi.fn() };
  const later = () => {};
  const a = createThumbStore({ disk, signature: () => 'v1', later });
  const blob = { png: 1 };
  a.set('look|d20', 'blob:x', blob);
  expect(disk.put).toHaveBeenCalledWith(`v1/${hashKey('look|d20')}.png`, blob);
  const b = createThumbStore({ disk, signature: () => 'v1', later });
  expect(b.get('look|d20')).toBeUndefined();
  const url = await b.load('look|d20');
  expect(url).toBe('blob:s1');
  expect(URL.createObjectURL).toHaveBeenCalledWith(blob);
  expect(b.get('look|d20')).toBe(url); // in memory from now on
  // another Dicer or module version: not found
  const c = createThumbStore({ disk, signature: () => 'v2', later });
  expect(await c.load('look|d20')).toBeNull();
});

test('stored images of other signatures are pruned once, a little later', async () => {
  const disk = { get: async () => null, put: async () => {}, prune: vi.fn() };
  let run;
  const s = createThumbStore({ disk, signature: () => 'v9', later: (cb) => (run = cb) });
  s.set('a', 'blob:a', {});
  s.set('b', 'blob:b', {});
  await s.load('c');
  run();
  expect(disk.prune).toHaveBeenCalledTimes(1);
  expect(disk.prune).toHaveBeenCalledWith('v9');
});

test('cacheApiDisk: put, get and prune through the Cache API; null without it', async () => {
  expect(cacheApiDisk({ caches: undefined })).toBeNull();
  const f = fakeCaches();
  const disk = cacheApiDisk({ caches: f.caches, base: 'http://localhost:30000' });
  const blob = new Blob(['png'], { type: 'image/png' });
  await disk.put('v1/abc.png', blob);
  expect(f.store.has('http://localhost:30000/dicer-thumbnails/v1/abc.png')).toBe(true);
  expect(await (await disk.get('v1/abc.png')).text()).toBe('png');
  expect(await disk.get('v1/nope.png')).toBeNull();
  await disk.put('v0/old.png', blob);
  await disk.put('v1/def.png', blob);
  await disk.put('v1/ghi.png', blob);
  await disk.prune('v1', 2);
  expect([...f.store.keys()].map((u) => u.split('/dicer-thumbnails/')[1])).toEqual(['v1/def.png', 'v1/ghi.png']);
  expect(f.caches.open).toHaveBeenCalledTimes(1);
});

test('cacheApiDisk swallows a refusing cache', async () => {
  const caches = { open: async () => ({ match: async () => { throw new Error('x'); }, put: async () => { throw new Error('quota'); } }) };
  const disk = cacheApiDisk({ caches });
  await expect(disk.put('v/a.png', new Blob([]))).resolves.toBeUndefined();
  await expect(disk.get('v/a.png')).resolves.toBeNull();
});

test('versionSignature: Dicer\'s version and every active module\'s', () => {
  const game = (mods) => ({ modules: Object.assign(mods, { get: (id) => mods.find((m) => m.id === id) }) });
  const base = [{ id: 'dicer', version: '1.5.11', active: true }, { id: 'irl-dice-packs', version: '2.0.0', active: true }, { id: 'off', version: '1', active: false }];
  const sig = versionSignature(game([...base]));
  expect(versionSignature(game([...base]))).toBe(sig);
  expect(versionSignature(game([{ ...base[0], version: '1.5.12' }, base[1], base[2]]))).not.toBe(sig);
  expect(versionSignature(game([base[0], { ...base[1], version: '2.0.1' }, base[2]]))).not.toBe(sig);
  expect(versionSignature(game([base[0], base[1], { ...base[2], version: '2' }]))).toBe(sig); // an inactive module's does not count
  expect(typeof versionSignature(undefined)).toBe('string');
});

test('thumbStore is one store for the page', () => {
  _resetThumbStore();
  expect(thumbStore()).toBe(thumbStore());
  _resetThumbStore();
});
