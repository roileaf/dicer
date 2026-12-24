import { afterEach, describe, expect, it, vi } from 'vitest';
import { ADDON_THEMES } from '../../src/themes/themes.js';
import { petVolumeOfDie, petVolumeOfUser, registerThemeApi } from '../../src/v2/api/register.js';
import { createThemeFinder, themeOf } from '../../src/v2/effects/reactions.js';
import { dsnAppearance } from '../../src/v2/themes/dsn-look.js';
import { themeById } from '../../src/v2/themes/library.js';
import { DiceSystem } from '../helpers/dsn-api.js';
import { flagDoc, hookBus, settle } from '../helpers/v2-world.js';

afterEach(() => {
  ADDON_THEMES.clear();
  vi.unstubAllGlobals();
});

describe('the theme API on Dicer`s module', () => {
  it('adds to what the module has, and takes in the themes add-ons register', async () => {
    const hooks = hookBus();
    const user = flagDoc('u1');
    vi.stubGlobal('Hooks', hooks);
    vi.stubGlobal('game', {
      user,
      users: [user],
      actors: [],
      modules: new Map([['pack', { id: 'pack', active: true }]]),
      settings: { get: () => null },
    });
    const systems = [];
    const dice3d = {
      addSystem: (s) => systems.push(s.id),
      addDicePreset: vi.fn(),
      getRole: () => undefined,
      addRole: vi.fn(),
      DiceFactory: { disposeCachedMaterials: vi.fn() },
    };
    const module = { api: { openPet: 'kept' } };
    const choice = { onThemes: vi.fn() };
    const refreshBrowser = vi.fn();
    const finder = createThemeFinder();
    void finder.index;
    const options = { module, choice, finder, refreshBrowser, hooks };
    expect(registerThemeApi(dice3d, DiceSystem, options)).toBe(module.api);
    expect(module.api.openPet).toBe('kept');
    const appearance = {
      body: { type: 'opaque', color: '#123456' },
      numbers: { icons: { crit: 'heart' } },
    };
    const material = { cacheKey: 'pack-lights', beforeShaderCompile() {} };
    const theme = { id: 'pack.a', name: 'A', appearance, pets: { volume: 0.2 } };
    module.api.registerTheme(theme, { moduleId: 'pack', material });
    dice3d.addDamageTypeDefaults({ fire: 'pack.a' });
    expect(systems.filter((id) => id === 'dicer-icons-heart-none-serif').length).toBe(1);
    const before = systems.length;
    module.api.registerTheme({ ...theme, id: 'pack.b' }, { moduleId: 'pack' });
    expect(systems.length).toBe(before);
    const look = dsnAppearance(themeById('pack.a'));
    const die = {
      appearance: {
        material: look.global.material,
        materialSettings: look.global.materialSettings,
        background: look.global.diceColor,
        foreground: look.global.labelColor,
      },
    };
    expect(themeOf({ die }, 'd6', finder.index)?.id).toBe('pack.a');
    expect(petVolumeOfDie(finder)({ die }, 'd6')).toBe(0.2);
    user.flags['dice-so-nice'].appearance = look;
    expect(petVolumeOfUser(user)).toBe(0.2);
    expect(petVolumeOfUser(null)).toBe(1);
    await settle(80);
    expect(dice3d.addRole).toHaveBeenCalled();
    expect(dice3d.DiceFactory.disposeCachedMaterials).toHaveBeenCalledTimes(1);
    expect(choice.onThemes).toHaveBeenCalledTimes(1);
    expect(refreshBrowser).toHaveBeenCalledTimes(1);
  });
});
