/**
 * The windows a feature the GM (or this player) turned off would open: their buttons are hidden,
 * in the theme browser and in Foundry's settings window. Pets and roll stats are world switches;
 * a player on "No tray" has no tray to dress, while a GM still dresses the table tray.
 * `get(key)` reads a Dicer setting.
 */
export function offFeatures(get, isGM) {
  const read = (key) => {
    try {
      return get(key);
    } catch {
      return undefined;
    }
  };
  return {
    pets: read('petsAllowed') === false,
    stats: read('rollStats') === false,
    tray: !isGM && read('trayMode') === 'none',
  };
}

/** The settings menu (registerMenu key) each feature's window has. */
export const FEATURE_MENUS = { pets: 'petWindow', stats: 'rollStatsWindow', tray: 'trayEditor' };

/** Dicer's offFeatures for this user, from Foundry's settings. */
export const currentOffFeatures = () =>
  offFeatures((key) => globalThis.game?.settings?.get?.('dicer', key), globalThis.game?.user?.isGM === true);
