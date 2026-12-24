import {
  ADDON_THEMES,
  BUILTIN_THEMES,
  findTheme,
  MISSING,
  readThemeList,
} from '../../themes/themes.js';
import { loadStub, STUBS } from '../../api/addon-registry.js';

const MODULE = 'dicer';
export const THEMES_HOOK = 'dicer.themesChanged';
const quiet = () => {};

const setting = (key) => {
  try {
    return globalThis.game?.settings?.get(MODULE, key);
  } catch {
    return null;
  }
};

export const worldThemes = () => readThemeList(setting('worldThemes'), 'world', quiet);

export function userThemes(user = globalThis.game?.user) {
  try {
    return readThemeList(user?.getFlag?.(MODULE, 'themes'), 'user', quiet);
  } catch {
    return [];
  }
}

/** The themes this user can pick: Dicer's, the add-ons', the world's and their own. */
export const themesFor = (user = globalThis.game?.user) => [
  ...BUILTIN_THEMES,
  ...ADDON_THEMES.values(),
  ...worldThemes(),
  ...userThemes(user),
];

/** Every theme a die on this table can wear. */
export const tableThemes = (users = globalThis.game?.users ?? []) => [
  ...BUILTIN_THEMES,
  ...ADDON_THEMES.values(),
  ...worldThemes(),
  ...[...users].flatMap((u) => userThemes(u)),
];

export const themeById = (id, user = globalThis.game?.user) =>
  findTheme(id, { worldThemes: worldThemes(), userThemes: userThemes(user) });

/** Like themeById, but loads a theme that loads on demand. */
export const loadTheme = async (id, user) =>
  STUBS.has(id) ? loadStub(id, { retry: true }) : themeById(id, user);

/** An id findTheme does not know, that a module registered to load on demand, starts loading. */
export const watchStubs = () => {
  MISSING.hook = (id) => void (STUBS.has(id) && loadStub(id));
};
