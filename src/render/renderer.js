import * as THREE from 'three';
import { buildScene, DEFAULT_ENV_RESOLUTION } from './scene.js';
import { cloneForFade } from '../throw/dice-box.js';
import { compileGuarded, COMPILE_TIMEOUT_MS } from './compile-guard.js';

const CANVAS_ID = 'dicer-canvas';
/** Unresolved GPU timer queries kept at most; the next frames go unmeasured past it. */
const MAX_PENDING_QUERIES = 8;
/** After a context loss, how long to wait before asking the browser to give it back. */
const RESTORE_DELAY_MS = 250;

/** Product-photo tone mapping; split out so it is testable without WebGL. */
export function configureRenderer(renderer) {
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1;
  return renderer;
}

/**
 * One overlay canvas, created once. Idle = canvas display:none and no rAF pending.
 * Resizing only calls renderer.setSize. Context loss stops the loop and notifies the owner.
 */
export class DiceRenderer {
  _renderer;
  _canvas;
  _raf;
  _caf;
  _cap;
  _tick = null;
  _handle = null;
  // P9-R18: the tick answered 'hold': the last frame stays on screen, no frame is pending.
  _holding = false;
  _lost = [];
  _restored = [];
  _sceneApi;
  _envResolution = DEFAULT_ENV_RESOLUTION;
  _tierRatio = Infinity;
  _ratio = null; // the pixel ratio last handed to three (setPixelRatio reallocates the buffers)
  _frameTime = [];
  _lastFrameAt = null;
  _onLost;
  _onRestored;
  _gpu = undefined; // { gl, ext } | null (no timer) | undefined (not looked up yet)
  _queries = [];
  _compileTimeoutMs;
  _frameCount = 0;
  _generation = 0;

  constructor({
    container,
    createRenderer,
    raf = (cb) => globalThis.requestAnimationFrame(cb),
    caf = (h) => globalThis.cancelAnimationFrame(h),
    pixelRatioCap = 1.5,
    compileTimeoutMs = COMPILE_TIMEOUT_MS,
  }) {
    this._raf = raf;
    this._caf = caf;
    this._cap = pixelRatioCap;
    this._compileTimeoutMs = compileTimeoutMs;
    const canvas = document.createElement('canvas');
    canvas.id = CANVAS_ID;
    canvas.style.display = 'none';
    container.appendChild(canvas);
    this._canvas = canvas;
    const make =
      createRenderer ??
      ((c) =>
        new THREE.WebGLRenderer({
          canvas: c,
          antialias: true,
          alpha: true,
          logarithmicDepthBuffer: false,
          powerPreference: 'high-performance',
        }));
    this._renderer = configureRenderer(make(canvas));
    // three gets WEBGL_lose_context on first ask and caches the answer; a lost context answers
    // null, so ask now, or forceContextRestore after a loss would do nothing.
    try {
      this._renderer.extensions?.get?.('WEBGL_lose_context');
    } catch {
      /* no extension: a lost context waits for the browser */
    }
    this._sceneApi = buildScene();

    this._onLost = (e) => {
      e.preventDefault();
      this.hide(); // a lost canvas shows as a white sheet with the browser's crash icon
      this._lost.forEach((cb) => cb());
      // The browser restores a context lost to a GPU reset by itself, but not one it evicted for
      // having too many (Chrome keeps 16): that one comes back only on request.
      this._restoreSoon();
    };
    this._onRestored = () => {
      this._gpu = undefined; // extensions must be fetched again on the restored context
      // PMREM targets are not re-uploaded by three after a restore: rebuild on next startLoop.
      this._sceneApi.resetEnvironment();
      this._restored.forEach((cb) => cb());
      this.requestFrame(); // a held frame was lost with the context
    };
    canvas.addEventListener('webglcontextlost', this._onLost);
    canvas.addEventListener('webglcontextrestored', this._onRestored);
  }

  get scene() {
    return this._sceneApi.scene;
  }
  get camera() {
    return this._sceneApi.camera;
  }
  /** Scene helpers: fitArea, shadowFor, releaseShadow, updateShadows. */
  get sceneApi() {
    return this._sceneApi;
  }
  get canvas() {
    return this._canvas;
  }
  /** Cube resolution for the next environment build (Task 7 sets it per tier). */
  set environmentResolution(n) {
    this._envResolution = n;
  }
  get isLooping() {
    return this._tick !== null;
  }
  /** P9-R18: dice at rest on screen, the loop paused until startLoop or requestFrame. */
  get isHolding() {
    return this._holding;
  }

