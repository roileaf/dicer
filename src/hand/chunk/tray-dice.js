/**
 * The dice tray's pure core: its dice, modes, die outlines and formula. Shared by the free-roll
 * tray (./tray.js, which re-exports all of it) and the chat dock (src/ui/chat-tray.js), so the
 * dock never pulls the hand chunk in before a throw. Also each system's roll helper pair (advantage,
 * fortune...) and the formula it makes, used by both. Reads game.settings, game.system and the user flag.
 */

/** The tray's dice, in its order (Foundry denominations: d2 is a two-sided Die, dF Fate). */
export const TRAY_DICE = ['d4', 'd6', 'd8', 'd10', 'd12', 'd20', 'd100', 'd2', 'dF'];
/** The CONFIG.ChatMessage.modes a tray roll can go out in. */
export const TRAY_MODES = ['public', 'gm', 'blind', 'self'];
/** A count above this is clamped (Foundry rolls what the throw cannot hold anyway). */
const MAX_COUNT = 99;
const MAX_MODIFIER = 9999;

/**
 * Each die's outline for its button (inner SVG of a 24x24 viewBox; trusted constants, never user
 * input): a coin for d2, a triangle for d4, a square for d6 and so on, as the dice look in hand.
 */
const poly = (points) => `<polygon points="${points}"/>`;
const KITE = '12,1.5 22,10 12,22.5 2,10';
export const DIE_SHAPES = {
  d4: poly('12,2 22.5,21 1.5,21'),
  d6: '<rect x="3" y="3" width="18" height="18" rx="2"/>',
  d8: poly('12,1 23,12 12,23 1,12'),
  d10: poly(KITE),
  d12: poly('12,1.5 22.5,9.2 18.5,21.5 5.5,21.5 1.5,9.2'),
  d20: poly('12,1 21.5,6.5 21.5,17.5 12,23 2.5,17.5 2.5,6.5'),
  d100: poly(KITE),
  d2: '<circle cx="12" cy="12" r="10.5"/>',
  dF: '<rect x="3" y="3" width="18" height="18" rx="5"/>',
};

const int = (v) => Math.trunc(Number(v)) || 0;
/** A die count, an integer within 0..99. */
export const countOf = (v) => Math.min(MAX_COUNT, Math.max(0, int(v)));
/** The modifier, a finite integer within ±MAX_MODIFIER. */
export const modOf = (v) => Math.min(MAX_MODIFIER, Math.max(-MAX_MODIFIER, int(v)));

/** '2d6 + 1d20 + 3' from {d6: 2, d20: 1} and 3: the dice in tray order, then the modifier. */
export function formulaFromCounts(counts, modifier) {
  let f = TRAY_DICE.filter((k) => countOf(counts?.[k]) > 0)
    .map((k) => `${countOf(counts[k])}${k}`)
    .join(' + ');
  const m = modOf(modifier);
  if (m) f = f ? `${f} ${m < 0 ? '-' : '+'} ${Math.abs(m)}` : String(m);
  return f;
}

/** The core chat mode when the tray offers it, else public. */
export function coreMode() {
  try {
    const m = globalThis.game.settings.get('core', 'messageMode');
    if (TRAY_MODES.includes(m)) return m;
  } catch {
    /* not registered */
  }
  return 'public';
}

/** `counts` with one more (delta 1) or one fewer (-1) of `key`, within 0..99; a new object. */
export function stepCount(counts, key, delta) {
  if (!TRAY_DICE.includes(key)) return { ...counts };
  return { ...counts, [key]: countOf(countOf(counts?.[key]) + delta) };
}

const STANDARD = ['d4', 'd6', 'd8', 'd10', 'd12', 'd20', 'd100'];
/**
 * Each system's pair of roll helpers (labels: lang DICER.ChatTray.<up|down>, tooltips <upHint|downHint>),
 * offered on its main die `die`:
 * - keep: two of `die`, keep the highest (up) or lowest (down);
 * - add: `term` added (up) or subtracted (down) at the end of the formula;
 * - duality: Daggerheart's advantage state, given to the system's own Duality roll (rollDuality);
 *   without that API it acts as add (`term`).
 */
const HELPERS = {
  adv: { kind: 'keep', die: 'd20', up: 'Adv', down: 'Dis', upHint: 'AdvHint', downHint: 'DisHint' },
  // PF2e: roll twice, use the higher / lower
  fortune: { kind: 'keep', die: 'd20', up: 'Fortune', down: 'Misfortune', upHint: 'FortuneHint', downHint: 'MisfortuneHint' },
  // Daggerheart: an advantage die (d6) added to, or a disadvantage die taken from, the duality roll
  hope: { kind: 'duality', die: 'd12', term: '1d6', up: 'Adv', down: 'Dis', upHint: 'AdvD6Hint', downHint: 'DisD6Hint' },
  // Draw Steel: an edge is +2 and a bane -2 on the power roll (double ones move the tier instead)
  edge: { kind: 'add', die: 'd10', term: '2', up: 'Edge', down: 'Bane', upHint: 'EdgeHint', downHint: 'BaneHint' },
};
/**
 * Per world system (game.system.id): the dice the tray shows (default STANDARD) and its helper
 * pair (default none). A system not listed gets the standard dice and no pair: a helper the rules
 * do not have is worse than none.
 */
