// Theme-browser thumbnail speed (finding 5 of the performance audit): a shared store, programs kept
// between thumbnails, compileAsync first, no thumbnails while dice roll, the chain moving on once a
// canvas is copied.
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { parseAtlas } from '../../src/render/sdf-atlas.js';
import { buildScene } from '../../src/render/scene.js';
import { createThumbnailer } from '../../src/themes/thumbnailer.js';
import { createThumbStore } from '../../src/themes/thumb-store.js';
import { BUILTIN_THEMES } from '../../src/themes/themes.js';
import { createDiceMaterial } from '../../src/render/dice-material.js';

vi.mock('../../src/render/dice-material.js', async (importOriginal) => {
  const mod = await importOriginal();
  return { ...mod, createDiceMaterial: vi.fn(mod.createDiceMaterial) };
});

const atlas = {
  ...parseAtlas(JSON.parse(readFileSync('assets/fonts/digits.json', 'utf8'))),
  texture: new THREE.Texture(),
};
class FakePMREM {
  fromScene() {
    return { texture: new THREE.Texture(), dispose() {} };
  }
  dispose() {}
}
const createScene = () => buildScene({ PMREMGenerator: FakePMREM });
const theme = (i = 0) => BUILTIN_THEMES[i];

function rig({ compile = false } = {}) {
  const canvas = { addEventListener() {}, removeEventListener() {}, toBlob: (cb) => cb({ png: true }) };
  const renderer = {
    domElement: canvas,
    toneMapping: 0,
    setPixelRatio() {},
    setSize() {},
    setClearColor() {},
    render: vi.fn(),
    dispose: vi.fn(),
    forceContextLoss() {},
  };
  if (compile) renderer.compileAsync = vi.fn(async () => {});
  return { canvas, renderer };
}

function make({ r = rig(), ...opts } = {}) {
  const warn = vi.fn();
  const t = createThumbnailer({ atlas, createRenderer: () => r.renderer, idle: (cb) => setTimeout(cb, 0), warn, createScene, ...opts });
  return { t, r, warn };
}

let urlN;
beforeEach(() => {
  urlN = 0;
  globalThis.URL.createObjectURL = vi.fn(() => `blob:p${++urlN}`);
  globalThis.URL.revokeObjectURL = vi.fn();
  createDiceMaterial.mockClear();
});

describe('a shared store', () => {
  test('a second thumbnailer (a reopened browser) gets the URL at once and renders nothing; dispose revokes none of it', async () => {
    const store = createThumbStore({ disk: null });
    const a = make({ store });
    const url = await a.t.thumbnail(theme(), 'd20');
    a.t.dispose();
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    const b = make({ store });
    expect(b.t.cached(theme(), 'd20')).toBe(url);
    expect(await b.t.thumbnail(theme(), 'd20')).toBe(url);
    expect(b.r.renderer.render).not.toHaveBeenCalled();
    b.t.dispose();
  });

  test('an image stored on disk (a reloaded page) is loaded, not drawn; a miss draws and stores it', async () => {
    const files = new Map();
    const disk = { get: vi.fn(async (id) => files.get(id) ?? null), put: vi.fn(async (id, b) => files.set(id, b)), prune() {} };
    const first = make({ store: createThumbStore({ disk, signature: () => 'v', later() {} }) });
    await first.t.thumbnail(theme(), 'd20');
    expect(first.r.renderer.render).toHaveBeenCalledTimes(1);
    expect(disk.put).toHaveBeenCalledTimes(1);
    first.t.dispose();
    const second = make({ store: createThumbStore({ disk, signature: () => 'v', later() {} }) });
    expect(second.t.cached(theme(), 'd20')).toBeNull();
    const url = await second.t.thumbnail(theme(), 'd20');
    expect(url).toMatch(/^blob:/);
    expect(second.r.renderer.render).not.toHaveBeenCalled();
    second.t.dispose();
  });

  test('without a store, dispose still revokes the thumbnailer\'s own URLs', async () => {
    const { t } = make();
    const url = await t.thumbnail(theme(), 'd20');
    expect(t.cached(theme(), 'd20')).toBe(url);
    t.dispose();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(url);
  });
});

