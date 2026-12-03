// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { runProbe, rememberTier } from '../../src/render/gpu-probe.js';
import { parseAtlas } from '../../src/render/sdf-atlas.js';

const atlas = {
  ...parseAtlas(JSON.parse(readFileSync('assets/fonts/digits.json', 'utf8'))),
  texture: new THREE.Texture(),
};

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

function fakeGl({ timer = false } = {}) {
  const calls = [];
  const gl = {
    calls,
    RGBA: 1,
    UNSIGNED_BYTE: 2,
    QUERY_RESULT_AVAILABLE: 3,
    QUERY_RESULT: 4,
    getExtension: (n) =>
      timer && n === 'EXT_disjoint_timer_query_webgl2'
        ? { TIME_ELAPSED_EXT: 10, GPU_DISJOINT_EXT: 11 }
        : null,
    getParameter: () => false,
    finish: () => calls.push('finish'),
    readPixels: () => calls.push('readPixels'),
    createQuery: () => ({ id: calls.length }),
    beginQuery: () => calls.push('begin'),
    endQuery: () => calls.push('end'),
    deleteQuery: (q) => calls.push(['delete', q]),
    getQueryParameter: (q, p) => (p === 3 ? true : 1e6),
  };
  return gl;
}

function fakeRenderer(gl, render = () => {}) {
  return {
    getContext: () => gl,
    getRenderTarget: () => null,
    setRenderTarget: () => {},
    compileAsync: async () => {},
    render,
  };
}

test('a renderer whose getContext throws resolves to the medium fallback', async () => {
  const renderer = {
    getContext() {
      throw new Error('no gl');
    },
  };
  await expect(runProbe(renderer, { frames: 2, atlas: {} })).resolves.toEqual({
    msPerFrame: 16,
    gpu: 'unknown',
  });
});

test('wall-clock fallback reads pixels back inside every timed frame, before its end stamp', async () => {
  const gl = fakeGl();
  const order = [];
  vi.spyOn(performance, 'now').mockImplementation(() => {
    order.push('now');
    return order.length;
  });
  gl.readPixels = () => order.push('readPixels');
  const res = await runProbe(fakeRenderer(gl), { frames: 2, atlas });
  expect(res.gpu).toBe('unknown');
  const timed = order.slice(order.indexOf('now'));
  expect(timed).toEqual(['now', 'readPixels', 'now', 'now', 'readPixels', 'now']);
});

test('an open timer query is deleted when render throws', async () => {
  const gl = fakeGl({ timer: true });
  const renderer = fakeRenderer(gl, () => {
    if (gl.calls.at(-1) === 'begin') throw new Error('boom'); // first frame of the timed loop
  });
  const res = await runProbe(renderer, { frames: 3, atlas });
  expect(res).toEqual({ msPerFrame: 16, gpu: 'unknown' });
  expect(gl.calls.filter((c) => Array.isArray(c) && c[0] === 'delete').length).toBe(1);
  expect(gl.calls).toContain('end');
});