  /**
   * P9-R18: while held, draw one more frame (the tick runs and may hold again); nothing while
   * looping (the loop draws anyway) or idle (nothing is shown). For changes to resting dice: a
   * resize, a tier or material change, a restored context.
   */
  requestFrame() {
    if (!this._holding || this._handle !== null || !this._tick) return;
    this._holding = false;
    this._handle = this._raf((now) => this._frame(now));
  }
  /** Rendered frames since construction (benchmark probe; one integer add per frame). */
  get frameCount() {
    return this._frameCount;
  }
  /**
   * Bumped only when the WebGLRenderer or the canvas is replaced. Nothing replaces them today (a
   * restored context reuses both, a resize only calls setSize), so it stays 0: a benchmark that
   * sees it change has caught a rebuild.
   */
  get generation() {
    return this._generation;
  }
  /** GPU resources three holds right now: { geometries, textures, programs }. */
  resourceCounts() {
    const info = this._renderer.info;
    return {
      geometries: info?.memory?.geometries ?? 0,
      textures: info?.memory?.textures ?? 0,
      programs: info?.programs?.length ?? 0,
    };
  }
  /** False when shaders compile on the main thread (no KHR_parallel_shader_compile), else true. */
  get parallelCompile() {
    try {
      return this._renderer.extensions?.has?.('KHR_parallel_shader_compile') !== false;
    } catch {
      return true;
    }
  }

  /** The underlying THREE.WebGLRenderer (for the GPU probe). */
  get glRenderer() {
    return this._renderer;
  }

  _pixelRatio() {
    return Math.min(globalThis.devicePixelRatio || 1, this._tierRatio, this._cap);
  }

  /** Hands three the pixel ratio when it changed; true if it did. */
  _setRatio() {
    const ratio = this._pixelRatio();
    if (ratio === this._ratio) return false;
    this._ratio = ratio;
    this._renderer.setPixelRatio(ratio);
    return true;
  }

  /**
   * Builds the environment at `resolution`, only while no dice are shown (or none exists yet):
   * its size is part of every program's key, so dice on screen would all recompile on the next
   * frame. A tier changed mid-roll takes its environment at the next roll or warm-up.
   */
  _syncEnvironment(resolution = this._envResolution) {
    if (this._renderer.isWebGLRenderer && (this._tick === null || !this.scene.environment)) {
      this._sceneApi.setEnvironment(this._renderer, { resolution });
    }
  }

  /**
   * Applies a quality tier (see quality.js TIERS); pixelRatioCap stays the upper bound. Values
   * that end up unchanged are left alone: high and ultra both clamp to the 1.5 cap, and a
   * setPixelRatio reallocates every render buffer. The environment is rebuilt lazily.
   */
  applyTier(tier) {
    this._tierRatio = tier.pixelRatio;
    this._envResolution = tier.envResolution;
    let changed = this._setRatio();
    if ('transmissionResolutionScale' in this._renderer && this._renderer.transmissionResolutionScale !== tier.transmissionScale) {
      this._renderer.transmissionResolutionScale = tier.transmissionScale;
      changed = true;
    }
    if (changed) this.requestFrame();
  }

  /** cb(info) when a shader fails to compile or link; info = { gl, program, vertexShader, fragmentShader, log }. */
  onShaderError(cb) {
    const debug = this._renderer.debug;
    if (!debug) return;
    debug.checkShaderErrors = true;
    debug.onShaderError = (gl, program, vertexShader, fragmentShader) => {
      let log = '';
      try {
        log = [
          gl.getProgramInfoLog?.(program),
          gl.getShaderInfoLog?.(vertexShader),
          gl.getShaderInfoLog?.(fragmentShader),
        ]
          .filter(Boolean)
          .join(' | ');
      } catch {
        // ignore: the callback still fires
      }
      cb({ gl, program, vertexShader, fragmentShader, log });
    };
  }

  /**
   * cb(ms, { interval, cpu, gpu }) per rendered frame: ms = max(tick + render wall time, rAF
   * interval capped at 100 ms); interval is undefined on a loop's first frame; gpu is the
   * latest resolved GPU timer query in ms (a few frames behind), or null without the timer.
   */
  onFrameTime(cb) {
    this._frameTime.push(cb);
  }

