// The live preview's motion: a living inside steps as on a roll (insideMotion), and a module set's
// DiceSystem sees its die spawn and despawn (finding 4 of the performance audit).
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { parseAtlas } from '../../src/render/sdf-atlas.js';
import { buildScene } from '../../src/render/scene.js';
import { createThumbnailer } from '../../src/themes/thumbnailer.js';
import { LOOKS } from '../../src/look/looks.js';
import { _setLookExtrasImport, requestLookExtras } from '../../src/render/extras-loader.js';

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

const smoke = {
  id: 'smoke',
  appearance: {
    ...LOOKS['smoke-swirl'].appearance,
    interior: { type: 'smoke', colors: ['#e8eaf0', '#7a8090'], density: 0.6 },
  },
};

function setup({ reduced = false, systemFor = () => null, insideMotion = () => true } = {}) {
  const drawn = []; // the die mesh of each render
  const renderer = {
    domElement: { addEventListener() {}, removeEventListener() {}, toBlob: (cb) => cb({}) },
    toneMapping: 0,
    setPixelRatio() {},
    setSize() {},
    setClearColor() {},
    render: vi.fn((scene) => drawn.push(scene.children.find((c) => c.isMesh && c.material.userData?.uniforms) ?? null)),
    dispose() {},
  };
  let id = 0;
  const warn = vi.fn();
  const pending = new Map();
  const t = createThumbnailer({
    atlas,
    createRenderer: () => renderer,
    idle: (cb) => setTimeout(cb, 0),
    warn,
    createScene,
    raf: (cb) => (pending.set(++id, cb), id),
    caf: (i) => pending.delete(i),
    doc: { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} },
    reducedMotion: () => reduced,
    systemFor,
    insideMotion,
  });
  let now = 0;
  const step = (ms = 100) => {
    now += ms;
    const cbs = [...pending.values()];
    pending.clear();
    for (const cb of cbs) cb(now);
  };
  return { t, renderer, drawn, step, pending, warn };
}

const target = () => ({ width: 64, height: 64, getContext: () => ({ clearRect() {}, drawImage() {} }), addEventListener() {}, removeEventListener() {} });

describe('a living inside moves in the preview', () => {
  beforeAll(async () => {
    _setLookExtrasImport(() => import('../../src/render/extras/look-extras.js'));
    expect(await requestLookExtras()).toBeTruthy();
  });

  test('a resin + smoke look steps its motion uniforms every tick, held still', () => {
    const s = setup();
    const p = s.t.preview(target(), smoke, 'd20');
    const u = s.drawn[0].material.userData.uniforms;
    expect(u.uInteriorTime).toBeDefined();
    p.setRotation({ yaw: 0, pitch: 0 }); // held: the turn itself does not move
    s.step(16);
    const t1 = u.uInteriorTime.value;
    for (let i = 0; i < 30; i++) s.step(16); // ~500 ms
    expect(u.uInteriorTime.value).toBeGreaterThan(t1);
    expect(s.drawn.at(-1).material.userData.uniforms).toBe(u); // its own material: nothing isolated
    p.stop();
    s.t.dispose();
  });

  test('reduced motion keeps the still preview: no loop, the inside never steps', () => {
    const s = setup({ reduced: true });
    const p = s.t.preview(target(), smoke, 'd20');
    expect(s.pending.size).toBe(0);
    const u = s.drawn[0].material.userData.uniforms;
    p.setRotation({ yaw: 1 }); // a still frame
    expect(u.uInteriorTime?.value ?? 0).toBe(0);
    p.stop();
    s.t.dispose();
  });

  test('the living-insides setting off: the preview draws the still inside', () => {
    const s = setup({ insideMotion: () => false });
    const p = s.t.preview(target(), smoke, 'd20');
    s.step(16);
    s.step(16);
    expect(s.drawn.at(-1).material.userData.uniforms.uInteriorTime).toBeUndefined();
    p.stop();
    s.t.dispose();
  });

  test('a look whose inside does not move steps nothing', async () => {
    const extras = await requestLookExtras();
    const frame = vi.spyOn(extras.insideMotion, 'frame');
    const s = setup();
    const p = s.t.preview(target(), { id: 'plain', appearance: LOOKS['dwarven-brass'].appearance }, 'd20');
    s.step(16);
    expect(frame).not.toHaveBeenCalled();
    p.stop();
    s.t.dispose();
    frame.mockRestore();
  });

  test('the preview hands insideMotion a one-die playing roll: outer and inner quaternions, an isolate shim', async () => {
    const extras = await requestLookExtras();
    const frame = vi.spyOn(extras.insideMotion, 'frame');
    const s = setup();
    const p = s.t.preview(target(), smoke, 'd20');
    s.step(16);
    expect(frame).toHaveBeenCalledTimes(1);
    const [box, roll, now] = frame.mock.calls[0];
    expect(roll.phase).toBe('playing');
    expect(roll.dice).toHaveLength(1);
    const die = roll.dice[0];
    expect(die.inner).toBe(s.drawn.at(-1));
    expect(die.outer.quaternion).toMatchObject({ x: 0, y: 0, z: 0, w: 1 });
    expect(box.isolate(die)).toBe(die.inner.material.userData.uniforms);
    expect(now).toBe(16);
    p.stop();
    s.t.dispose();
    frame.mockRestore();
  });
});

