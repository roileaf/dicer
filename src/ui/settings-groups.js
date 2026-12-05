/**
 * Dicer's part of Foundry's settings window, in sections: each setting row moved under its
 * heading, in this order (lazy chunk; main.js loads it when the settings window renders). The
 * windows (themes, pet, roll filters, editors) stay as Foundry draws them, above. A setting not
 * listed keeps its place, after the sections, under "Other".
 */
export const GROUPS = [
  ['General', ['enabled', 'physicsResults', 'diceScale', 'diceAboveWindows', 'diceLighting', 'diceLight', 'trayMode', 'petTray', 'timeBeforeHide', 'grabDice', 'showExtraDice', 'physicalDice', 'diceLookButton', 'maxDice', 'showGhostDice', 'themedGhostDice', 'immediatelyDisplayChatMessages', 'hideInitiative', 'lockPlayerLooks', 'playerColorDice', 'rollStats', 'statsTool', 'migrateFromDsn']],
  ['Graphics', ['quality', 'qualityCap', 'pixelRatioCap', 'interiors', 'insideMotion', 'engraving', 'shadows', 'glow', 'presetFaces', 'presetModels']],
  ['Sound', ['sounds', 'soundVolume', 'effectSounds', 'effectsVolume', 'quietWhenUnfocused', 'soundSurface', 'soundSurfaceOverride', 'muteCoreDiceSound']],
  ['Effects', ['effects', 'showOthersEffects', 'slowMotion', 'screenShake', 'impactEffects', 'jb2aEffects', 'insideFlare', 'elementalTrails', 'elementalCritBursts', 'triggerMacros']],
  ['Damage', ['damagePresets', 'damageOverDiceSet', 'elementalDamageInsides']],
  ['Pets', ['petsAllowed']],
  ['Hand', ['handRollsAllowed', 'handRollsRequired', 'handRollTimeout', 'handReplay', 'handFollowUps', 'handLiveShare']],
  ['Areas', ['perPlayerAreas', 'areaScale', 'gmPrivateCorner']],
  ['Chat', ['chatMarks', 'chatTray', 'diceTray']],
  ['Manual', ['manualButton', 'manualEntry', 'manualDiceForm']],
];

import { currentOffFeatures, FEATURE_MENUS } from './off-features.js';

const loc = (key) => globalThis.game?.i18n?.localize?.(key) ?? key;
const heading = (doc, id) => {
  const h = doc.createElement('h3');
  h.className = 'dicer-settings-group';
  h.dataset.group = id;
  h.textContent = loc(`DICER.SettingsGroup.${id}`);
  return h;
};

/** The setting row (.form-group) of `dicer.<key>` inside `root`, or null (not shown to this user). */
const rowOf = (root, key) => root.querySelector(`[name="dicer.${key}"]`)?.closest('.form-group') ?? null;

/** Hides the menu rows of the windows a feature that is off would open (off-features.js). */
function hideOffMenus(root) {
  if (!root?.querySelector) return;
  const off = currentOffFeatures();
  for (const [feature, key] of Object.entries(FEATURE_MENUS)) {
    const row = root.querySelector(`[data-key="dicer.${key}"]`)?.closest('.form-group');
    if (row) row.hidden = off[feature];
  }
}

/** Puts Dicer's settings in `root` (the settings window) under their headings. Never throws. */
export function groupSettings(root) {
  try {
    hideOffMenus(root);
    if (!root?.querySelector || root.querySelector('.dicer-settings-group')) return;
    const all = [...root.querySelectorAll('[name^="dicer."]')].map((el) => el.closest('.form-group')).filter(Boolean);
    if (!all[0]) return;
    const doc = root.ownerDocument ?? globalThis.document;
    // a fixed point where the first row was: the first row itself moves into its own section, so
    // inserting before it would put every later section inside the first one
    const anchor = doc.createComment('dicer settings');
    all[0].before(anchor);
    const placed = new Set();
    for (const [id, keys] of GROUPS) {
      const rows = keys.map((k) => rowOf(root, k)).filter((r) => r && !placed.has(r));
      if (!rows.length) continue; // a player without the GM's settings: no empty heading
      anchor.before(heading(doc, id), ...rows);
      for (const r of rows) placed.add(r);
    }
    anchor.remove();
    const rest = all.filter((r) => !placed.has(r));
    if (rest.length) rest[0].before(heading(doc, 'Other'));
  } catch (err) {
    console.warn('dicer: could not group the settings', err);
  }
}
