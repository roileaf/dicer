// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  arrowOf,
  AWAY,
  createPullTab,
  edgePoint,
  hideIdleLayer,
  nearestEdge,
  placeOf,
  setTrayShow,
  TRAY_ID,
  trayShow,
  tuckButton,
  turnOf,
} from '../../src/v2/tray/tuck.js';

function fakeGame({ table = { enabled: true, show: 'always' }, win = {}, own = {} } = {}) {
  const values = new Map([
    ['tableTray', table],
    ['trayWindow', win],
  ]);
  const flags = { settings: { ...own } };
  return {
    values,
    flags,
    settings: {
      get: (_m, key) => values.get(key),
      set: vi.fn(async (_m, key, value) => values.set(key, value)),
    },
    user: {
      getFlag: (_m, key) => flags[key],
      setFlag: vi.fn(async (_m, key, value) => (flags[key] = { ...flags[key], ...value })),
    },
    i18n: { localize: (k) => k },
    dice3d: { _applyRollArea: vi.fn() },
  };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('tucking the Dice So Nice table tray away', () => {
  it('reads what this player sees, as Dice So Nice does', () => {
    expect(trayShow({ game: fakeGame() })).toBe('always');
    expect(trayShow({ game: fakeGame({ table: { enabled: false } }) })).toBe('off');
    expect(trayShow({ game: fakeGame({ win: { state: 'closed' } }) })).toBe('off');
    expect(
      trayShow({ game: fakeGame({ win: { state: 'open' }, own: { trayShow: 'rolling' } }) }),
    ).toBe('rolling');
  });

  it("tucks the player's own tray, and brings back the table's", async () => {
    const game = fakeGame({ win: { position: { left: 1 } } });
    await setTrayShow('rolling', { game });
    expect(game.flags.settings.trayShow).toBe('rolling');
    expect(game.values.get('trayWindow')).toEqual({ position: { left: 1 }, state: 'open' });
    expect(trayShow({ game })).toBe('rolling');
    await setTrayShow('always', { game });
    expect(game.values.get('trayWindow').state).toBe('follow');
    expect(trayShow({ game })).toBe('always');
  });

  it('follows the table when the table already slides in only during rolls', async () => {
    const game = fakeGame({ table: { enabled: true, show: 'rolling' }, win: { state: 'open' } });
    await setTrayShow('rolling', { game });
    expect(game.values.get('trayWindow').state).toBe('follow');
    expect(game.user.setFlag).not.toHaveBeenCalled();
  });

  it('puts a tuck button in the tray header while the tray is always shown', async () => {
    const game = fakeGame();
    const tray = document.createElement('div');
    tray.innerHTML =
      '<header class="window-header"><span class="dsn-tray-controls"></span></header>';
    const button = tuckButton(tray, { game });
    expect(button.parentElement.className).toBe('dsn-tray-controls');
    expect(button.hidden).toBe(false);
    expect(tuckButton(tray, { game })).toBe(button);
    button.click();
    await vi.waitFor(() => expect(game.flags.settings.trayShow).toBe('rolling'));
    const back = tuckButton(tray, { game });
    expect(back.hidden).toBe(false);
    expect(back.classList.contains('fa-angles-up')).toBe(true);
    expect(back.dataset.tooltip).toBe('DICER.DiceTray.Untuck');
    back.click();
    await vi.waitFor(() => expect(trayShow({ game })).toBe('always'));
    expect(tuckButton(tray, { game }).classList.contains('fa-angles-down')).toBe(true);
  });

  it('hides an idle 3D layer at once when the tray is tucked', async () => {
    const game = fakeGame();
    game.dice3d = {
      _applyRollArea: vi.fn(),
      _hideCanvas: vi.fn(),
      box: { rolling: false, keepsCanvas: true, persistentDiceList: [] },
    };
    await setTrayShow('rolling', { game });
    expect(game.dice3d._hideCanvas).toHaveBeenCalledTimes(1);
  });

  it('leaves the layer to Dice So Nice while dice roll, lie on the board or wait for a hand throw', () => {
    const hide = vi.fn();
    const at = (box, pending = 0) =>
      hideIdleLayer({
        game: { dice3d: { _hideCanvas: hide, box, pendingThrows: { pending: { size: pending } } } },
      });
    expect(at({ rolling: true })).toBe(false);
    expect(at({ rolling: false, persistentDiceList: [{}] })).toBe(false);
    expect(at({ rolling: false, tabletopObjects: { hasPersistent: () => true } })).toBe(false);
    expect(at({ rolling: false }, 1)).toBe(false);
    expect(at(null)).toBe(false);
    expect(hideIdleLayer({ game: { dice3d: { box: { rolling: false } } } })).toBe(false);
    expect(hide).not.toHaveBeenCalled();
    expect(at({ rolling: false, keepsCanvas: true, persistentDiceList: [] })).toBe(true);
  });

  it('shows a pull tab only while a tucked tray is out of sight', async () => {
    const game = fakeGame({ win: { state: 'open' }, own: { trayShow: 'rolling' } });
    const tray = document.createElement('div');
    tray.id = TRAY_ID;
    document.body.append(tray);
    const pull = createPullTab({ game, doc: document });
    expect(pull.paint()).toBe(false);
    tray.classList.add(AWAY);
    expect(pull.paint()).toBe(true);
    expect(pull.element.hidden).toBe(false);
    pull.element.click();
    await vi.waitFor(() => expect(trayShow({ game })).toBe('always'));
    expect(pull.paint()).toBe(false);
    expect(pull.element.hidden).toBe(true);
  });
});

describe('moving the pull tab', () => {
  it('snaps to the nearest edge of the screen', () => {
    expect(nearestEdge(500, 790, 1000, 800)).toEqual({ edge: 'bottom', at: 0.5 });
    expect(nearestEdge(250, 5, 1000, 800)).toEqual({ edge: 'top', at: 0.25 });
    expect(nearestEdge(3, 400, 1000, 800)).toEqual({ edge: 'left', at: 0.5 });
    expect(nearestEdge(990, 200, 1000, 800)).toEqual({ edge: 'right', at: 0.25 });
    expect(nearestEdge(-40, 500, 1000, 800).edge).toBe('left');
  });

  it('turns so its arrow points into the screen', () => {
    expect(['bottom', 'top', 'left', 'right'].map(arrowOf)).toEqual([
      'up',
      'down',
      'right',
      'left',
    ]);
    expect(['bottom', 'top', 'left', 'right'].map(turnOf)).toEqual([0, 180, 90, -90]);
  });

  it('sits flush on its edge and stays on screen', () => {
    expect(edgePoint({ edge: 'bottom', at: 0.5 }, 1000, 800)).toEqual({ left: 500, top: 800 });
    expect(edgePoint({ edge: 'top', at: 0 }, 1000, 800)).toEqual({ left: 30, top: 0 });
    expect(edgePoint({ edge: 'left', at: 1 }, 1000, 800)).toEqual({ left: 0, top: 760 });
    expect(edgePoint({ edge: 'right', at: 0.25 }, 1000, 800)).toEqual({ left: 1000, top: 200 });
  });

  it('reads an old place as the nearest edge', () => {
    const game = fakeGame();
    game.values.set('pullTabPlace', { x: 0.02, y: 0.5 });
    expect(placeOf(game)).toEqual({ edge: 'left', at: 0.5 });
    game.values.set('pullTabPlace', { x: 0.7, y: 0.99 });
    expect(placeOf(game)).toEqual({ edge: 'bottom', at: 0.7 });
    game.values.set('pullTabPlace', { edge: 'right', at: 1.4 });
    expect(placeOf(game)).toEqual({ edge: 'right', at: 1 });
    game.values.set('pullTabPlace', { edge: 'middle', at: 0.5 });
    expect(placeOf(game)).toBeNull();
  });

  it('goes where the player put it, and back under the tray on a right-click', async () => {
    const game = fakeGame({ win: { state: 'open' }, own: { trayShow: 'rolling' } });
    game.values.set('pullTabPlace', { edge: 'left', at: 0.5 });
    const tray = document.createElement('div');
    tray.id = TRAY_ID;
    tray.className = AWAY;
    document.body.append(tray);
    const pull = createPullTab({ game, doc: document });
    expect(pull.paint()).toBe(true);
    const view = document.defaultView;
    expect(pull.element.style.left).toBe('0px');
    expect(pull.element.style.top).toBe(`${0.5 * view.innerHeight}px`);
    expect(pull.element.dataset.edge).toBe('left');
    expect(pull.element.style.transform).toContain('rotate(90deg)');
    pull.element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(game.values.get('pullTabPlace')).toBeNull());
    await vi.waitFor(() => expect(pull.element.style.top).toBe(`${view.innerHeight}px`));
    expect(pull.element.dataset.edge).toBe('bottom');
  });
});
