import { reactionSound } from '../../pet/chunk/reaction.js';

const MODULE = 'dicer';
const BASE = `modules/${MODULE}/assets/sounds/dsn`;

export const FX_SOUNDS = Object.freeze([
  'chime',
  'fanfare',
  'sparkle',
  'fizzle',
  'thud',
  'whoosh',
  'crackle',
  'zap',
  'boom',
  'frost',
  'hiss',
  'ring',
  'hum',
  'shimmer',
  'rift',
  'bubble',
  'warble',
  'ethereal',
  'squelch',
  'knock',
  'hack',
  'skewer',
  'punch',
  'blaze',
  'bolt',
  'tick',
]);
export const PET_SOUNDS = Object.freeze([
  'petHappy',
  'petSad',
  'petHmm',
  'petHuh',
  'petPurr',
  'petYelp',
  'petOooh',
  'petHuff',
  'petCough',
  'petShiver',
  'petZap',
  'petFizz',
  'petBleh',
  'petSpooked',
  'petCoo',
  'petRing',
  'petOof',
  'petDizzy',
  'petWoo',
  'petOw',
  'petWhoa',
  'petYip',
  'petBonk',
]);
export const PET_ACTION_SOUND = Object.freeze({
  pet: 'petPurr',
  startle: 'petYelp',
  throw: 'petOooh',
  huff: 'petHuff',
});

export const fxSoundUrl = (name) => (FX_SOUNDS.includes(name) ? `${BASE}/fx/${name}.ogg` : null);
export const petSoundUrl = (kind, name) =>
  PET_SOUNDS.includes(name) && typeof kind === 'string' && kind !== 'none'
    ? `${BASE}/pets/${kind}-${name}.ogg`
    : null;

export function petActionSound(action, reaction, sound) {
  if (sound !== undefined) return sound;
  if (action === 'react') return reactionSound(reaction);
  return PET_ACTION_SOUND[action] ?? null;
}

export function createVoices({
  getDice3d = () => globalThis.game?.dice3d,
  getSetting = (key) => globalThis.game.settings.get(MODULE, key),
  getHelper = () => globalThis.foundry?.audio?.AudioHelper,
} = {}) {
  const on = (key) => {
    try {
      return getSetting(key) !== false;
    } catch {
      return true;
    }
  };
  const volume = () => {
    const v = Number(getDice3d()?.box?.volume);
    return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
  };
  function play(src, share = 1) {
    const v = volume() * share;
    if (!src || !(v > 0)) return false;
    try {
      getHelper()?.play({ src, volume: v, autoplay: true, loop: false }, false);
      return true;
    } catch (err) {
      console.warn(`dicer: cannot play ${src}`, err);
      return false;
    }
  }
  return {
    effectSound: (sound) =>
      on('effectSounds') ? (sound?.src ?? fxSoundUrl(sound?.builtin)) : null,
    pet: (kind, action, reaction, sound, share) =>
      on('petSounds') && play(petSoundUrl(kind, petActionSound(action, reaction, sound)), share),
  };
}

export function registerVoiceSettings(settings = globalThis.game.settings) {
  for (const key of ['effectSounds', 'petSounds'])
    settings.register(MODULE, key, {
      name: `DICER.Settings.${key}.Name`,
      hint: `DICER.Settings.${key}.Hint`,
      scope: 'client',
      config: key !== 'petSounds',
      type: Boolean,
      default: true,
    });
}
