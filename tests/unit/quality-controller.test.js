import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { createQualityController } from '../../src/render/quality-controller.js';
import { TIERS, flagsFor } from '../../src/render/quality.js';
import { createDiceMaterial } from '../../src/render/dice-material.js';
import { parseAtlas } from '../../src/render/sdf-atlas.js';
import { getShape, labelFor } from '../../src/core/dice-shapes.js';
import { LOOKS } from '../../src/look/looks.js';

function fakeRenderer() {
  const r = {
    glRenderer: { isFake: true },
    applyTier: vi.fn(),
    frameCbs: [],
    shaderCbs: [],
    onFrameTime: (cb) => r.frameCbs.push(cb),
    onShaderError: (cb) => r.shaderCbs.push(cb),
    frames(n, ms, sample) {
      for (let i = 0; i < n; i++) for (const cb of r.frameCbs) cb(ms, sample);
    },
    shaderError() {
      for (const cb of r.shaderCbs) cb({ log: 'boom' });
    },
  };
  return r;
}

function setupBase({ ms = 2, settings = {}, ...opts } = {}) {
  const values = {
    quality: 'auto',
    qualityCap: 'ultra',
    interiors: true,
    engraving: true,
    glow: true,
    ...settings,
  };
  const renderer = fakeRenderer();
  const probe = vi.fn(async () => ({ msPerFrame: ms, gpu: 'test' }));
  const notify = vi.fn();
  const localize = vi.fn((k) => `L:${k}`);
  const atlas = { id: 'atlas' };
  const remember = vi.fn();
  const qc = createQualityController({
    renderer,
    getSetting: (k) => values[k],
    probe,
    notify,
    localize,
    atlas,
    remember,
    ...opts,
  });
  return { qc, renderer, probe, notify, localize, values, atlas, remember };
}

const setup = setupBase;
const lastTier = (renderer) => renderer.applyTier.mock.calls.at(-1)[0];
/** Enough frames over budget to trigger one drop: 10 grace + a 30-frame streak. */
const DROP_FRAMES = 45;
/** The GPU judge: 10 grace + a 60-frame p95 window. */
const GPU_DROP_FRAMES = 70;
const flushMicrotasks = () => new Promise((r) => setTimeout(r, 0));

test('before the probe finishes, auto uses the medium tier and its flags', () => {
  const { qc, renderer } = setup();
  expect(qc.tier).toBe('medium');
  expect(qc.config).toBe(TIERS.medium);
  expect(lastTier(renderer)).toBe(TIERS.medium);
  expect(qc.flags().interiorSteps).toBe(TIERS.medium.interiorSteps);
});

test('the probe runs once against the WebGLRenderer, and its tier honours the world cap', async () => {
  const { qc, renderer, probe, atlas } = setup({ ms: 2, settings: { qualityCap: 'high' } });
  await qc.ready;
  expect(probe).toHaveBeenCalledTimes(1);
  expect(probe).toHaveBeenCalledWith(renderer.glRenderer, expect.objectContaining({ atlas }));
  expect(qc.tier).toBe('high');
  expect(lastTier(renderer)).toBe(TIERS.high);
  qc.refresh();
  expect(probe).toHaveBeenCalledTimes(1);
});

test('an explicit client choice is still capped by the world cap', async () => {
  const { qc } = setup({ ms: 30, settings: { quality: 'ultra', qualityCap: 'medium' } });
  await qc.ready;
  expect(qc.tier).toBe('medium');
});

test('refresh() after a settings change applies the new tier and calls onChange', async () => {
  const { qc, renderer, values } = setup({ ms: 2 });
  await qc.ready;
  expect(qc.tier).toBe('ultra');
  const cb = vi.fn();
  qc.onChange(cb);
  values.qualityCap = 'low';
  qc.refresh();
  expect(qc.tier).toBe('low');
  expect(lastTier(renderer)).toBe(TIERS.low);
  expect(cb).toHaveBeenCalledWith(expect.objectContaining({ tier: 'low', reason: 'settings' }));
  cb.mockClear();
  qc.refresh(); // no change, no callback
  expect(cb).not.toHaveBeenCalled();
});

