/** Whose pet a roll shows. World-start code: keep it byte-lean. */
export const PET_KINDS = Object.freeze(['none', 'mimic', 'slime', 'dragonling', 'owl', 'frog', 'ghost', 'mushroom', 'eye', 'golem', 'cat', 'fox', 'lantern', 'imp', 'robot', 'jester', 'raven', 'spider', 'skull', 'drone']);
const HEX = /^#[0-9a-f]{6}$/i;
const ok = (c) => (HEX.test(String(c)) ? String(c) : null);

/**
 * The user's `dicer.pet` flag, validated: a bad kind or colour falls back to the defaults; natural:
 * its own colours. With no pet picked, the kind comes from the user id, so players start with
 * different pets and every client shows the same one. Never throws.
 */
export function readPet(user) {
  let f;
  try {
    f = user?.getFlag?.('dicer', 'pet') ?? user?.flags?.dicer?.pet;
  } catch {
    /* unreadable flag: defaults */
  }
  let h = 0;
  for (const c of String(user?.id ?? '')) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return {
    kind: PET_KINDS.includes(f?.kind) ? f.kind : user?.id ? PET_KINDS[1 + (h % (PET_KINDS.length - 1))] : 'mimic',
    color: ok(f?.color) ?? ok(user?.color) ?? '#c9a227',
    natural: f?.natural === true,
  };
}

/** The PetSpec for a roll, or null: no roller, no view, either switch off, or the kind 'none'. Color null: the kind's natural colours (the pet chunk's). */
export function petFor({ user, view, getSetting }) {
  if (!user || view === 'none' || getSetting('petsAllowed') === false || getSetting('showPets') === false) return null;
  // showOthersPets off: only this player's own pet comes
  if (getSetting('showOthersPets') === false && user.id !== globalThis.game?.user?.id) return null;
  const { kind, color, natural } = readPet(user);
  return kind === 'none' ? null : { userId: user.id, kind, color: natural ? null : color, ghost: view === 'ghost' };
}