  /**
   * Compiles the given dice materials and their fade variants ahead of the first roll, via
   * compileAsync. The meshes live in a private scene that is never rendered; the real scene is
   * passed as compileAsync's targetScene so lights and environment match what rolls use.
   * No loop starts. Rejects (CompileAbortedError) when the context is lost mid-compile or the
   * compile outlasts compileTimeoutMs (10 s), so the caller's cleanup always runs.
   * `envResolution`: compile for that environment (a tier about to be applied) instead of the
   * current tier's; either way the environment changes only while no dice are shown.
   */
  async warmup(materials, geometry, keptFades = null, { envResolution } = {}) {
    if (!this._renderer.compileAsync) return;
    this._syncEnvironment(envResolution);
    // The DiceBox's kept fade clones stay alive (and so their programs); clones made here would
    // drop the fade programs again when disposed.
    const fades = keptFades ?? materials.map((m) => cloneForFade(m));
    try {
      await this._compileApart([...materials, ...fades].map((m) => new THREE.Mesh(geometry, m)));
    } finally {
      // dispose() on a clone only drops its own program refs; userData is shared and untouched.
      if (!keptFades) for (const f of fades) f.dispose();
    }
  }

  /**
   * Compiles the programs of objects that already live in the scene (the effect layer's
   * particle meshes), off the hot path and without starting a loop. Shallow clones (sharing
   * geometry and material, so the same programs) go in a private scene targeting the real one;
   * the originals are not moved. Rejects like warmup() on a context loss or a timeout.
   * @param {THREE.Object3D[]} objects
   */
  async warmObjects(objects) {
    return this._compileApart(objects.map((o) => o.clone(false)));
  }

  /**
   * Compiles meshes from a private scene that is never rendered, targeting the real one, then
   * uses each program once (getUniforms: three's first use, which asks the link status). Without
   * KHR_parallel_shader_compile three counts a program ready at once, and Firefox only compiles
   * it at that first use: a warmed fade program froze the page as the dice faded.
   */
  async _compileApart(meshes) {
    if (!this._renderer.compileAsync || !meshes.length) return;
    const tmp = new THREE.Scene();
    for (const m of meshes) {
      m.frustumCulled = false;
      tmp.add(m);
    }
    try {
      await compileGuarded(this._renderer, tmp, this.camera, this.scene, {
        canvas: this._canvas,
        timeoutMs: this._compileTimeoutMs,
      });
      for (const m of meshes) this._renderer.properties?.get(m.material)?.currentProgram?.getUniforms?.();
    } finally {
      tmp.clear();
    }
  }

  setArea({ left, top, width, height }) {
    const s = this._canvas.style;
    s.left = `${left}px`;
    s.top = `${top}px`;
    s.width = `${width}px`;
    s.height = `${height}px`;
    this._setRatio();
    this._renderer.setSize(width, height, false);
    this.requestFrame(); // setSize cleared the drawing buffer
  }

  /**
   * Runs rAF while tick(nowMs) returns true; 'hold' draws that frame and pauses with the dice
   * shown (P9-R18), anything falsy draws it and hides. Calling while looping just swaps the
   * tick; calling while held resumes.
   */
  startLoop(tick) {
    if (this.isContextLost) {
      // Never show a lost canvas; ask for it back (onRestored wakes the box).
      this._restoreSoon();
      return;
    }
    // Lazy GPU-only step, before the tick is set: dice already shown (held) keep their environment.
    this._syncEnvironment();
    this._tick = tick;
    if (this._handle !== null) return;
    this._holding = false;
    this._canvas.style.display = '';
    this._handle = this._raf((now) => this._frame(now));
  }

  _frame(now) {
    this._handle = null;
    const tick = this._tick;
    if (!tick) return;
    let again = false;
    const t0 = performance.now();
    const prev = this._lastFrameAt;
    this._lastFrameAt = now;
    try {
      again = tick(now);
    } finally {
      // Render the final frame too, then go idle when tick is done (or threw).
      try {
        this._sceneApi.updateShadows();
        this._timedRender();
        this._frameCount += 1;
        // CPU submit time alone misses GPU-bound frames: also take the rAF interval (capped).
        const cpu = performance.now() - t0;
        const interval = prev !== null && Number.isFinite(now - prev) ? Math.min(now - prev, 100) : undefined;
        const ms = interval === undefined ? cpu : Math.max(cpu, interval);
        const { gpu, pending } = this._pollGpuTime();
        const sample = { interval, cpu, gpu, ...(pending ? { gpuPending: true } : {}) };
        for (const cb of this._frameTime) cb(ms, sample);
      } finally {
        if (again === 'hold' && this._tick) {
          this._holding = true;
          this._lastFrameAt = null; // the pause is not a slow frame for the adaptive quality
        } else if (again && this._tick) this._handle = this._raf((t) => this._frame(t));
        else this.hide();
      }
    }
  }

