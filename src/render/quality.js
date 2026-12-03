/** Quality tiers: the table, tier resolution, the probe mapping and the adaptive drop. */

export const TIER_ORDER = Object.freeze(['low', 'medium', 'high', 'ultra']);

/**
 * particleScale scales particle counts (Task 9); effectBudget caps the summed `cost` of the
 * effects running at once (effect-layer.js).
 */
export const TIERS = Object.freeze({
  low: Object.freeze({
    pixelRatio: 1,
    // insides still drawn (at the fewest steps they are built for): many looks are their inside,
    // and a GPU the probe judged slow (it runs while the world loads, and is cached) lost them all
    interiorSteps: 16,
    transmissionScale: 0.5,
    envResolution: 128,
    anisotropy: false,
    particleScale: 0.25,
    effectBudget: 2,
  }),
  medium: Object.freeze({
    pixelRatio: 1.25,
    interiorSteps: 16,
    transmissionScale: 0.5,
    envResolution: 256,
    anisotropy: true,
    particleScale: 0.5,
    effectBudget: 4,
  }),
  high: Object.freeze({
    pixelRatio: 1.5,
    interiorSteps: 32,
    transmissionScale: 1,
    envResolution: 256,
    anisotropy: true,
    particleScale: 1,
    effectBudget: 8,
  }),
  ultra: Object.freeze({
    pixelRatio: 2,
    interiorSteps: 48,
    transmissionScale: 1,
    envResolution: 512,
    anisotropy: true,
    particleScale: 1.5,
    effectBudget: 12,
  }),
});

const index = (tier) => Math.max(0, TIER_ORDER.indexOf(tier));

/**
 * min(choice or autoTier, cap). The session's adaptive drop is a ceiling the quality
 * controller applies on top (P2-R11).
 * @param {{choice: 'auto'|string, autoTier: string, cap: string}} o
 */
export function effectiveTier({ choice, autoTier, cap }) {
  const base = choice === 'auto' ? autoTier : choice;
  return TIER_ORDER[Math.min(index(base), index(cap))];
}

/** Maps the probe's ms per frame to a tier. */
export function tierFromProbe({ msPerFrame }) {
  if (msPerFrame < 4) return 'ultra';
  if (msPerFrame < 8) return 'high';
  if (msPerFrame < 16) return 'medium';
  return 'low';
}

/**
 * Material feature flags for a tier and the client toggles: the one definition shared by the
 * quality controller, the look gallery and the preview, so they cannot drift apart.
 * `interiors` is the client setting alone: at low (interiorSteps 0) createDiceMaterial then
 * draws the interior fake (a body tint) and programKey maps it to the 'none' program.
 * P2-R12 `safe`: every feature off and the body drawn as plain opaque physical material.
 * @param {{interiorSteps: number}} tierConfig a TIERS entry
 * @param {{interiors?: unknown, engraving?: unknown, glow?: unknown, effects?: unknown}} settings
 * @param {{safe?: boolean}} [o]
 */
export function flagsFor(tierConfig, settings, { safe = false } = {}) {
  if (safe) {
    return { interiors: false, engraving: false, glow: false, effects: false, interiorSteps: 0, safe: true };
  }
  return {
    interiors: !!settings.interiors,
    engraving: !!settings.engraving,
    glow: !!settings.glow,
    // Trigger effects (the die fx uniform block): on unless the client setting is off.
    effects: settings.effects !== false,
    interiorSteps: tierConfig.interiorSteps,
    safe: false,
    insideMotion: settings.insideMotion !== false, // living insides: on unless the setting is off
  };
}

const GRACE_FRAMES = 10;
/** P2-R13: rAF intervals kept for the learned baseline (about a second of loop frames). */
const BASELINE_FRAMES = 60;
/** P2-R13: a frame is slow only above this multiple of the baseline (and above the budget). */
const BASELINE_FACTOR = 1.3;
const MAX_INTERVAL_MS = 100;
/** P2-R13 debt: the frame budget a GPU timer is judged against (TARGETS.frameP95Ms, 60 Hz). */
const GPU_BUDGET_MS = 16.7;
/** Frames in the GPU p95 window: three hitches in a window are tolerated, four are not. */
const GPU_WINDOW = 60;
/** Sorted-window indices the judge reads: the GPU p95 (57th of 60) and the CPU median (30th). */
const GPU_P95_INDEX = Math.ceil(0.95 * GPU_WINDOW) - 1;
const CPU_MEDIAN_INDEX = (GPU_WINDOW >> 1) - 1;
const kth = (a, k) => Array.from(a).sort((x, y) => x - y)[k];
/** Raise: a block of post-grace frames (a few rolls) whose p95 is under RAISE_MS asks for a tier up. */
const RAISE_FRAMES = 300;
const RAISE_MS = 12;
const RAISE_OVER = Math.floor(0.05 * RAISE_FRAMES);

