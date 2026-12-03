import * as THREE from 'three';
import { createDiceMaterial } from './dice-material.js';
import { buildDieGeometry } from '../core/chamfer.js';
import { getShape, labelFor } from '../core/dice-shapes.js';
import { LOOKS } from '../look/looks.js';
import { TIERS } from './quality.js';
import { compileGuarded, COMPILE_TIMEOUT_MS } from './compile-guard.js';
import { gpuName } from './gpu-name.js';

const CACHE_KEY = 'dicer.probe.v2';
const OLD_CACHE_KEY = 'dicer.probe.v1';
const SIZE = 512;
const FALLBACK = Object.freeze({ msPerFrame: 16, gpu: 'unknown' });
const TIMER_WAIT_MS = 1500;
const WARMUP_FRAMES = 10;
/** Runs kept per key: the probe measures again on later loads until it has this many. */
const SAMPLES = 3;
/** A GPU timer reading over this multiple of the wall clock is not trusted (ANGLE on Metal). */
const TIMER_TRUST = 1.5;
const IDLE_TIMEOUT_MS = 10000;

const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

function readEntry() {
  try {
    const e = JSON.parse(globalThis.localStorage?.getItem(CACHE_KEY) ?? 'null');
    return e && typeof e.key === 'string' && Array.isArray(e.samples) ? e : null;
  } catch {
    return null;
  }
}

function writeEntry(entry) {
  try {
    globalThis.localStorage.setItem(CACHE_KEY, JSON.stringify(entry));
  } catch {
    // storage unavailable: the probe just runs again next time
  }
}

/** The entry key: GPU string, user agent, Dicer version (the installed one by default). */
function keyFor(gl, version) {
  const v = version ?? globalThis.game?.modules?.get?.('dicer')?.version ?? '';
  return `${gpuName(gl) || 'unknown'}|${globalThis.navigator?.userAgent ?? ''}|${v}`;
}

/**
 * Remembers the tier the quality controller settled on from real rolls (a raise, or the drop
 * after one), against the current probe entry: the next probe result carries it as `tier`.
 * With no entry for this GPU, browser and Dicer version yet (the probe failed or has not
 * finished), it starts one with no samples, so the tier is kept and the probe still measures.
 * A new GPU, browser or Dicer version starts a new entry and forgets it. Never throws.
 * @param {string} tier
 * @param {{gl?: WebGLRenderingContext, version?: string}} [o] the context names the GPU
 */
export function rememberTier(tier, o) {
  try {
    const entry = readEntry();
    if (!o?.gl) {
      if (entry) writeEntry({ ...entry, tier });
      return;
    }
    const key = keyFor(o.gl, o.version);
    writeEntry(entry?.key === key ? { ...entry, tier } : { key, samples: [], tier });
  } catch {
    // best effort
  }
}

function resultOf(entry, gpu) {
  const res = { msPerFrame: median(entry.samples), gpu };
  if (typeof entry.tier === 'string') res.tier = entry.tier;
  return res;
}

/** Resolves at the page's next idle period (null when the browser has no requestIdleCallback). */
function whenIdle() {
  const ric = globalThis.requestIdleCallback;
  return typeof ric === 'function' ? new Promise((r) => ric(() => r(), { timeout: IDLE_TIMEOUT_MS })) : null;
}

/** Per-frame GPU ms from EXT_disjoint_timer_query_webgl2, or null if unusable (disjoint, late). */
async function collectTimers(gl, ext, queries) {
  const deadline = performance.now() + TIMER_WAIT_MS;
  const times = [];
  for (const q of queries) {
    while (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) {
      if (performance.now() > deadline) return null;
      await new Promise((r) => setTimeout(r, 4));
    }
    if (gl.getParameter(ext.GPU_DISJOINT_EXT)) return null;
    times.push(Number(gl.getQueryParameter(q, gl.QUERY_RESULT)) / 1e6);
  }
  return times.length ? times : null;
}

/**
 * Measures per-pixel interior cost: 3 resin dice with the nebula interior and the High-tier
 * program (32 steps) fill a 512x512 target, so ray-march cost dominates over draw calls.
 * Never throws; on any error resolves to { msPerFrame: 16, gpu: 'unknown' } (medium), and
 * that fallback is never cached. A context lost during the compile, or a compile longer than
 * compileTimeoutMs, is such an error (compileGuarded).
 *
 * A measurement waits for an idle period (not the world load), compiles, renders ten warm-up
 * frames (ANGLE on Metal builds pipeline state on the first draws), then times each frame: the
 * wall clock around a render and a 1-pixel readback, and the GPU timer where there is one. The
 * figure is a median, so one stall does not move it; the GPU timer's median is used unless it
 * reads over 1.5x the wall clock's (it read high on an M1 Max that rolls at 60 fps on high).
 *
 * localStorage dicer.probe.v2 holds one entry, keyed by the GPU string, the user agent and the
 * Dicer version: up to three runs (later loads measure again until there are three) whose
 * median is the result, and the tier rememberTier() learned from real rolls (`tier`).
 *
 * @param {THREE.WebGLRenderer} renderer
 * @param {{frames?: number, atlas: object, compileTimeoutMs?: number, version?: string}} opts
 *   atlas from loadDigitAtlas(); version defaults to the installed Dicer's
 */
