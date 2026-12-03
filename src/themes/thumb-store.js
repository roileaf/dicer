// The page's theme thumbnails, shared by every thumbnailer that is handed the store (the theme
// browser, the dice bag): object URLs kept for the page's life, so a reopened browser fills at
// once, and their images kept across reloads in the Cache API, under a signature of Dicer's and
// every active module's version (an update draws them again). An object URL is revoked only when
// it is evicted, never when a thumbnailer is disposed. Lazy: lives in the theme-browser chunk.

const CACHE_NAME = 'dicer-thumbnails';
const MEMORY_CAP = 400;
const STORED_CAP = 1500;

/** A 53-bit string hash (cyrb53), as base 36. */
export function hashKey(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** Dicer's version and every active module's, as one short hash (a stored image's generation). */
export function versionSignature(game = globalThis.game) {
  const parts = [];
  try {
    parts.push(`dicer@${game?.modules?.get?.('dicer')?.version ?? '?'}`);
    for (const m of game?.modules ?? []) if (m?.active && m.id !== 'dicer') parts.push(`${m.id}@${m.version ?? '?'}`);
  } catch {
    /* no module list: Dicer's version alone */
  }
  return hashKey(parts.sort().join('|'));
}

/**
 * The Cache API as the store's disk: blobs under `<base>/<signature>/<hash>.png` (keys only, never
 * fetched). Null where the Cache API is missing (an insecure origin); every call swallows its errors.
 */
export function cacheApiDisk({ caches = globalThis.caches, base = globalThis.location?.origin } = {}) {
  if (typeof caches?.open !== 'function') return null;
  const root = `${base && base !== 'null' ? base : 'https://dicer.invalid'}/${CACHE_NAME}/`;
  let opened = null;
  const open = () => (opened ??= caches.open(CACHE_NAME).catch(() => null));
  return {
    async get(id) {
      try {
        const res = await (await open())?.match(root + id);
        return res ? await res.blob() : null;
      } catch {
        return null;
      }
    },
    async put(id, blob) {
      try {
        await (await open())?.put(root + id, new Response(blob, { headers: { 'content-type': 'image/png' } }));
      } catch {
        /* full or refused: the image stays in memory only */
      }
    },
    /** Deletes the images of other signatures, then the oldest past `cap`. */
    async prune(signature, cap = STORED_CAP) {
      try {
        const c = await open();
        if (!c) return;
        const keys = await c.keys();
        const mine = [];
        for (const req of keys) {
          const url = typeof req === 'string' ? req : req.url;
          if (url.startsWith(`${root}${signature}/`)) mine.push(req);
          else await c.delete(req);
        }
        for (const req of mine.slice(0, Math.max(0, mine.length - cap))) await c.delete(req);
      } catch {
        /* nothing pruned */
      }
    },
  };
}

/**
 * @param {object} [o]
 * @param {object|null} [o.disk] cacheApiDisk() or a stand-in ({get, put, prune}); null: memory only
 * @param {() => string} [o.signature] the stored images' generation (versionSignature)
 * @param {number} [o.cap] object URLs kept in memory (the least recently used is revoked)
 * @param {(cb: Function) => void} [o.later] when the stored images are pruned (once)
 */
export function createThumbStore({
  disk = cacheApiDisk(),
  signature = versionSignature,
  cap = MEMORY_CAP,
  later = (cb) => setTimeout(cb, 5000),
} = {}) {
  const urls = new Map(); // key -> object URL, least recently used first
  let sig = null;
  let pruned = false;
  const idOf = (key) => `${(sig ??= signature())}/${hashKey(key)}.png`;
  const keep = (key, url) => {
    urls.delete(key);
    urls.set(key, url);
    while (urls.size > cap) {
      const [old, oldUrl] = urls.entries().next().value;
      urls.delete(old);
      URL.revokeObjectURL(oldUrl);
    }
    return url;
  };
  const prune = () => {
    if (pruned || !disk) return;
    pruned = true;
    later(() => disk.prune(sig ?? signature()));
  };
  return {
    /** The object URL made for `key`, or undefined. */
    get(key) {
      const url = urls.get(key);
      if (url !== undefined) keep(key, url);
      return url;
    },
    /** Keeps the image of `key`: its object URL now, the blob on disk. */
    set(key, url, blob) {
      const prev = urls.get(key);
      if (prev && prev !== url) URL.revokeObjectURL(prev);
      keep(key, url);
      if (disk && blob) void disk.put(idOf(key), blob);
      prune();
      return url;
    },
    /** The stored image of `key` as an object URL (kept in memory from now on), or null. */
    async load(key) {
      if (!disk) return null;
      prune();
      const blob = await disk.get(idOf(key));
      if (!blob) return null;
      return urls.get(key) ?? keep(key, URL.createObjectURL(blob));
    },
    /** Revokes every URL (tests, a full reset). */
    clear() {
      for (const url of urls.values()) URL.revokeObjectURL(url);
      urls.clear();
    },
    get size() {
      return urls.size;
    },
  };
}

let shared = null;
/** The page's store, made on first use. */
export const thumbStore = () => (shared ??= createThumbStore());

/** Test seam: forgets the page's store (revoking its URLs). */
export function _resetThumbStore(next = null) {
  shared?.clear();
  shared = next;
}