/**
 * Drops a tier (session only) when frame time stays over budget. Call frame(ms, sample) once
 * per rendered frame while a roll animates. EMA alpha 0.1, seeded by the first sample.
 *
 * P2-R13 learned baseline: the median rAF interval over the last ~60 loop frames. The EMA
 * counts as slow only when it is over budgetMs AND over 1.3 x that baseline, so a display or
 * battery frame cap (steady 33 ms) or a heavy host scene (Foundry's own PIXI cost) is not
 * blamed on Dicer. The baseline in force when a slow streak starts is frozen for that streak,
 * so a real sustained slowdown cannot normalise itself away mid-streak; the ring keeps
 * learning, so a cadence change costs at most one drop. The baseline survives reset() (it
 * describes the display and host, not the tier). With a GPU time (timer query) the frame
 * cost is judged directly, with no baseline, over the last 60 post-grace frames: the GPU p95
 * (each sample capped at 3 x the budget, like the EMA path) over gpuBudgetMs (16.7) drops a
 * tier, so a machine that is GPU-bound from its first roll (a steady 20 ms GPU frame at a
 * 60 Hz cadence the baseline would excuse) still drops. The CPU time is judged on the window's
 * median, not its p95 (P9-R1): CPU spikes (a roll spawning its dice, a garbage collection, a
 * host hook) are one-off frames a lower tier would not remove, and counting them in the p95
 * dropped an RTX 5070 Ti to low during the 500-roll soak. Only a sustained CPU cost drops.
 *
 * Raise: the other way. Over a block of 300 post-grace frames, a frame counts as heavy at 12 ms
 * or more (max(cpu, gpu) with a GPU time, else ms); at most 5% heavy frames (a p95 under
 * 12 ms) calls onRaise and starts a fresh grace and block. At a 60 Hz cadence with no GPU timer
 * the interval keeps every frame at 16.7 ms, so only a timer or a faster display can raise.
 */
export class AdaptiveQuality {
  _budget;
  _window;
  _onDrop;
  _ema = null;
  _streak = 0;
  _dropped = 0;
  _grace = GRACE_FRAMES;
  _ring = new Float64Array(BASELINE_FRAMES);
  _ringSize = 0;
  _ringNext = 0;
  _frozen = null;
  _gpuBudget;
  // P9-R11: the GPU-path window as two rings plus running counts of frames over budget, so a
  // frame costs O(1): sorted[k] > budget exactly when more than k samples are over it. The
  // sorted numbers are computed only when a drop fires (for lastDrop).
  _gpuRing = new Float64Array(GPU_WINDOW);
  _cpuRing = new Float64Array(GPU_WINDOW);
  _winSize = 0;
  _winNext = 0;
  _gpuOver = 0;
  _cpuOver = 0;
  _lastDrop = null;
  _onRaise;
  _block = 0;
  _heavy = 0;

  constructor({ budgetMs = 20, window = 30, gpuBudgetMs = GPU_BUDGET_MS, onDrop, onRaise } = {}) {
    this._budget = budgetMs;
    this._gpuBudget = gpuBudgetMs;
    this._window = window;
    this._onDrop = onDrop;
    this._onRaise = onRaise;
  }

  get dropped() {
    return this._dropped;
  }

