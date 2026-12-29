/** A die term: count, d, faces, then modifiers (kh1, r<2, x...). */
const DIE = String.raw`\d*d(?:\d+|f|%)[a-z\d<>=]*`;
const SUM = new RegExp(String.raw`^[-+]?(?:${DIE}|\d+)(?:[-+](?:${DIE}|\d+))*$`, 'i');

/**
 * The flat bonus a formula adds to its dice ("1d6 + 2" is 2, "2d8 - 1 + 1d4" is -1): the plain numbers
 * of a sum of dice and numbers, flavour ([fire]), brackets and spaces aside. 0 for anything else
 * (a product, a function, a pool, a bracket after a minus), so the badge never shows a wrong number.
 */
export function flatBonus(formula) {
  const f = String(formula ?? '').replace(/\[[^\]]*\]/g, '').replace(/[\s(){}]/g, '');
  if (!SUM.test(f) || /-\s*[({]/.test(String(formula))) return 0;
  let n = 0;
  for (const [, sign, v] of f.matchAll(/(^|[-+])(\d+)(?=[-+]|$)/g)) n += sign === '-' ? -v : +v;
  return n;
}

/** The badge text: "+2", "−1" (a real minus sign), "" for no bonus. */
export const bonusText = (bonus) => (!bonus ? '' : bonus > 0 ? `+${bonus}` : `\u2212${-bonus}`);