test('an adaptive drop re-applies the lower tier and notifies once; a second drop does not notify again', async () => {
  const { qc, renderer, notify } = setup({ ms: 5 }); // high
  await qc.ready;
  expect(qc.tier).toBe('high');
  const cb = vi.fn();
  qc.onChange(cb);
  renderer.frames(DROP_FRAMES, 100);
  expect(qc.tier).toBe('medium');
  expect(lastTier(renderer)).toBe(TIERS.medium);
  expect(cb).toHaveBeenCalledWith(expect.objectContaining({ tier: 'medium', reason: 'drop' }));
  expect(notify).toHaveBeenCalledTimes(1);
  expect(notify).toHaveBeenCalledWith('L:DICER.Quality.Dropped');

  renderer.frames(DROP_FRAMES, 100);
  expect(qc.tier).toBe('low');
  expect(cb).toHaveBeenCalledTimes(2);
  expect(notify).toHaveBeenCalledTimes(1);
});

// P9-R8: the benchmark reports why a session dropped.
test('drops logs each adaptive drop: when, from and to, and the judge numbers', async () => {
  let t = 1000;
  const { qc, renderer } = setup({ ms: 5, now: () => t }); // high
  await qc.ready;
  expect(qc.drops).toEqual([]);
  renderer.frames(DROP_FRAMES, 100);
  t = 2500;
  renderer.frames(DROP_FRAMES, 100);
  expect(qc.drops).toEqual([
    expect.objectContaining({ at: 1000, from: 'high', to: 'medium', path: 'ema' }),
    expect.objectContaining({ at: 2500, from: 'medium', to: 'low', path: 'ema' }),
  ]);
  qc.drops.length = 0; // a copy: callers cannot clear the log
  expect(qc.drops).toHaveLength(2);
});

describe('P2-R11: adaptive ceiling and shader-forced low', () => {
  test('auto→high, a drop → medium; the user then picks medium → medium, ultra → ultra', async () => {
    const { qc, renderer, values } = setup({ ms: 5 });
    await qc.ready;
    expect(qc.tier).toBe('high');
    renderer.frames(DROP_FRAMES, 100);
    expect(qc.tier).toBe('medium');
    values.quality = 'medium';
    qc.refresh('quality');
    expect(qc.tier).toBe('medium'); // a ceiling, not a count subtracted from the choice
    values.quality = 'ultra';
    qc.refresh('quality');
    expect(qc.tier).toBe('ultra');
    expect(lastTier(renderer)).toBe(TIERS.ultra);
  });

  test('the drop is a ceiling under the base tier, not a subtraction', async () => {
    const { qc, renderer, values } = setup({ ms: 2 }); // ultra
    await qc.ready;
    renderer.frames(DROP_FRAMES, 100);
    expect(qc.tier).toBe('high'); // ceiling = high
    values.qualityCap = 'medium';
    qc.refresh('qualityCap');
    expect(qc.tier).toBe('medium'); // min(ultra, medium, high)
  });

  test('after a drop, a qualityCap change keeps the ceiling', async () => {
    const { qc, renderer, values } = setup({ ms: 2 }); // ultra
    await qc.ready;
    renderer.frames(DROP_FRAMES, 100);
    expect(qc.tier).toBe('high');
    values.qualityCap = 'high';
    qc.refresh('qualityCap');
    values.qualityCap = 'ultra';
    qc.refresh('qualityCap');
    expect(qc.tier).toBe('high');
  });

  test('a user quality pick resets the adaptive window even when the tier is unchanged', async () => {
    const { qc, renderer } = setup({ ms: 2 });
    await qc.ready;
    renderer.frames(10 + 25, 100);
    qc.refresh('quality'); // same tier: no applyTier, but a fresh window
    renderer.frames(10 + 25, 100);
    expect(qc.tier).toBe('ultra');
  });

  test('a shader error forces low, and a later user pick stays low', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { qc, renderer, values } = setup({ ms: 2 });
    await qc.ready;
    renderer.shaderError();
    expect(qc.tier).toBe('low');
    values.quality = 'ultra';
    qc.refresh('quality');
    expect(qc.tier).toBe('low');
    values.qualityCap = 'ultra';
    qc.refresh('qualityCap');
    expect(qc.tier).toBe('low');
    warn.mockRestore();
  });

  test('the notice fires once across a drop, a user change and a second drop', async () => {
    const { qc, renderer, values, notify } = setup({ ms: 2 });
    await qc.ready;
    renderer.frames(DROP_FRAMES, 100);
    expect(qc.tier).toBe('high');
    expect(notify).toHaveBeenCalledTimes(1);
    values.quality = 'ultra';
    qc.refresh('quality');
    expect(qc.tier).toBe('ultra');
    renderer.frames(DROP_FRAMES, 100);
    expect(qc.tier).toBe('high');
    expect(notify).toHaveBeenCalledTimes(1);
  });
});

