// @vitest-environment jsdom
import { offFeatures, FEATURE_MENUS } from '../../src/ui/off-features.js';
import { groupSettings } from '../../src/ui/settings-groups.js';

const getter = (values) => (key) => values[key];

describe('offFeatures', () => {
  test('nothing is off by default', () => {
    expect(offFeatures(getter({}), false)).toEqual({ pets: false, stats: false, tray: false });
  });
  test('pets and roll stats follow the world switches, for the GM too', () => {
    const get = getter({ petsAllowed: false, rollStats: false });
    expect(offFeatures(get, false)).toMatchObject({ pets: true, stats: true });
    expect(offFeatures(get, true)).toMatchObject({ pets: true, stats: true });
  });
  test('"No tray" hides a player\'s tray window, never the GM\'s (the table tray)', () => {
    const get = getter({ trayMode: 'none' });
    expect(offFeatures(get, false).tray).toBe(true);
    expect(offFeatures(get, true).tray).toBe(false);
    expect(offFeatures(getter({ trayMode: 'mine' }), false).tray).toBe(false);
  });
  test('a setting that cannot be read counts as on', () => {
    const get = () => {
      throw new Error('not registered');
    };
    expect(offFeatures(get, false)).toEqual({ pets: false, stats: false, tray: false });
  });
});

describe("the settings window hides an off feature's menu", () => {
  afterEach(() => delete globalThis.game);
  const windowWith = () => {
    const root = document.createElement('section');
    root.innerHTML =
      Object.values(FEATURE_MENUS)
        .map((k) => `<div class="form-group" data-k="${k}"><button data-key="dicer.${k}">menu</button></div>`)
        .join('') + '<div class="form-group"><input name="dicer.enabled"></div>';
    return root;
  };
  const hidden = (root) => [...root.querySelectorAll('[data-k]')].filter((r) => r.hidden).map((r) => r.dataset.k);

  test('pets off: the pet window menu is hidden; the rest stay', () => {
    const values = { petsAllowed: false };
    globalThis.game = { i18n: { localize: (k) => k }, user: { isGM: true }, settings: { get: (_m, k) => values[k] } };
    const root = windowWith();
    groupSettings(root);
    expect(hidden(root)).toEqual(['petWindow']);
  });
  test('a player on "No tray" with roll stats off: tray and stats menus hidden', () => {
    const values = { trayMode: 'none', rollStats: false };
    globalThis.game = { i18n: { localize: (k) => k }, user: { isGM: false }, settings: { get: (_m, k) => values[k] } };
    const root = windowWith();
    groupSettings(root);
    expect(hidden(root).sort()).toEqual(['rollStatsWindow', 'trayEditor']);
  });
});

describe('the theme browser toolbar', () => {
  test('hides the pet, stats and tray buttons of features that are off', async () => {
    const { readFileSync } = await import('node:fs');
    const Handlebars = (await import('handlebars')).default;
    const H = Handlebars.create();
    H.registerHelper('localize', (k) => k);
    const tpl = H.compile(readFileSync('templates/theme-browser.hbs', 'utf8'));
    const actions = (off) => {
      const root = document.createElement('div');
      root.innerHTML = tpl({ off, filters: [], groups: [], themes: [] });
      return [...root.querySelectorAll('.dicer-toolbar-actions [data-action]')].map((b) => b.dataset.action);
    };
    const on = actions({ pets: false, stats: false, tray: false });
    expect(on).toEqual(expect.arrayContaining(['openPet', 'openStats', 'openTray']));
    const off = actions({ pets: true, stats: true, tray: true });
    expect(off.filter((a) => ['openPet', 'openStats', 'openTray'].includes(a))).toEqual([]);
    expect(off).toContain('openSettings');
  });
});
