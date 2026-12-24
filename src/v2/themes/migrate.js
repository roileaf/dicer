import { readUserLooks, isNeverChose } from '../../compat/user-looks.js';
import { BUILTIN_THEMES, DIE_TYPES } from '../../themes/themes.js';
import { applyAppearance, themeInUse } from './browser.js';
import { dsnAppearance } from './dsn-look.js';

const MODULE = 'dicer';
const DSN = 'dice-so-nice';
export const DONE_FLAG = 'v1ThemeCarried';
export const PROFILE = 'Before Dicer 2';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function pickOf(ref) {
  if (!ref || isObj(ref.appearance) || (typeof ref.colorset === 'string' && ref.colorset))
    return {};
  const id = ref.theme || ref.look;
  if (typeof id !== 'string' || !id) return {};
  const theme = BUILTIN_THEMES.find((t) => t.id === id);
  return theme ? { theme } : { lost: true };
}

/** What a player had picked in Dicer 1, as a DsN look; `current` is their DsN look, kept under the dice they had not picked for. */
export function carriedLook(user, current = {}) {
  const looks = readUserLooks(user, { fill: false });
  const main = isNeverChose(looks.global) ? {} : pickOf(looks.global);
  const own = main.theme ? dsnAppearance(main.theme) : {};
  let lost = !!main.lost;
  for (const type of DIE_TYPES) {
    const pick = pickOf(looks[type]);
    lost ||= !!pick.lost;
    if (!pick.theme) continue;
    const look = dsnAppearance(pick.theme);
    own[type] = look[type] ?? look.global;
  }
  if (!Object.keys(own).length) return { appearance: null, theme: null, lost };
  return {
    appearance: main.theme ? own : { ...current, ...own },
    theme: main.theme ?? null,
    lost,
  };
}

/** Once per player: their Dicer 1 theme becomes their DsN look. The DsN look they had is kept as a DsN profile. */
export async function carryThemes({
  user = game.user,
  socket = game.socket,
  notify = (key, data) => ui.notifications.info(game.i18n.format(`DICER.V2.Themes.${key}`, data)),
} = {}) {
  if (!user || user.getFlag(MODULE, DONE_FLAG)) return false;
  if (!Object.keys(readUserLooks(user, { fill: false })).length) return false;
  const current = user.getFlag(DSN, 'appearance');
  const hasLook = isObj(current) && Object.keys(current).length > 0;
  const { appearance, theme, lost } = carriedLook(user, hasLook ? current : {});
  const apply = appearance && !themeInUse(current);
  if (apply) {
    if (hasLook && !user.getFlag(DSN, 'saves')?.[PROFILE])
      await user.setFlag(DSN, 'saves', { [PROFILE]: { appearance: structuredClone(current) } });
    await applyAppearance(appearance, user, socket);
  }
  await user.setFlag(MODULE, DONE_FLAG, true);
  if (apply) {
    if (theme) notify('Carried', { name: theme.name });
    if (hasLook) notify('CarriedProfile', { profile: PROFILE });
  }
  if (lost) notify('NotCarried', {});
  return !!apply;
}