test('a drop at low changes nothing and does not notify', async () => {
  const { qc, renderer, notify } = setup({ ms: 30 });
  await qc.ready;
  expect(qc.tier).toBe('low');
  renderer.frames(DROP_FRAMES, 100);
  expect(qc.tier).toBe('low');
  expect(notify).not.toHaveBeenCalled();
});

test('warmedUp() resets the adaptive window (P2-R10)', async () => {
  const { qc, renderer } = setup({ ms: 2 });
  await qc.ready;
  renderer.frames(10 + 25, 100); // grace + 25 of the 30-frame streak
  qc.warmedUp();
  renderer.frames(10 + 25, 100); // grace again, then a fresh 25-frame streak
  expect(qc.tier).toBe('ultra');
  renderer.frames(5, 100);
  expect(qc.tier).toBe('high');
});

test('a shader error forces low, calls onChange after the current frame, and logs once', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const { qc, renderer } = setup({ ms: 2 });
  await qc.ready;
  const cb = vi.fn();
  qc.onChange(cb);
  renderer.shaderError();
  expect(qc.tier).toBe('low');
  expect(lastTier(renderer)).toBe(TIERS.low);
  expect(cb).not.toHaveBeenCalled(); // deferred: never swap materials mid-render
  await flushMicrotasks();
  expect(cb).toHaveBeenCalledWith(expect.objectContaining({ tier: 'low', reason: 'shader' }));
  expect(warn).toHaveBeenCalledTimes(1);
  expect(cb).toHaveBeenCalledTimes(1);
  expect(qc.flags().interiorSteps).toBe(0);
  warn.mockRestore();
});

test('a shader error before the probe resolves still ends at low', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const { qc, renderer } = setup({ ms: 2 });
  renderer.shaderError();
  await qc.ready;
  expect(qc.tier).toBe('low');
  warn.mockRestore();
});

test('flags(): interiorSteps comes from the tier; interiors is the client setting', async () => {
  const { qc, values, renderer } = setup({ ms: 5 }); // high
  await qc.ready;
  expect(qc.flags()).toEqual({
    interiors: true,
    engraving: true,
    glow: true,
    effects: true,
    interiorSteps: 32,
    safe: false,
    insideMotion: true,
  });
  values.interiors = false;
  values.engraving = false;
  values.glow = false;
  expect(qc.flags()).toEqual({
    interiors: false,
    engraving: false,
    glow: false,
    effects: true,
    interiorSteps: 32,
    safe: false,
    insideMotion: true,
  });
  values.effects = false;
  expect(qc.flags().effects).toBe(false);
  values.insideMotion = false; // the insideMotion client setting feeds flags.insideMotion
  expect(qc.flags().insideMotion).toBe(false);
  values.insideMotion = true;
  values.effects = true;
  values.interiors = true;
  values.qualityCap = 'low';
  qc.refresh();
  expect(qc.flags()).toMatchObject({ interiors: true, interiorSteps: 16 }); // low still marches the insides
  expect(renderer.applyTier).toHaveBeenLastCalledWith(TIERS.low);
});