describe('a module set preview spawns its die on its DiceSystem', () => {
  const system = () => {
    const events = [];
    return {
      events,
      fire: vi.fn((type, e) => events.push({ type, dice: e.dice, mesh: e.dice?.mesh, system: e.system })),
    };
  };
  const set = { id: 'irl', kind: 'system', key: 'irl-aelar', appearance: LOOKS['dwarven-brass'].appearance };

  test('SPAWN after the die is built (dice.mesh is the drawn mesh), DESPAWN on stop', () => {
    const sys = system();
    const s = setup({ systemFor: (id) => (id === 'irl-aelar' ? sys : null) });
    const p = s.t.preview(target(), set, 'd20');
    expect(sys.events).toHaveLength(1);
    expect(sys.events[0]).toMatchObject({ type: 0, system: 'irl-aelar' });
    expect(sys.events[0].dice[0]).toEqual({ type: 'd20' });
    expect(sys.events[0].mesh).toBe(s.drawn[0]);
    p.stop();
    expect(sys.events.map((e) => e.type)).toEqual([0, 4]);
    expect(sys.events[1].dice).toEqual([{ type: 'd20' }]);
    s.t.dispose();
  });

  test('a rebuilt die (update) despawns the old one and spawns the new one; a copy the spawn put on it is freed', () => {
    const sys = system();
    const copies = [];
    sys.fire.mockImplementation((type, e) => {
      sys.events.push({ type });
      if (type === 0) {
        const copy = e.dice.mesh.material.clone();
        copy.dispose = vi.fn();
        copies.push(copy);
        e.dice.mesh.material = copy; // irl-dice-packs' glass dresses the die in its own copy
      }
    });
    const s = setup({ systemFor: () => sys });
    const p = s.t.preview(target(), set, 'd20');
    p.update(set, 'd6');
    s.step(16); // the loop builds the new die on its next tick
    expect(sys.events.map((e) => e.type)).toEqual([0, 4, 0]);
    expect(copies[0].dispose).toHaveBeenCalledTimes(1);
    p.stop();
    expect(copies[1].dispose).toHaveBeenCalledTimes(1);
    s.t.dispose();
  });

  test('a throwing listener warns once and the preview goes on', () => {
    const sys = { fire: vi.fn(() => { throw new Error('boom'); }) };
    const s = setup({ systemFor: () => sys });
    const p = s.t.preview(target(), set, 'd20');
    expect(p.active).toBe(true);
    p.update(set, 'd6');
    s.step(16); // the loop builds the new die on its next tick
    p.stop();
    expect(sys.fire).toHaveBeenCalledTimes(4); // spawn, despawn, spawn, despawn
    expect(s.warn).toHaveBeenCalledTimes(1);
    s.t.dispose();
  });
});
