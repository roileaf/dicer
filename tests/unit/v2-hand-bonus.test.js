// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { bonusText, flatBonus } from '../../src/core/flat-bonus.js';
import { flatBonus as v1FlatBonus } from '../../src/hand/chunk/overlay.js';
import {
  badgeSpot,
  createHandBonus,
  handBonus,
  pendingBonus,
  registerHandBonus,
  untouched,
  waitingDice,
} from '../../src/v2/tray/hand-bonus.js';

function die(pendingId, x = 0, extra = {}) {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1));
  mesh.geometry.computeBoundingSphere();
  mesh.position.set(x, 0, 0);
  mesh.userData.guestPendingId = pendingId;
  mesh.updateMatrixWorld(true);
  return Object.assign(mesh, extra);
}

function world({ formula = '1d20 + 5', userId = 'me', dice = [], held = [] } = {}) {
  const camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 100);
  camera.position.set(0, 0, 50);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  const canvas = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }) };
  const game = {
    user: { id: 'me' },
    dice3d: {
      pendingThrows: { pending: new Map([['m1', { userId, formula }]]) },
      box: {
        camera,
        renderer: { domElement: canvas },
        persistentDiceList: dice,
        inputHandler: { mouse: { heldPersistentDice: held, pendingThrowDice: [] } },
      },
    },
  };
  const frames = [];
  return {
    game,
    doc: document,
    raf: (fn) => frames.push(fn),
    caf: vi.fn(),
    frames,
  };
}

describe('the roll bonus beside the dice of a hand throw', () => {
  it('reads the flat bonus of a formula, as Dicer 1 did', () => {
    expect(flatBonus('1d20 + 5')).toBe(5);
    expect(flatBonus('2d6 - 1')).toBe(-1);
    expect(flatBonus('1d20')).toBe(0);
    expect(flatBonus('2d6 * 2')).toBe(0);
    expect(v1FlatBonus).toBe(flatBonus);
    expect(bonusText(5)).toBe('+5');
    expect(bonusText(-1)).toBe('\u22121');
    expect(bonusText(0)).toBe('');
  });

  it('is only for the roller, and only with a bonus', () => {
    expect(pendingBonus('m1', world())).toBe(5);
    expect(pendingBonus('m1', world({ userId: 'other' }))).toBe(0);
    expect(pendingBonus('m2', world())).toBe(0);
    const badges = createHandBonus(world({ formula: '1d20' }));
    expect(badges.open('m1')).toBe(false);
    expect(document.querySelector('.dicer-hand-bonus-v2')).toBeNull();
  });

  it('stands to the right of the waiting dice, at their height', () => {
    const w = world({ dice: [die('m1', -2), die('m1', 2), die('m9', 8)] });
    const spot = badgeSpot(waitingDice('m1', w), w);
    expect(spot.x).toBeCloseTo(100 + 30 + 10, 5);
    expect(spot.y).toBeCloseTo(100, 5);
  });

  it('follows the new dice and the glowing table dice the roll can use', () => {
    const own = die(null, 4);
    const w = world({ dice: [own, die(null, -4)] });
    w.game.dice3d.box.outlines = { eligible: [own] };
    expect(waitingDice('m1', w)).toEqual([own]);
    const guest = die('m1', 0);
    w.game.dice3d.box.persistentDiceList.push(guest);
    expect(waitingDice('m1', w)).toEqual([own, guest]);
  });

  it('hides while the dice are held or thrown, and goes away when the throw closes', () => {
    const a = die('m1', 0);
    const w = world({ dice: [a] });
    const badges = createHandBonus(w);
    expect(badges.open('m1')).toBe(true);
    const el = document.querySelector('.dicer-hand-bonus-v2');
    expect(el.textContent).toBe('+5');
    expect(el.hidden).toBe(false);
    w.game.dice3d.box.inputHandler.mouse.heldPersistentDice.push(a);
    w.frames.shift()();
    expect(el.hidden).toBe(true);
    w.game.dice3d.box.inputHandler.mouse.heldPersistentDice.length = 0;
    a.persistentThrow = {};
    w.frames.shift()();
    expect(el.hidden).toBe(true);
    expect(badges.close('m1')).toBe(true);
    expect(w.caf).toHaveBeenCalled();
    expect(document.querySelector('.dicer-hand-bonus-v2')).toBeNull();
  });

  it('shows nothing and does not throw when Dice So Nice lacks what it reads', () => {
    const w = world({ dice: [die('m1', 0)] });
    delete w.game.dice3d.box.camera;
    const badges = createHandBonus(w);
    expect(badges.open('m1')).toBe(true);
    expect(document.querySelector('.dicer-hand-bonus-v2').hidden).toBe(true);
    badges.close('m1');
    expect(waitingDice('m1', { game: {} })).toEqual([]);
    expect(pendingBonus('m1', { game: {} })).toBe(0);
    const hooks = { on: vi.fn() };
    const bad = registerHandBonus(hooks, {
      open: () => {
        throw new Error('x');
      },
      close: () => {},
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(() => hooks.on.mock.calls[0][1]('m1')).not.toThrow();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    expect(bad).toBeTruthy();
  });

  it('stands beside the dice of a Dicer hand throw until one is picked up or thrown', () => {
    const a = die(null, -2);
    const b = die(null, 2);
    const w = world({ dice: [a, b] });
    const dice = untouched([a, b], w);
    const badges = createHandBonus(w);
    expect(badges.show('h1', 0, dice)).toBe(false);
    expect(badges.show('h1', 13, dice)).toBe(true);
    const el = document.querySelector('.dicer-hand-bonus-v2');
    expect(el.textContent).toBe('+13');
    expect(el.hidden).toBe(false);
    w.game.dice3d.box.inputHandler.mouse.heldPersistentDice.push(a);
    w.frames.shift()();
    expect(el.hidden).toBe(true);
    w.game.dice3d.box.inputHandler.mouse.heldPersistentDice.length = 0;
    w.frames.shift()();
    expect(el.hidden).toBe(true);
    expect(dice()).toEqual([]);
    expect(badges.close('h1')).toBe(true);
    expect(document.querySelector('.dicer-hand-bonus-v2')).toBeNull();
    expect(handBonus()).toBe(handBonus());
  });
});
