/**
 * Reading a free die physically (rolling by hand): the face that landed counts. Only the lazy hand
 * chunk uses this module; what the physics worker's face readers need (read-side.js) is in world
 * start.
 */
import { resultOf } from './dice-shapes.js';
import { COCKED_FRACTION } from '../physics/protocol.js';
import { rank, readTopFace } from './face-reader.js';
import { flatGap, isD16, readSign, topFaceClearance } from './read-side.js';

/** H-2: a die is cocked below this fraction of its own flat gap (a coin: cap |y| below 0.5). */
export { COCKED_FRACTION, flatGap, readSign, topFaceClearance };

export const isCocked = (shape, q) => topFaceClearance(shape, q) < COCKED_FRACTION * flatGap(shape);

/**
 * The face that counts: readTopFace, except the d16, whose face on the table is mapped to its
 * paired top kite (buildTrapezohedron pairs faces summing to 17: top k with bottom (k + 3) mod 8).
 */
export function readFace(shape, q) {
  if (!isD16(shape)) return readTopFace(shape, q);
  const v = shape.values;
  return v.indexOf(17 - v[rank(shape, q, -1)[0]]);
}

/** Foundry result of the die at pose q; 'd100tens' gives the tens part (face 10 shows 00 = 0). */
export function readResult(shape, q, variant) {
  const v = shape.values[readFace(shape, q)];
  return variant === 'd100tens' ? (v % 10) * 10 : resultOf(v, variant);
}

/** A d100 from its two d10 reads; 00 + 0 is 100. */
export const combineD100 = (tens, ones) => tens + (ones % 10) || 100;