const PROFILES = {
  dnd5e: { helper: 'adv' },
  sw5e: { helper: 'adv' },
  a5e: { helper: 'adv' },
  'black-flag': { helper: 'adv' },
  // flat: one-click flat checks at these DCs (concealed 5, hidden 11)
  pf2e: { helper: 'fortune', flat: [5, 11] },
  sf2e: { helper: 'fortune', flat: [5, 11] },
  daggerheart: { dice: ['d4', 'd6', 'd8', 'd10', 'd12', 'd20'], helper: 'hope' },
  'draw-steel': { dice: ['d10', 'd6'], helper: 'edge' },
  swade: { dice: ['d4', 'd6', 'd8', 'd10', 'd12', 'd20'] },
  'cyberpunk-red-core': { dice: ['d6', 'd10'] },
  CoC7: { dice: ['d4', 'd6', 'd8', 'd10', 'd20', 'd100'] },
  'fate-core-official': { dice: ['dF'] },
  ModularFate: { dice: ['dF'] },
};

/** The tray for system `id`: {dice: tray die keys, helper: a HELPERS entry | null, flat: flat check DCs}. */
export function trayProfile(id = globalThis.game?.system?.id) {
  const p = Object.hasOwn(PROFILES, id) ? PROFILES[id] : {};
  return {
    dice: (p.dice ?? STANDARD).filter((k) => TRAY_DICE.includes(k)),
    helper: HELPERS[p.helper] ?? null,
    flat: p.flat ?? [],
  };
}

/** The user flag (dicer.chatTray) holding each user's own tray choices; follows them to any device. */
export const PREFS_FLAG = 'chatTray';

/**
 * `user`'s own tray choices, validated (a flag is data any script may write): {dice?: tray die keys
 * in tray order, at least one; helper?: false; modifier?: false}. Absent: the system's tray.
 */
export function readPrefs(user = globalThis.game?.user) {
  let raw;
  try {
    raw = user?.getFlag?.('dicer', PREFS_FLAG) ?? user?.flags?.dicer?.[PREFS_FLAG];
  } catch {
    raw = null;
  }
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  if (Array.isArray(raw.dice)) {
    const dice = TRAY_DICE.filter((k) => raw.dice.includes(k));
    if (dice.length) out.dice = dice;
  }
  if (raw.helper === false) out.helper = false;
  if (raw.modifier === false) out.modifier = false;
  if (raw.flat === false) out.flat = false;
  return out;
}

/**
 * The tray as this user sees it: the system profile with their own choices on top. {dice, helper
 * (null: hidden or none), modifier: shown, systemHelper: the system's pair, hidden or not, flat:
 * the flat check DCs shown, systemFlat: the system's}.
 */
export function trayFor(prefs = readPrefs(), profile = trayProfile()) {
  return {
    dice: prefs.dice ?? profile.dice,
    helper: prefs.helper === false ? null : profile.helper,
    modifier: prefs.modifier !== false,
    systemHelper: profile.helper,
    flat: prefs.flat === false ? [] : profile.flat,
    systemFlat: profile.flat,
  };
}

const helperNow = () => trayFor().helper;

/**
 * The dock's formula: the tray's, with the system helper on (adv 1) or its opposite (-1): a keep
 * helper keeps the highest / lowest of its die (two at least), an add helper adds / subtracts its term.
 */
export function chatFormula({ counts = {}, modifier = 0, adv = 0 } = {}, helper = helperNow()) {
  if (!adv || !helper) return formulaFromCounts(counts, modifier);
  if (helper.kind === 'add' || helper.kind === 'duality') {
    const f = formulaFromCounts(counts, modifier);
    return f && `${f} ${adv > 0 ? '+' : '-'} ${helper.term}`;
  }
  const c = { ...counts };
  const { die } = helper;
  if (countOf(c[die]) === 1) c[die] = 2;
  const term = new RegExp(String.raw`\b(\d+)${die}(?!\d)`);
  return formulaFromCounts(c, modifier).replace(term, `$1${die}${adv > 0 ? 'kh' : 'kl'}`);
}

/**
 * `state` with the helper (dir 1) or its opposite (-1) toggled. A keep helper switched on raises its
 * die to two, switched off drops a pair back to one. A new object.
 */
export function toggleAdv(state, dir, helper = helperNow()) {
  const adv = state.adv === dir ? 0 : dir;
  if (helper?.kind !== 'keep') return { ...state, adv };
  const { die } = helper;
  const n = countOf(state.counts?.[die]);
  let m = n;
  if (adv && n < 2) m = 2;
  else if (!adv && n === 2) m = 1;
  return { ...state, adv, counts: { ...state.counts, [die]: m } };
}