  /** The learned baseline (median rAF interval, ms), or null before any interval. */
  get baseline() {
    if (this._ringSize === 0) return null;
    const s = Array.from(this._ring.subarray(0, this._ringSize)).sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  /**
   * @param {number} ms frame time: max(CPU tick+render, rAF interval)
   * @param {{interval?: number, cpu?: number, gpu?: number|null}} [sample] the parts: the
   *   rAF interval feeds the baseline; a GPU time replaces ms with max(cpu, gpu)
   */
  frame(ms, { interval, cpu, gpu, gpuPending } = {}) {
    if (Number.isFinite(interval) && interval > 0) {
      this._ring[this._ringNext] = Math.min(interval, MAX_INTERVAL_MS);
      this._ringNext = (this._ringNext + 1) % BASELINE_FRAMES;
      this._ringSize = Math.min(this._ringSize + 1, BASELINE_FRAMES);
    }
    // P9-R19: the GPU timer is on but no result resolved this frame: nothing to judge, and the
    // GPU window must not be cleared (the EMA path below would).
    if (gpuPending) return;
    const timed = Number.isFinite(gpu) && gpu >= 0;
    if (this._grace > 0) {
      this._grace--; // P2-R10: ignore the frames right after construction, reset() or a tier change
      return;
    }
    this._heavy += (timed ? Math.max(gpu, Number.isFinite(cpu) ? cpu : 0) : ms) >= RAISE_MS;
    if (++this._block >= RAISE_FRAMES) {
      const light = this._heavy <= RAISE_OVER;
      this._block = this._heavy = 0;
      if (light) {
        this.reset();
        this._onRaise?.();
        return;
      }
    }
    if (timed) {
      this._gpuFrame(gpu, Number.isFinite(cpu) ? cpu : 0);
      return;
    }
    this._clearWindow();
    ms = Math.min(ms, 3 * this._budget); // one hitch must not count as a sustained slowdown
    this._ema = this._ema === null ? ms : this._ema + 0.1 * (ms - this._ema);
    const base = this._streak > 0 ? this._frozen : this.baseline;
    const slow = this._ema > this._budget && (base === null || this._ema > BASELINE_FACTOR * base);
    if (!slow) {
      this._streak = 0;
      this._frozen = null;
      return;
    }
    if (this._streak === 0) this._frozen = base;
    if (++this._streak < this._window) return;
    this._dropNow({ path: 'ema', ema: this._ema, baseline: this._frozen, streak: this._streak });
  }

  /** GPU-timer path: GPU p95 and CPU median of the last 60 frames against the budget. */
  _gpuFrame(gpu, cpu) {
    const budget = this._gpuBudget;
    const cap = 3 * budget;
    const gr = this._gpuRing;
    const cr = this._cpuRing;
    const i = this._winNext;
    // a full window: the oldest sample (at i) leaves it
    if (this._winSize === GPU_WINDOW) this._gpuOver -= gr[i] > budget, this._cpuOver -= cr[i] > budget;
    else this._winSize++;
    this._gpuOver += (gr[i] = Math.min(gpu, cap)) > budget;
    this._cpuOver += (cr[i] = Math.min(cpu, cap)) > budget;
    this._winNext = (i + 1) % GPU_WINDOW;
    if (this._winSize < GPU_WINDOW) return;
    const gpuSlow = this._gpuOver > GPU_WINDOW - 1 - GPU_P95_INDEX;
    const cpuSlow = this._cpuOver > GPU_WINDOW - 1 - CPU_MEDIAN_INDEX;
    if (gpuSlow || cpuSlow)
      this._dropNow({ path: 'gpu', gpuP95: kth(gr, GPU_P95_INDEX), cpuMedian: kth(cr, CPU_MEDIAN_INDEX), gpuSlow, cpuSlow });
  }

  _clearWindow() {
    this._winSize = 0;
    this._winNext = 0;
    this._gpuOver = 0;
    this._cpuOver = 0;
  }

  /** P9-R8: why the last drop fired (null before any); kept across reset() for the report. */
  get lastDrop() {
    return this._lastDrop ? { ...this._lastDrop } : null;
  }

  _dropNow(reason) {
    this._lastDrop = reason;
    this._dropped++;
    this._ema = null;
    this._streak = 0;
    this._frozen = null;
    this._clearWindow();
    this._block = this._heavy = 0;
    this._grace = GRACE_FRAMES;
    this._onDrop?.(this._dropped);
  }

  /** Clears the EMA, the streak and the dropped count; the learned baseline is kept. */
  reset() {
    this._ema = null;
    this._streak = 0;
    this._frozen = null;
    this._dropped = 0;
    this._clearWindow();
    this._block = this._heavy = 0;
    this._grace = GRACE_FRAMES;
  }
}