export async function runProbe(renderer, opts) {
  let target = null;
  let material = null;
  let geometry = null;
  let prevTarget = null;
  let gl = null;
  let ext = null;
  let openQuery = null;
  const queries = [];
  try {
    // Option defaults are read here, inside the try: a default that throws (a bundler once
    // lowered the version lookup to an unbound name) must still end at the fallback.
    const frames = opts?.frames ?? 20;
    const atlas = opts?.atlas;
    const compileTimeoutMs = opts?.compileTimeoutMs ?? COMPILE_TIMEOUT_MS;
    try {
      globalThis.localStorage?.removeItem(OLD_CACHE_KEY);
    } catch {
      // storage unavailable
    }
    prevTarget = renderer.getRenderTarget?.() ?? null;
    gl = renderer.getContext();
    const gpu = gpuName(gl) || 'unknown';
    const key = keyFor(gl, opts?.version);
    const stored = readEntry();
    const entry = stored?.key === key ? stored : { key, samples: [] };
    if (entry.samples.length >= SAMPLES) return resultOf(entry, gpu);
    const idle = whenIdle();
    if (idle) await idle;

    const shape = getShape('d20');
    const labels = shape.values.map((v) => labelFor('d20', v));
    material = createDiceMaterial(LOOKS['galaxy-nebula'].appearance, atlas, shape, labels, {
      interiors: true,
      engraving: true,
      glow: true,
      interiorSteps: TIERS.high.interiorSteps,
      insideMotion: false, // the still inside: the probe never pulls the look-extras chunk
    });
    geometry = buildDieGeometry(shape);
    const scene = new THREE.Scene();
    const light = new THREE.DirectionalLight(0xffffff, 2.2);
    light.position.set(-3, 8, 4);
    scene.add(light);
    for (const x of [-1.15, 0, 1.15]) {
      const m = new THREE.Mesh(geometry, material);
      m.position.set(x, 0, 0);
      m.rotation.set(0.4 + x * 0.2, 0.7, 0.2);
      scene.add(m);
    }
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 50);
    camera.position.set(0, 0, 3);
    camera.lookAt(0, 0, 0);

    target = new THREE.WebGLRenderTarget(SIZE, SIZE);
    // The target is bound only inside synchronous blocks and the caller's target is restored
    // before every await: a roll rendering meanwhile must draw to its own canvas.
    let compiled = null;
    if (renderer.compileAsync) {
      renderer.setRenderTarget(target); // compile() reads it: programs are built for the target
      try {
        compiled = compileGuarded(renderer, scene, camera, null, { timeoutMs: compileTimeoutMs });
      } finally {
        renderer.setRenderTarget(prevTarget);
      }
      await compiled; // context lost / timeout rejects: the fallback, not cached
    }

    ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    const wall = [];
    const pixel = new Uint8Array(4);
    renderer.setRenderTarget(target);
    try {
      for (let i = 0; i < WARMUP_FRAMES; i++) renderer.render(scene, camera);
      gl.finish();
      if (ext) gl.getParameter(ext.GPU_DISJOINT_EXT); // reading clears a stale disjoint flag
      for (let i = 0; i < frames; i++) {
        const t0 = performance.now();
        if (ext) {
          openQuery = gl.createQuery();
          gl.beginQuery(ext.TIME_ELAPSED_EXT, openQuery);
        }
        renderer.render(scene, camera);
        if (openQuery) {
          gl.endQuery(ext.TIME_ELAPSED_EXT);
          queries.push(openQuery);
          openQuery = null;
        }
        // finish() can return early on some drivers; a synchronous readback really waits.
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        wall.push(performance.now() - t0);
      }
    } finally {
      renderer.setRenderTarget(prevTarget);
    }
    const wallMs = median(wall);
    let msPerFrame = wallMs;
    if (ext) {
      try {
        const timed = await collectTimers(gl, ext, queries);
        const gpuMs = timed && median(timed);
        if (Number.isFinite(gpuMs) && gpuMs > 0 && gpuMs <= TIMER_TRUST * wallMs) msPerFrame = gpuMs;
      } catch {
        // keep the wall-clock figure
      }
    }
    if (!Number.isFinite(msPerFrame) || msPerFrame <= 0) return { ...FALLBACK, gpu };
    entry.samples = [...entry.samples, msPerFrame].slice(-SAMPLES);
    writeEntry(entry);
    return resultOf(entry, gpu);
  } catch {
    return { ...FALLBACK };
  } finally {
    try {
      if (openQuery) {
        gl.endQuery(ext.TIME_ELAPSED_EXT);
        gl.deleteQuery(openQuery);
      }
      queries.forEach((q) => gl.deleteQuery(q));
    } catch {
      // ignore
    }
    try {
      renderer.setRenderTarget?.(prevTarget);
    } catch {
      // ignore
    }
    try {
      target?.dispose();
      material?.userData?.uniforms?.uLabels?.value?.dispose?.();
      material?.dispose();
      geometry?.dispose();
    } catch {
      // ignore
    }
  }
}