test('flags() equal flagsFor(tier, settings): the gallery and preview cannot drift', async () => {
  const { qc, values } = setup({ ms: 5 });
  await qc.ready;
  for (const cap of ['low', 'medium', 'high', 'ultra']) {
    values.qualityCap = cap;
    qc.refresh('qualityCap');
    expect(qc.flags()).toEqual(flagsFor(TIERS[qc.tier], values));
  }
});

test('production flags at low march the inside; only a shader failure falls back to the body tint', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const { qc, renderer } = setup({ ms: 30 }); // low: a slow probe (it runs while the world loads)
  await qc.ready;
  expect(qc.tier).toBe('low');
  const atlas = {
    ...parseAtlas(JSON.parse(readFileSync('assets/fonts/digits.json', 'utf8'))),
    texture: new THREE.Texture(),
  };
  const shape = getShape('d20');
  const labels = shape.values.map((v) => labelFor('d20', v));
  const make = () => createDiceMaterial(LOOKS.default.appearance, atlas, shape, labels, qc.flags());
  const marched = make();
  expect(marched.defines.DICER_INTERIOR).toBeDefined(); // the inside shows at low too
  expect(marched.userData.programKey.split('|')[2]).not.toBe('none');
  renderer.shaderError(); // an inside shader failed to compile: the fake, not a second try
  await flushMicrotasks();
  const faked = make();
  expect(faked.userData.uniforms.uResinTint.value.w).toBeGreaterThan(0);
  expect(faked.defines.DICER_INTERIOR).toBeUndefined();
  expect(faked.userData.programKey.split('|')[2]).toBe('none');
  warn.mockRestore();
});

describe('P2-R12: safe flags after a shader error at low or a second shader error', () => {
  test('a second shader error switches to safe flags, emits after the frame, and logs once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { qc, renderer } = setup({ ms: 2 });
    await qc.ready;
    const cb = vi.fn();
    qc.onChange(cb);
    renderer.shaderError();
    await flushMicrotasks();
    expect(qc.flags().safe).toBe(false);
    renderer.shaderError();
    expect(qc.flags()).toEqual(flagsFor(TIERS.low, {}, { safe: true }));
    expect(cb).toHaveBeenCalledTimes(1); // deferred like the low swap
    await flushMicrotasks();
    expect(cb).toHaveBeenLastCalledWith(
      expect.objectContaining({ tier: 'low', reason: 'shader', safe: true }),
    );
    renderer.shaderError();
    await flushMicrotasks();
    expect(cb).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(2); // once for low, once for safe
    warn.mockRestore();
  });

  test('a shader error at low drops the marched inside first (the tint); a second goes to safe', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { qc, renderer } = setup({ ms: 30 });
    await qc.ready;
    expect(qc.tier).toBe('low');
    const cb = vi.fn();
    qc.onChange(cb);
    renderer.shaderError();
    expect(qc.flags()).toMatchObject({ safe: false, interiorSteps: 0 });
    await flushMicrotasks();
    expect(cb).toHaveBeenCalledWith(expect.objectContaining({ reason: 'shader', safe: false }));
    renderer.shaderError(); // the tint failed too
    expect(qc.flags().safe).toBe(true);
    await flushMicrotasks();
    expect(cb).toHaveBeenLastCalledWith(expect.objectContaining({ reason: 'shader', safe: true }));
    warn.mockRestore();
  });

  test('errors from the same failing frame count as one incident', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { qc, renderer } = setup({ ms: 2 });
    await qc.ready;
    renderer.shaderError();
    renderer.shaderError(); // e.g. the fade variant of the same look, same render
    expect(qc.tier).toBe('low');
    expect(qc.flags().safe).toBe(false);
    warn.mockRestore();
  });

  test('safe mode stays for the session, whatever the user picks', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { qc, renderer, values } = setup({ ms: 30 });
    await qc.ready;
    renderer.shaderError();
    await flushMicrotasks();
    renderer.shaderError(); // a second incident: safe
    values.quality = 'ultra';
    qc.refresh('quality');
    expect(qc.tier).toBe('low');
    expect(qc.flags().safe).toBe(true);
    warn.mockRestore();
  });

  test('safe flags build a material with no Dicer body defines', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { qc, renderer } = setup({ ms: 30 });
    await qc.ready;
    renderer.shaderError();
    await flushMicrotasks();
    renderer.shaderError(); // a second incident: safe
    const atlas = { ...parseAtlas(JSON.parse(readFileSync('assets/fonts/digits.json', 'utf8'))) };
    const shape = getShape('d20');
    const labels = shape.values.map((v) => labelFor('d20', v));
    const m = createDiceMaterial(LOOKS.default.appearance, atlas, shape, labels, qc.flags());
    expect(Object.keys(m.defines).filter((k) => k.startsWith('DICER_'))).toEqual([]);
    warn.mockRestore();
  });
});

