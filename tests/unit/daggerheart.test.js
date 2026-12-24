import { DUALITY_LOOKS, dressDuality } from '../../src/compat/daggerheart.js';
import { createRegistry } from '../../src/compat/registry.js';
import { createLookResolver } from '../../src/compat/resolve-looks.js';
import { normalizeAppearance } from '../../src/look/appearance.js';

const dhRole = (id, mod) => ({
  id,
  dieTypes: ['d12', 'd20'],
  detectors: { modifiers: [mod] },
  defaults: { global: { colorset: `daggerheart-${id}-colorset`, system: 'standard' } },
});

function setup() {
  const registry = createRegistry({ warn: () => {} });
  registry.addColorset({ name: 'daggerheart-hope-colorset', background: '#ffe760', foreground: '#ffffff' });
  registry.addColorset({ name: 'daggerheart-fear-colorset', background: '#0032b1', foreground: '#000000' });
  registry.addRole(dhRole('hope', 'h'), { package: 'daggerheart' });
  registry.addRole(dhRole('fear', 'f'), { package: 'daggerheart' });
  const resolver = createLookResolver({ registry, getUser: () => undefined, warn: () => {} });
  const look = (mods) => resolver.decorate(null, {}, 'u')({ faces: 12, modifiers: mods, options: {} }, { result: 1 }, 0).appearance;
  return { registry, look };
}

describe('Daggerheart duality dice look like real duality dice', () => {
  test('the Hope and Fear dice wear their duality looks over the system colorsets', () => {
    const { registry, look } = setup();
    dressDuality(() => registry, { systemId: 'daggerheart', hooks: null });
    expect(look(['h'])).toEqual(normalizeAppearance(DUALITY_LOOKS.hope));
    expect(look(['f'])).toEqual(normalizeAppearance(DUALITY_LOOKS.fear));
    expect(look(['h']).numbers.fill).toBe('gold');
    expect(look(['h']).body.color).not.toBe(look(['f']).body.color);
    expect(registry.getRole('hope')).toMatchObject({ package: 'daggerheart', detectors: { modifiers: ['h'] } });
  });

  test('another system, a role from another package, or a role not yet registered is left alone', () => {
    const { registry, look } = setup();
    const before = look(['h']);
    dressDuality(() => registry, { systemId: 'dnd5e', hooks: null });
    expect(look(['h'])).toEqual(before);
    registry.addRole({ ...dhRole('hope', 'h') }, { package: 'other' });
    dressDuality(() => registry, { systemId: 'daggerheart', hooks: null });
    expect(look(['h'])).toEqual(before);
    expect(look(['f'])).toEqual(normalizeAppearance(DUALITY_LOOKS.fear));
  });

  test('roles registered later are dressed on diceSoNiceReady', () => {
    vi.useFakeTimers();
    const registry = createRegistry({ warn: () => {} });
    let ready;
    dressDuality(() => registry, { systemId: 'daggerheart', hooks: { once: (name, fn) => name === 'diceSoNiceReady' && (ready = fn) } });
    registry.addRole(dhRole('fear', 'f'), { package: 'daggerheart' });
    ready();
    vi.runAllTimers();
    vi.useRealTimers();
    expect(registry.getRole('fear').defaults.global.appearance).toBe(DUALITY_LOOKS.fear);
  });
});