describe('render target binding and compile exits', () => {
  function trackingRenderer(gl, { compile } = {}) {
    const prev = { id: 'canvas-target' };
    const r = {
      current: prev,
      prev,
      bound: [],
      getContext: () => gl,
      getRenderTarget: () => r.current,
      setRenderTarget: (t) => {
        r.current = t;
      },
      compileAsync: vi.fn((...args) => {
        r.bound.push(['compile', r.current]);
        return compile ? compile(...args) : Promise.resolve();
      }),
      render: () => r.bound.push(['render', r.current]),
    };
    return r;
  }

  test('the probe target is bound only around the synchronous blocks, never across an await', async () => {
    const gl = fakeGl({ timer: true });
    let release;
    const r = trackingRenderer(gl, { compile: () => new Promise((res) => (release = res)) });
    let polls = 0;
    const atPoll = [];
    gl.getQueryParameter = (q, p) => {
      if (p === 3) {
        atPoll.push(r.current); // the timer poll runs between awaits
        return ++polls > 2;
      }
      return 1e6;
    };
    const pending = runProbe(r, { frames: 2, atlas });
    await Promise.resolve();
    expect(r.compileAsync).toHaveBeenCalledTimes(1);
    // compiled for the probe target (program params depend on it), then restored while pending
    expect(r.bound[0][1]).not.toBe(r.prev);
    expect(r.current).toBe(r.prev);
    release();
    const res = await pending;
    expect(res.msPerFrame).toBeGreaterThan(0);
    expect(r.bound.filter(([k]) => k === 'render').every(([, t]) => t !== r.prev)).toBe(true);
    expect(r.current).toBe(r.prev);
    expect(polls).toBeGreaterThan(2);
    expect(atPoll.every((t) => t === r.prev)).toBe(true);
  });

  test('a context lost during the compile falls back to medium and is not cached', async () => {
    const gl = fakeGl();
    const canvas = new EventTarget();
    const r = trackingRenderer(gl, { compile: () => new Promise(() => {}) });
    r.domElement = canvas;
    const pending = runProbe(r, { frames: 2, atlas });
    await Promise.resolve();
    canvas.dispatchEvent(new Event('webglcontextlost'));
    await expect(pending).resolves.toEqual({ msPerFrame: 16, gpu: 'unknown' });
    expect(localStorage.getItem('dicer.probe.v1')).toBeNull();
    expect(r.current).toBe(r.prev);
  });

  test('a compile that never finishes times out to the fallback, uncached', async () => {
    vi.useFakeTimers();
    try {
      const gl = fakeGl();
      const r = trackingRenderer(gl, { compile: () => new Promise(() => {}) });
      const pending = runProbe(r, { frames: 2, atlas, compileTimeoutMs: 300 });
      await vi.advanceTimersByTimeAsync(301);
      await expect(pending).resolves.toEqual({ msPerFrame: 16, gpu: 'unknown' });
      expect(localStorage.getItem('dicer.probe.v1')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('measurement: warm-up, medians and the timer cross-check', () => {
  /** gpuMs(i) / wallMs(i): the i-th rendered frame's GPU and wall time (warm-up frames included). */
  function rig({ timer = false, gpuMs = () => 1, wallMs = () => 1, disjoint = false } = {}) {
    let clock = 0;
    let renders = 0;
    let queries = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const gl = fakeGl({ timer });
    gl.createQuery = () => ({ frame: renders, n: queries++ });
    gl.getQueryParameter = (q, p) => (p === 3 ? true : gpuMs(q.frame) * 1e6);
    gl.getParameter = (p) => disjoint && p === 11 && queries > 0;
    const renderer = fakeRenderer(gl, () => {
      gl.calls.push('render');
      clock += wallMs(renders);
      renders++;
    });
    return { gl, renderer, renders: () => renders };
  }

  test('ten warm-up frames render after the compile, before the first timed frame', async () => {
    const { gl, renderer } = rig({ timer: true });
    await runProbe(renderer, { frames: 4, atlas });
    const before = gl.calls.slice(0, gl.calls.indexOf('begin'));
    expect(before.filter((c) => c === 'render').length).toBe(10);
    expect(gl.calls.filter((c) => c === 'begin').length).toBe(4);
  });

  test('the GPU figure is the median of the timed frames: one outlier does not move it', async () => {
    const { renderer } = rig({ timer: true, gpuMs: (i) => (i === 14 ? 40 : 3), wallMs: () => 4 });
    const res = await runProbe(renderer, { frames: 5, atlas });
    expect(res.msPerFrame).toBe(3);
  });

  test('the wall-clock figure is the median too', async () => {
    const { renderer } = rig({ wallMs: (i) => (i === 11 ? 267 : 5) });
    const res = await runProbe(renderer, { frames: 5, atlas });
    expect(res.msPerFrame).toBe(5);
  });

  test('a GPU timer reading over 1.5x the wall clock is not trusted: the wall clock wins', async () => {
    const { renderer } = rig({ timer: true, gpuMs: () => 20, wallMs: () => 6 });
    expect((await runProbe(renderer, { frames: 5, atlas })).msPerFrame).toBe(6);
  });

  test('a GPU timer at or under the wall clock is kept', async () => {
    const { renderer } = rig({ timer: true, gpuMs: () => 5, wallMs: () => 6 });
    expect((await runProbe(renderer, { frames: 5, atlas })).msPerFrame).toBe(5);
  });

  test('a disjoint timer falls back to the wall clock', async () => {
    const { renderer } = rig({ timer: true, gpuMs: () => 2, wallMs: () => 7, disjoint: true });
    expect((await runProbe(renderer, { frames: 5, atlas })).msPerFrame).toBe(7);
  });
});

describe('cache: keyed by GPU, browser and Dicer version; the median of three runs', () => {
  const KEY = 'dicer.probe.v2';
  function run(wall, version = '1.6.0') {
    let clock = 0;
    let renders = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const gl = fakeGl();
    const renderer = fakeRenderer(gl, () => {
      clock += wall;
      renders++;
    });
    return runProbe(renderer, { frames: 3, atlas, version }).then((res) => ({ res, renders }));
  }

  test('each run adds a sample until three; then the median is returned with no rendering', async () => {
    expect((await run(4)).res.msPerFrame).toBe(4);
    expect((await run(10)).res.msPerFrame).toBe(7);
    expect((await run(6)).res.msPerFrame).toBe(6);
    const cached = await run(50);
    expect(cached.renders).toBe(0);
    expect(cached.res.msPerFrame).toBe(6);
    const stored = JSON.parse(localStorage.getItem(KEY));
    expect(stored.samples).toEqual([4, 10, 6]);
    expect(stored.key).toContain('unknown');
    expect(stored.key).toContain(navigator.userAgent);
    expect(stored.key).toContain('1.6.0');
  });

  test('a new Dicer version measures again from scratch', async () => {
    await run(4);
    await run(4);
    await run(4);
    const fresh = await run(9, '1.6.1');
    expect(fresh.renders).toBeGreaterThan(0);
    expect(fresh.res.msPerFrame).toBe(9);
    expect(JSON.parse(localStorage.getItem(KEY)).samples).toEqual([9]);
  });

  test('the old dicer.probe.v1 reading is dropped, never read', async () => {
    localStorage.setItem('dicer.probe.v1', JSON.stringify({ unknown: { msPerFrame: 21 } }));
    expect((await run(5)).res.msPerFrame).toBe(5);
    expect(localStorage.getItem('dicer.probe.v1')).toBeNull();
  });

  test('rememberTier() stores a learned tier the next probe result carries, kept as samples are added', async () => {
    rememberTier('high'); // nothing measured yet: nothing to attach it to
    expect(localStorage.getItem(KEY)).toBeNull();
    expect((await run(20)).res.tier).toBeUndefined();
    rememberTier('high');
    expect((await run(20)).res.tier).toBe('high');
    expect((await run(20)).res.tier).toBe('high');
    expect((await run(20)).res).toEqual({ msPerFrame: 20, gpu: 'unknown', tier: 'high' });
  });

  test('rememberTier() with no entry yet starts one for this GPU and version: the probe still measures, and keeps the tier', async () => {
    rememberTier('high', { gl: fakeGl(), version: '1.6.0' });
    expect(JSON.parse(localStorage.getItem(KEY)).tier).toBe('high');
    expect((await run(20)).res).toEqual({ msPerFrame: 20, gpu: 'unknown', tier: 'high' });
    rememberTier('ultra', { gl: fakeGl(), version: '1.6.1' });
    expect((await run(20)).res.tier).toBeUndefined();
  });

  test('a new Dicer version forgets the learned tier', async () => {
    await run(20);
    rememberTier('ultra');
    expect((await run(20, '1.6.1')).res.tier).toBeUndefined();
  });
});

describe('idle start', () => {
  afterEach(() => delete globalThis.requestIdleCallback);

  test('a cache miss waits for an idle period before compiling', async () => {
    let fire;
    globalThis.requestIdleCallback = vi.fn((cb) => (fire = cb));
    const gl = fakeGl();
    const r = fakeRenderer(gl);
    r.compileAsync = vi.fn(async () => {});
    const pending = runProbe(r, { frames: 2, atlas });
    await Promise.resolve();
    await Promise.resolve();
    expect(globalThis.requestIdleCallback).toHaveBeenCalledWith(expect.any(Function), { timeout: expect.any(Number) });
    expect(r.compileAsync).not.toHaveBeenCalled();
    fire();
    await pending;
    expect(r.compileAsync).toHaveBeenCalledTimes(1);
  });

  test('a cache hit answers at once, with no idle wait', async () => {
    localStorage.setItem('dicer.probe.v2', JSON.stringify({ key: `unknown|${navigator.userAgent}|`, samples: [3, 3, 3] }));
    globalThis.requestIdleCallback = vi.fn();
    const res = await runProbe(fakeRenderer(fakeGl()), { frames: 2, atlas, version: '' });
    expect(res.msPerFrame).toBe(3);
    expect(globalThis.requestIdleCallback).not.toHaveBeenCalled();
  });
});