  /** The GPU timer (EXT_disjoint_timer_query_webgl2), looked up once; null when unavailable. */
  _timer() {
    if (this._gpu === undefined) {
      try {
        const gl = this._renderer.getContext?.();
        const ext = gl?.getExtension?.('EXT_disjoint_timer_query_webgl2');
        this._gpu = ext ? { gl, ext } : null;
      } catch {
        this._gpu = null;
      }
    }
    return this._gpu;
  }

  /** Renders the frame, inside a GPU timer query when the extension exists (P2-R13). */
  _timedRender() {
    const t = this._queries.length < MAX_PENDING_QUERIES ? this._timer() : null;
    let q = null;
    if (t) {
      try {
        q = t.gl.createQuery();
        t.gl.beginQuery(t.ext.TIME_ELAPSED_EXT, q);
      } catch {
        q = null;
      }
    }
    try {
      this._renderer.render(this.scene, this.camera);
    } finally {
      if (q) {
        try {
          t.gl.endQuery(t.ext.TIME_ELAPSED_EXT);
          this._queries.push(q);
        } catch {
          // a failed query is simply not measured
        }
      }
    }
  }

  /**
   * {gpu, pending}: the GPU ms of a query that resolved now (a few frames behind; non-blocking),
   * else pending; gpu null without a timer. A disjoint event (e.g. a GPU clock change)
   * invalidates every pending result.
   */
  _pollGpuTime() {
    // P9-R19: a GPU time is reported once, on the frame its query resolves. The latest result
    // used to be repeated on every frame until the next one arrived (a few frames later), so one
    // slow GPU frame counted several times in the quality window and could drop a tier.
    const t = this._gpu;
    if (!t) return { gpu: null, pending: false }; // no timer: the EMA path judges
    let fresh;
    if (this._queries.length) {
      const { gl, ext } = t;
      try {
        if (gl.getParameter(ext.GPU_DISJOINT_EXT)) {
          this._dropQueries();
        } else {
          while (this._queries.length && gl.getQueryParameter(this._queries[0], gl.QUERY_RESULT_AVAILABLE)) {
            const q = this._queries.shift();
            fresh = Number(gl.getQueryParameter(q, gl.QUERY_RESULT)) / 1e6;
            gl.deleteQuery(q);
          }
        }
      } catch {
        this._dropQueries();
      }
    }
    return Number.isFinite(fresh) ? { gpu: fresh, pending: false } : { gpu: undefined, pending: true };
  }

  _dropQueries() {
    const gl = this._gpu?.gl;
    for (const q of this._queries.splice(0)) {
      try {
        gl?.deleteQuery(q);
      } catch {
        // context lost: nothing to free
      }
    }
  }

  _stop() {
    if (this._handle !== null) this._caf(this._handle);
    this._handle = null;
    this._tick = null;
    this._holding = false;
    this._lastFrameAt = null;
    this._dropQueries(); // idle: no query left pending, and no stale GPU time for the next roll
  }

  hide() {
    this._stop();
    this._canvas.style.display = 'none';
  }

  /** True while the WebGL context is lost (false for a renderer without a context, as in tests). */
  get isContextLost() {
    try {
      return !!this._renderer.getContext?.()?.isContextLost?.();
    } catch {
      return false;
    }
  }

  _restoreTimer = null;
  _restoreSoon() {
    if (this._restoreTimer !== null) return;
    this._restoreTimer = setTimeout(() => {
      this._restoreTimer = null;
      // three keeps WEBGL_lose_context from before the loss (a lost context hands out no
      // extensions); restoring a context that is not lost, or one the browser will not give
      // back, is a no-op or a GL error, never a throw we need.
      if (this.isContextLost) {
        try {
          this._renderer.forceContextRestore?.();
        } catch {
          /* the browser keeps it lost; the next roll asks again */
        }
      }
    }, RESTORE_DELAY_MS);
  }

  onContextLost(cb) {
    this._lost.push(cb);
  }
  onContextRestored(cb) {
    this._restored.push(cb);
  }

  dispose() {
    clearTimeout(this._restoreTimer);
    this._restoreTimer = null;
    this.hide();
    this._canvas.removeEventListener('webglcontextlost', this._onLost);
    this._canvas.removeEventListener('webglcontextrestored', this._onRestored);
    this._sceneApi.dispose();
    this._renderer.dispose();
    this._canvas.remove();
  }
}
