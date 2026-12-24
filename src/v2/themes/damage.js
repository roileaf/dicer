import { solidLook, dsnAppearance } from './dsn-look.js';
import { themeById } from './library.js';

const GROUP = 'DICESONICE.DamageTypes';
const ROLE_IDS = Object.freeze({ cold: ['cold', 'ice'] });
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Damage type -> theme id, as add-ons set it. */
export const DAMAGE_THEMES = new Map();

export const damageThemeId = (role) =>
  DAMAGE_THEMES.get(role) ?? (role === 'ice' ? DAMAGE_THEMES.get('cold') : undefined) ?? null;

function typeLabel(type) {
  const config = globalThis.CONFIG ?? {};
  const own = config.PF2E?.damageTypes?.[type] ?? config.DND5E?.damageTypes?.[type];
  const label = typeof own === 'string' ? own : own?.label;
  return typeof label === 'string' && label
    ? label
    : type.charAt(0).toUpperCase() + type.slice(1).replace(/[-_]/g, ' ');
}

/** Every field of these defaults, emptied: DsN adds defaults to the earlier ones and skips empty fields. */
const emptied = (defaults) =>
  Object.fromEntries(
    Object.entries(defaults ?? {})
      .filter(([, slot]) => isObj(slot))
      .map(([key, slot]) => [key, Object.fromEntries(Object.keys(slot).map((k) => [k, null]))]),
  );

const solidAppearance = (theme) =>
  Object.fromEntries(Object.entries(dsnAppearance(theme)).map(([k, v]) => [k, solidLook(v)]));

export function createDamageThemes(dice3d, { find = themeById } = {}) {
  const before = new Map();
  const worn = new Map();

  function dress(type, theme) {
    for (const id of ROLE_IDS[type] ?? [type]) {
      const role = dice3d.getRole(id);
      if (!role && id !== type) continue;
      if (!before.has(id)) before.set(id, structuredClone(role?.defaults ?? {}));
      const next = theme ? solidAppearance(theme) : before.get(id);
      if (role) dice3d.addRole({ id, defaults: emptied(role.defaults) }, { package: 'dicer' });
      dice3d.addRole(
        {
          id,
          ...(role ? {} : { label: typeLabel(id) }),
          group: GROUP,
          customizable: role?.customizable ?? false,
          optional: true,
          detectors: { types: [id] },
          defaults: next,
        },
        { package: 'dicer' },
      );
    }
  }

  function apply(type) {
    const theme = DAMAGE_THEMES.has(type) ? find(DAMAGE_THEMES.get(type)) : null;
    if (worn.get(type) === theme || (!theme && !worn.has(type))) return false;
    dress(type, theme);
    if (theme) worn.set(type, theme);
    else worn.delete(type);
    return true;
  }

  return {
    /** `{ fire: 'my-module.fire' }`; null, or an id that is no theme, gives a type its old look back. */
    set(map) {
      if (!isObj(map)) return false;
      for (const [type, id] of Object.entries(map)) {
        if (typeof id === 'string' && id) DAMAGE_THEMES.set(type, id);
        else DAMAGE_THEMES.delete(type);
        apply(type);
      }
      return true;
    },
    /** After the themes changed: a named theme may be here now, gone, or different. */
    refresh() {
      for (const type of DAMAGE_THEMES.keys()) apply(type);
    },
  };
}

/** `dice3d.addDamageTypeDefaults` took theme ids in Dicer 1; DsN's own only takes `{ colorset, preset }`. */
export function acceptThemeIds(dice3d, damage) {
  const own = dice3d.addDamageTypeDefaults?.bind(dice3d);
  dice3d.addDamageTypeDefaults = (mapping) => {
    const names = {};
    const rest = {};
    for (const [type, value] of Object.entries(isObj(mapping) ? mapping : {})) {
      if (typeof value === 'string') names[type] = value;
      else rest[type] = value;
    }
    if (Object.keys(names).length) damage.set(names);
    if (Object.keys(rest).length) own?.(rest);
  };
}
