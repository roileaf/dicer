/**
 * Daggerheart's duality dice as real duality dice look (part of the lazy theme API chunk): the Hope
 * die warm white pearl with a gold sheen and deep gold numbers (no violet: it read as Fear), the
 * Fear die deep violet glass with a nebula and gold numbers, each with a trail in its colour.
 * They replace the flat colorsets the system gives its Dice So Nice roles; a role another package
 * registered, or a world without the system, is left as it is.
 */
export const DUALITY_LOOKS = Object.freeze({
  hope: {
    body: { type: 'pearl', color: '#fbf6ec', color2: '#f2c76a', roughness: 0.2 },
    numbers: { fill: 'gold', color: '#b8801a', depth: 0.65 },
    trail: { element: 'spirit', colors: ['#fff1b8', '#e9b44c'] },
  },
  fear: {
    body: { type: 'resin', color: '#2b1d7a', color2: '#0a0730', roughness: 0.05 },
    interior: { type: 'nebula', colors: ['#8b3cff', '#2f6bff'], density: 0.6 },
    numbers: { fill: 'gold', color: '#e9b44c', depth: 0.55 },
    trail: { element: 'void', colors: ['#d7b8ff', '#8b3cff'] },
  },
});

/**
 * Gives the system's hope and fear roles their duality look as the default appearance (a role's
 * appearance goes before its colorset in the look resolver). Run now and again once the roles are
 * registered (diceSoNiceReady), whichever comes last.
 * @param {() => object | null} getRegistry
 */
export function dressDuality(getRegistry, { systemId = globalThis.game?.system?.id, hooks = globalThis.Hooks } = {}) {
  if (systemId !== 'daggerheart') return;
  const run = () => {
    const registry = getRegistry();
    for (const [id, appearance] of Object.entries(DUALITY_LOOKS)) {
      const role = registry?.getRole?.(id);
      if (!role || role.package !== 'daggerheart' || role.defaults?.global?.appearance) continue;
      const defaults = { ...role.defaults, global: { ...role.defaults?.global, appearance } };
      registry.addRole({ ...role, defaults }, { package: role.package });
    }
  };
  run();
  hooks?.once?.('diceSoNiceReady', () => setTimeout(run));
}