test('frame samples reach the adaptive judge: a steady 30 Hz cap never drops (P2-R13)', async () => {
  const { qc, renderer } = setup({ ms: 2 }); // ultra
  await qc.ready;
  for (let i = 0; i < 500; i++) for (const cb of renderer.frameCbs) cb(33.3, { interval: 33.3, cpu: 2 });
  expect(qc.tier).toBe('ultra');
});

describe('P2-R13 debt: GPU-bound from the first roll', () => {
  test('a GPU p95 of 20 ms over a 16.7 ms budget drops a tier, notifying once', async () => {
    const { qc, renderer, notify } = setup({ ms: 5 }); // high
    await qc.ready;
    // rAF interval 16.7 (60 Hz), CPU cheap, GPU 20 ms: the interval baseline never sees it as slow
    renderer.frames(GPU_DROP_FRAMES, 20, { interval: 16.7, cpu: 2, gpu: 20 });
    expect(qc.tier).toBe('medium');
    renderer.frames(GPU_DROP_FRAMES, 20, { interval: 16.7, cpu: 2, gpu: 20 });
    expect(qc.tier).toBe('low');
    expect(notify).toHaveBeenCalledTimes(1);
  });

  test('a GPU time under budget does not drop', async () => {
    const { qc, renderer } = setup({ ms: 5 });
    await qc.ready;
    renderer.frames(300, 16, { interval: 16.7, cpu: 2, gpu: 12 });
    expect(qc.tier).toBe('high');
  });

  test('without a timer (no gpu in the sample) the interval-baseline behaviour is unchanged', async () => {
    const { qc, renderer } = setup({ ms: 5 });
    await qc.ready;
    renderer.frames(300, 20, { interval: 16.7, cpu: 2, gpu: null });
    expect(qc.tier).toBe('high'); // 20 ms is not 1.3x a 16.7 ms baseline
    renderer.frames(DROP_FRAMES, 100); // no sample at all: the plain EMA path still drops
    expect(qc.tier).toBe('medium');
  });
});

test('a probe that rejects falls back to medium and ready still resolves', async () => {
  const { qc } = setup({ probe: vi.fn(async () => Promise.reject(new Error('x'))) });
  await qc.ready;
  expect(qc.tier).toBe('medium');
});

test('a probe that rejects says so once in the console', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const err = new Error('x');
  const { qc } = setup({ probe: vi.fn(async () => Promise.reject(err)) });
  await qc.ready;
  expect(warn).toHaveBeenCalledTimes(1);
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('dicer: quality probe failed'), err);
  warn.mockRestore();
});

test('dispose() stops reacting to frames and shader errors', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const { qc, renderer } = setup({ ms: 2 });
  await qc.ready;
  qc.dispose();
  renderer.frames(DROP_FRAMES, 100);
  renderer.shaderError();
  expect(qc.tier).toBe('ultra');
  warn.mockRestore();
});