describe('programs', () => {
  test('compileAsync compiles a new program before the first render, off the shared scene; a kept program is not compiled again', async () => {
    const r = rig({ compile: true });
    const order = [];
    let sceneAtCompile = null;
    r.renderer.compileAsync.mockImplementation(async (scene) => {
      order.push('compile');
      sceneAtCompile = scene;
    });
    r.renderer.render.mockImplementation((scene) => order.push(scene === sceneAtCompile ? 'render-private' : 'render'));
    const { t } = make({ r });
    await t.thumbnail(theme(), 'd20');
    expect(order).toEqual(['compile', 'render']);
    expect(sceneAtCompile.children.filter((c) => c.isMesh)).toHaveLength(0); // the die left the private stage
    await t.thumbnail(theme(), 'd6'); // the same look: the same program, kept
    expect(r.renderer.compileAsync).toHaveBeenCalledTimes(1);
    expect(r.renderer.render).toHaveBeenCalledTimes(2);
    t.dispose();
  });

  test('a compile that fails or never ends still draws the thumbnail', async () => {
    const r = rig({ compile: true });
    r.renderer.compileAsync.mockRejectedValue(new Error('nope'));
    const { t } = make({ r });
    expect(await t.thumbnail(theme(), 'd20')).toBe('blob:p1');
    expect(r.renderer.render).toHaveBeenCalledTimes(1);
    t.dispose();
  });

  test('dispose during a compile frees everything and resolves null', async () => {
    const r = rig({ compile: true });
    let finish;
    r.renderer.compileAsync.mockImplementation(() => new Promise((res) => (finish = res)));
    const { t } = make({ r });
    const p = t.thumbnail(theme(), 'd20');
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    t.dispose();
    finish();
    expect(await p).toBeNull();
    expect(r.renderer.render).not.toHaveBeenCalled();
  });

  test('one material per program is kept, at most 16: the least recently used is freed', async () => {
    const real = createDiceMaterial.getMockImplementation();
    const made = [];
    createDiceMaterial.mockImplementation((...a) => {
      const m = real(...a);
      const n = made.length;
      m.customProgramCacheKey = () => `prog-${n}`;
      m.dispose = vi.fn();
      made.push(m);
      return m;
    });
    const { t } = make();
    for (let i = 0; i < 17; i++) await t.thumbnail({ ...theme(), appearance: { ...theme().appearance, body: { ...theme().appearance.body, color: `#0000${String(i + 10).padStart(2, '0')}` } } }, 'd20');
    expect(made).toHaveLength(17);
    expect(made[0].dispose).toHaveBeenCalledTimes(1);
    expect(made.slice(1).every((m) => m.dispose.mock.calls.length === 0)).toBe(true);
    t.dispose();
    expect(made.every((m) => m.dispose.mock.calls.length === 1)).toBe(true);
    createDiceMaterial.mockImplementation(real);
  });
});

describe('scheduling', () => {
  test('no thumbnail draws while dice roll on the table; it draws once they are gone', async () => {
    let rolls = 1;
    const waits = [];
    const { t, r } = make({ rolling: () => rolls > 0, rollWait: (cb) => waits.push(cb) });
    const p = t.thumbnail(theme(), 'd20');
    await vi.waitFor(() => expect(waits).toHaveLength(1));
    expect(r.renderer.render).not.toHaveBeenCalled();
    waits.shift()(); // still rolling
    await vi.waitFor(() => expect(waits).toHaveLength(1));
    rolls = 0;
    waits.shift()();
    expect(await p).toBe('blob:p1');
    expect(r.renderer.render).toHaveBeenCalledTimes(1);
    t.dispose();
  });

  test('the next thumbnail draws while the last one still encodes', async () => {
    const r = rig();
    const pending = [];
    r.canvas.toBlob = (cb) => pending.push(cb);
    const { t } = make({ r });
    const a = t.thumbnail(theme(0), 'd20');
    const b = t.thumbnail(theme(1), 'd20');
    await vi.waitFor(() => expect(r.renderer.render).toHaveBeenCalledTimes(2));
    expect(pending).toHaveLength(2);
    pending[1]({});
    pending[0]({});
    expect(await a).toBe('blob:p2');
    expect(await b).toBe('blob:p1');
    t.dispose();
  });
});
