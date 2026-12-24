import { matchRule } from '../../effects/rules.js';
import { DIE_EFFECTS } from '../../effects/library/die-effects.js';
import { BUILTIN_THEMES } from '../../themes/themes.js';
import { REACTIONS_SETTING, settingDefaults } from '../materials/defaults.js';
import { dsnLook } from '../themes/dsn-look.js';
import { GROUP } from '../sounds/register.js';
import { effectContext, EFFECTS, v1Die } from './classes.js';
import { photosensitive, stageOf } from './stage.js';

export const CELEBRATION_ID = 'DicerCelebration';

function startEffect(sfx, mod, effect) {
  const real = Object.hasOwn(DIE_EFFECTS, mod.id);
  try {
    const stage = stageOf(sfx.box);
    const die = v1Die(sfx.dicemesh, stage, { real });
    const handle = mod.start(effectContext(sfx, mod, stage, die, effect));
    return typeof handle?.update === 'function' ? handle : null;
  } catch (err) {
    console.warn(`dicer: effect "${mod.id}" failed to start`, err);
    return null;
  }
}

function updateEffect({ id, handle }, now) {
  try {
    return handle.update(now) === true;
  } catch (err) {
    console.warn(`dicer: effect "${id}" failed`, err);
    return false;
  }
}

function stopEffect({ id, handle }) {
  try {
    handle.stop?.();
  } catch (err) {
    console.warn(`dicer: effect "${id}" failed to stop`, err);
  }
}

const sorted = (o) =>
  Object.fromEntries(Object.entries(o ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)));
const lower = (v) => (typeof v === 'string' ? v.toLowerCase() : '');

export function lookKey({ material, materialSettings, dice, label }) {
  const settings = { ...settingDefaults(material), ...materialSettings };
  delete settings[REACTIONS_SETTING];
  return JSON.stringify([material, sorted(settings), lower(dice), lower(label)]);
}

export function themeIndex(themes = BUILTIN_THEMES) {
  const index = new Map();
  const add = (theme, look, type) => {
    if (!theme.rules?.length) return;
    const key = lookKey({
      material: look.material,
      materialSettings: look.materialSettings,
      dice: look.diceColor,
      label: look.labelColor,
    });
    const list = index.get(key) ?? [];
    list.push({ theme, type });
    index.set(key, list);
  };
  for (const theme of themes) {
    add(theme, dsnLook(theme.appearance), null);
    for (const [type, a] of Object.entries(theme.perType ?? {})) add(theme, dsnLook(a), type);
  }
  return index;
}

export function themeOf(dice, type, index) {
  const a = dice?.die?.appearance;
  if (!a?.material) return null;
  const key = lookKey({
    material: a.material,
    materialSettings: a.materialSettings,
    dice: a.background,
    label: a.foreground,
  });
  const entries = index.get(key);
  if (!entries) return null;
  const own = entries.find((e) => e.type === type);
  if (own) return own.theme;
  return entries.find((e) => e.type === null && !e.theme.perType?.[type])?.theme ?? null;
}

export function celebrationsFor(theme, type, result) {
  const faces = Number.parseInt(String(type).slice(1), 10);
  const die = {
    type,
    dsnType: type,
    value: result,
    faces: Number.isFinite(faces) ? faces : undefined,
  };
  return theme.rules.filter(
    (rule) =>
      rule.enabled !== false &&
      rule.effect &&
      Object.hasOwn(EFFECTS, rule.effect.id) &&
      matchRule(rule, die),
  );
}

export function celebratingMaterials(themes = BUILTIN_THEMES) {
  const ids = new Set();
  for (const theme of themes) {
    if (!theme.rules?.length) continue;
    for (const a of [theme.appearance, ...Object.values(theme.perType ?? {})])
      ids.add(dsnLook(a).material);
  }
  return ids;
}

export function celebrationClass(DiceSFX, { index = themeIndex(), voices = null } = {}) {
  return class extends DiceSFX {
    static id = CELEBRATION_ID;
    static group = GROUP;
    // DsN would skip the sound too: play() checks the mode itself and draws nothing
    static IGNORE_PHOTOSENSITIVE_MODE = true;

    async play() {
      const { type, result } = this.dicemesh.die;
      const theme = result == null ? null : themeOf(this.dicemesh, type, index);
      this.running = [];
      const draws = !photosensitive();
      for (const rule of theme ? celebrationsFor(theme, type, result) : []) {
        const sound = voices?.effectSound(rule.sound);
        if (sound) this.playSound(sound);
        const mod = EFFECTS[rule.effect.id];
        const handle = draws ? startEffect(this, mod, rule.effect) : null;
        if (handle) this.running.push({ id: mod.id, handle });
      }
      if (this.running.length) return true;
      this.destroyed = true;
      return false;
    }

    render() {
      const now = performance.now();
      stageOf(this.box).tick(now);
      this.running = this.running.filter((r) => {
        const alive = updateEffect(r, now);
        if (!alive) stopEffect(r);
        return alive;
      });
      if (!this.running.length) this.destroyed = true;
    }

    destroy() {
      for (const r of this.running ?? []) stopEffect(r);
      this.running = [];
      this.destroyed = true;
    }
  };
}

export function celebrationReaction(DiceSFX, { voices = null } = {}) {
  const specialEffect = celebrationClass(DiceSFX, { voices });
  const materials = celebratingMaterials();
  return (material) => {
    if (materials.has(material.id)) material.addReaction({ formula: 'd*', specialEffect });
    return material;
  };
}

// plays one effect on a die outside a roll, for the module API
export function createReactions({
  getBox = () => globalThis.game?.dice3d?.box,
  now = () => performance.now(),
} = {}) {
  const running = [];
  let lastTick = -1;

  const hold = (dice, by) => {
    const data = dice.userData;
    data.dicerHolds = (data.dicerHolds ?? 0) + by;
    if (data.dicerHolds > 0) {
      if (data.dicerHolds === by) data.dicerWasAnimated = data.animated;
      data.animated = true;
    } else {
      data.animated = data.dicerWasAnimated;
      delete data.dicerHolds;
      delete data.dicerWasAnimated;
    }
  };

  const end = (i) => {
    const [r] = running.splice(i, 1);
    stopEffect(r);
    hold(r.dice, -1);
  };

  function play(dice, effect) {
    const box = getBox();
    const mod = EFFECTS[effect?.id];
    if (!box || !mod || !dice || photosensitive()) return false;
    const handle = startEffect({ box, dicemesh: dice }, mod, effect);
    if (!handle) return false;
    running.push({ dice, handle, id: mod.id, stage: stageOf(box) });
    hold(dice, 1);
    return true;
  }

  return {
    get running() {
      return running.length;
    },
    play,
    onFrame() {
      if (!running.length) return;
      const t = now();
      if (t === lastTick) return;
      lastTick = t;
      for (let i = running.length - 1; i >= 0; i--) {
        const r = running[i];
        r.stage.tick(t);
        if (!updateEffect(r, t)) end(i);
      }
    },
    onDespawn({ dice }) {
      for (let i = running.length - 1; i >= 0; i--) if (running[i].dice === dice) end(i);
    },
  };
}

export function registerReactions(hooks = globalThis.Hooks, reactions = createReactions()) {
  hooks.on('diceSoNiceDiceFrame', () => void reactions.onFrame());
  hooks.on('diceSoNiceDiceDespawn', (event) => void reactions.onDespawn(event));
  return reactions;
}