/** An idle() seam that queues; flush() runs the queue (and what it queues) and lets awaits settle. */
function idleQueue() {
  const q = [];
  return {
    idle: (cb) => q.push(cb),
    get size() {
      return q.length;
    },
    async flush() {
      for (let i = 0; i < 20 && q.length; i++) {
        for (const cb of q.splice(0)) cb();
        await new Promise((r) => setTimeout(r, 0));
      }
      await new Promise((r) => setTimeout(r, 0));
    },
  };
}

/** 10 grace + a 300-frame block under 12 ms. */
const RAISE_FRAMES = 310;
const fast = { interval: 16.7, cpu: 1, gpu: 6 };

describe('raise: rolls well under budget try one tier higher and remember it', () => {
  let quiet;
  const setup = (o = {}) => {
    quiet = idleQueue();
    return setupBase({ idle: quiet.idle, ...o });
  };
  /** The frames, then the idle moment the raise waits for. */
  const raiseBlock = async (renderer) => {
    renderer.frames(RAISE_FRAMES, 16.7, fast);
    await quiet.flush();
  };

  test('auto at medium, a block of fast frames: high, onChange, remembered', async () => {
    const { qc, renderer, remember } = setup({ ms: 10 });
    await qc.ready;
    const seen = [];
    qc.onChange((e) => seen.push(e));
    await raiseBlock(renderer);
    expect(qc.tier).toBe('high');
    expect(lastTier(renderer)).toBe(TIERS.high);
    expect(seen).toEqual([expect.objectContaining({ tier: 'high', reason: 'raise' })]);
    expect(remember).toHaveBeenCalledWith('high');
  });

  test('the probe said low, frames are fast: one tier per block, up to ultra and no further', async () => {
    const { qc, renderer } = setup({ ms: 22 });
    await qc.ready;
    expect(qc.tier).toBe('low');
    for (const t of ['medium', 'high', 'ultra', 'ultra']) {
      await raiseBlock(renderer);
      expect(qc.tier).toBe(t);
    }
  });

  test('the tester case: high at a steady 60 fps (p95 17.5 ms) stays high', async () => {
    const { qc, renderer, remember } = setup({ ms: 5 });
    await qc.ready;
    renderer.frames(1000, 17.5, { interval: 17.5, cpu: 2 });
    await quiet.flush();
    expect(qc.tier).toBe('high');
    expect(remember).not.toHaveBeenCalled();
  });

  test('an explicit quality pick is never raised', async () => {
    const { qc, renderer, remember } = setup({ settings: { quality: 'medium' } });
    await qc.ready;
    await raiseBlock(renderer);
    expect(qc.tier).toBe('medium');
    expect(remember).not.toHaveBeenCalled();
  });

  test('the world cap holds, and nothing is remembered above it', async () => {
    const { qc, renderer, remember } = setup({ ms: 5, settings: { qualityCap: 'high' } });
    await qc.ready;
    await raiseBlock(renderer);
    expect(qc.tier).toBe('high');
    expect(remember).not.toHaveBeenCalled();
  });

  test('after an adaptive drop the session does not raise again, and the drop is remembered', async () => {
    const { qc, renderer, remember } = setup({ ms: 5 });
    await qc.ready;
    renderer.frames(GPU_DROP_FRAMES, 20, { interval: 16.7, cpu: 2, gpu: 20 });
    expect(qc.tier).toBe('medium');
    expect(remember).toHaveBeenLastCalledWith('medium');
    await raiseBlock(renderer);
    await raiseBlock(renderer);
    expect(qc.tier).toBe('medium');
  });

  test('a remembered tier from the probe lifts auto above the measured one, never below', async () => {
    const up = setup({ probe: vi.fn(async () => ({ msPerFrame: 22, gpu: 'm1', tier: 'high' })) });
    await up.qc.ready;
    expect(up.qc.tier).toBe('high');
    const down = setup({ probe: vi.fn(async () => ({ msPerFrame: 5, gpu: 'm1', tier: 'low' })) });
    await down.qc.ready;
    expect(down.qc.tier).toBe('high');
  });

  test('a remember that throws is ignored', async () => {
    const { qc, renderer } = setup({
      ms: 10,
      remember: () => {
        throw new Error('no storage');
      },
    });
    await qc.ready;
    await raiseBlock(renderer);
    expect(qc.tier).toBe('high');
  });
});

