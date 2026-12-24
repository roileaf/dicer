import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { restFrame } from '../../src/pet/chunk/accessories.js';
import { createWardrobe } from '../../src/v2/pets/wardrobe.js';

const settle = () => new Promise((done) => setTimeout(done, 5));

function creature() {
  const root = new THREE.Group();
  const head = new THREE.Bone();
  head.name = 'head';
  head.position.y = 1;
  root.add(head, new THREE.Mesh(new THREE.BoxGeometry(1, 1.5, 1)));
  const c = { root, height: 1.5 };
  restFrame(c);
  return c;
}
const hat = (id, extra = {}) => ({
  id,
  slot: 'head',
  model: `${id}.glb`,
  scale: 1,
  offset: null,
  tilt: null,
  bone: null,
  kinds: null,
  when: null,
  ...extra,
});
const model = () => new THREE.Group().add(new THREE.Mesh(new THREE.ConeGeometry(1, 2)));
const worn = (c) => {
  let n = 0;
  c.root.traverse((o) => (n += o.name === 'dicerAccessory' ? 1 : 0));
  return n;
};

afterEach(() => vi.restoreAllMocks());

describe('v2 pet accessories', () => {
  function setup(list, load = vi.fn(async () => model())) {
    const accessories = new Map(list.map((a) => [a.id, a]));
    const state = { allowed: true };
    const onLoaded = vi.fn();
    const wardrobe = createWardrobe({ allowed: () => state.allowed, load, onLoaded, accessories });
    return { accessories, state, onLoaded, wardrobe, load };
  }

  it('loads a model once, then puts it on, and takes it off when it should not be worn', async () => {
    let season = true;
    const t = setup([hat('a', { when: () => season })]);
    const c = creature();
    expect(t.wardrobe.dress(c, 'cat')).toBe(false);
    await settle();
    expect(t.onLoaded).toHaveBeenCalledTimes(1);
    expect(t.wardrobe.dress(c, 'cat')).toBe(true);
    expect(worn(c)).toBe(1);
    expect(t.wardrobe.dress(c, 'cat')).toBe(false);
    season = false;
    expect(t.wardrobe.dress(c, 'cat')).toBe(true);
    expect(worn(c)).toBe(0);
    season = true;
    t.wardrobe.dress(c, 'cat');
    t.state.allowed = false;
    t.wardrobe.dress(c, 'cat');
    expect(worn(c)).toBe(0);
    expect(t.load).toHaveBeenCalledTimes(1);
  });

  it('warns once about a model that does not load, and tries again after a change', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const load = vi.fn(async () => {
      throw new Error('404');
    });
    const t = setup([hat('a')], load);
    const c = creature();
    t.wardrobe.dress(c, 'cat');
    await settle();
    t.wardrobe.dress(c, 'cat');
    expect(load).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    t.wardrobe.tidy();
    t.wardrobe.dress(c, 'cat');
    await settle();
    expect(load).toHaveBeenCalledTimes(2);
  });
});