describe('a raise waits for no dice on screen and an idle moment, compiled ahead', () => {
  function quietSetup(o = {}) {
    const quiet = idleQueue();
    let rolling = false;
    const t = setupBase({ ms: 10, idle: quiet.idle, busy: () => rolling, ...o });
    return { ...t, quiet, roll: (v) => (rolling = v) };
  }

  test('the raise is queued, not applied mid-frame; it applies at the idle moment', async () => {
    const { qc, renderer, quiet } = quietSetup();
    await qc.ready;
    renderer.frames(RAISE_FRAMES, 16.7, fast);
    expect(qc.tier).toBe('medium');
    expect(quiet.size).toBe(1);
    renderer.frames(RAISE_FRAMES, 16.7, fast); // onRaise again while queued: still one
    expect(quiet.size).toBe(1);
    await quiet.flush();
    expect(qc.tier).toBe('high');
  });

  test('while dice roll the raise waits; it applies once they are gone', async () => {
    const { qc, renderer, quiet, roll } = quietSetup();
    await qc.ready;
    roll(true);
    renderer.frames(RAISE_FRAMES, 16.7, fast);
    await quiet.flush(); // bounded: busy re-queues at every idle moment
    expect(qc.tier).toBe('medium');
    expect(quiet.size).toBe(1);
    roll(false);
    await quiet.flush();
    expect(qc.tier).toBe('high');
  });

  test('prepare compiles the pending tier (its config and flags) before applyTier; done(true) after the listeners', async () => {
    const order = [];
    const prepare = vi.fn(async (tier, config, flags) => {
      order.push(`prepare:${tier}:${config.interiorSteps}:${flags.interiorSteps}`);
      return (applied) => order.push(`done:${applied}`);
    });
    const { qc, renderer, quiet } = quietSetup({ prepare });
    await qc.ready;
    renderer.applyTier.mockImplementation((c) => order.push(`apply:${c.interiorSteps}`));
    qc.onChange((e) => order.push(`event:${e.reason}`));
    renderer.frames(RAISE_FRAMES, 16.7, fast);
    await quiet.flush();
    expect(order).toEqual(['prepare:high:32:32', 'apply:32', 'event:raise', 'done:true']);
    expect(qc.tier).toBe('high');
  });

  test('a roll that starts while compiling puts the raise off (done(false)), and it is tried again', async () => {
    const dones = [];
    let roll;
    const prepare = vi.fn(async () => {
      roll(true);
      return (applied) => dones.push(applied);
    });
    const t = quietSetup({ prepare });
    roll = t.roll;
    await t.qc.ready;
    t.renderer.frames(RAISE_FRAMES, 16.7, fast);
    await t.quiet.flush();
    expect(t.qc.tier).toBe('medium');
    expect(dones).toEqual([false]);
    expect(t.quiet.size).toBe(1);
    prepare.mockImplementation(async () => (applied) => dones.push(applied));
    roll(false);
    await t.quiet.flush();
    expect(t.qc.tier).toBe('high');
    expect(dones).toEqual([false, true]);
  });

  test('a drop, a quality pick or a shader failure before the idle moment cancels the raise', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const drop = quietSetup();
    await drop.qc.ready;
    drop.renderer.frames(RAISE_FRAMES, 16.7, fast);
    drop.renderer.frames(GPU_DROP_FRAMES, 20, { interval: 16.7, cpu: 2, gpu: 20 });
    expect(drop.qc.tier).toBe('low');
    await drop.quiet.flush();
    expect(drop.qc.tier).toBe('low');

    const pick = quietSetup();
    await pick.qc.ready;
    pick.renderer.frames(RAISE_FRAMES, 16.7, fast);
    pick.values.quality = 'medium';
    pick.qc.refresh('quality');
    await pick.quiet.flush();
    expect(pick.qc.tier).toBe('medium');

    const shader = quietSetup();
    await shader.qc.ready;
    shader.renderer.frames(RAISE_FRAMES, 16.7, fast);
    shader.renderer.shaderError();
    await shader.quiet.flush();
    expect(shader.qc.tier).toBe('low');
    warn.mockRestore();
  });

  test('a tier change while compiling makes the prepared raise stale: not applied, done(false)', async () => {
    const dones = [];
    let t;
    const prepare = vi.fn(async () => {
      t.values.qualityCap = 'low';
      t.qc.refresh('qualityCap');
      return (applied) => dones.push(applied);
    });
    t = quietSetup({ prepare });
    await t.qc.ready;
    t.renderer.frames(RAISE_FRAMES, 16.7, fast);
    await t.quiet.flush();
    expect(t.qc.tier).toBe('low');
    expect(dones).toEqual([false]);
  });

  test('a prepare that fails or outlasts its timeout still applies; a late one is given done(false)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const failing = quietSetup({ prepare: async () => Promise.reject(new Error('lost')) });
    await failing.qc.ready;
    failing.renderer.frames(RAISE_FRAMES, 16.7, fast);
    await failing.quiet.flush();
    expect(failing.qc.tier).toBe('high');

    let resolve;
    const done = vi.fn();
    const slow = quietSetup({
      prepareTimeoutMs: 5,
      prepare: () => new Promise((r) => (resolve = r)),
    });
    await slow.qc.ready;
    slow.renderer.frames(RAISE_FRAMES, 16.7, fast);
    slow.quiet.flush();
    await new Promise((r) => setTimeout(r, 30));
    expect(slow.qc.tier).toBe('high');
    resolve(done);
    await new Promise((r) => setTimeout(r, 0));
    expect(done).toHaveBeenCalledWith(false);
    expect(warn).toHaveBeenCalledWith('dicer: tier precompile failed', expect.any(Error));
    warn.mockRestore();
  });
});

describe('a drop applies at once; mid-roll it settles at the next quiet moment', () => {
  test("a drop while dice roll emits 'drop' now and one 'settle' once they are gone", async () => {
    const quiet = idleQueue();
    let rolling = true;
    const { qc, renderer } = setupBase({ ms: 2, idle: quiet.idle, busy: () => rolling });
    await qc.ready;
    const seen = [];
    qc.onChange((e) => seen.push(e.reason));
    renderer.frames(GPU_DROP_FRAMES, 20, { interval: 16.7, cpu: 2, gpu: 20 });
    expect(qc.tier).toBe('high');
    expect(seen).toEqual(['drop']);
    renderer.frames(GPU_DROP_FRAMES, 20, { interval: 16.7, cpu: 2, gpu: 20 });
    expect(seen).toEqual(['drop', 'drop']);
    expect(quiet.size).toBe(1);
    await quiet.flush();
    expect(seen).toEqual(['drop', 'drop']);
    rolling = false;
    await quiet.flush();
    expect(seen).toEqual(['drop', 'drop', 'settle']);
    expect(qc.tier).toBe('medium');
  });

  test('a drop with no dice on screen has nothing to settle', async () => {
    const quiet = idleQueue();
    const { qc, renderer } = setupBase({ ms: 2, idle: quiet.idle, busy: () => false });
    await qc.ready;
    renderer.frames(GPU_DROP_FRAMES, 20, { interval: 16.7, cpu: 2, gpu: 20 });
    expect(qc.tier).toBe('high');
    expect(quiet.size).toBe(0);
  });
});
