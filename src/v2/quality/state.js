import { TIER_ORDER, TIERS } from '../../render/quality.js';

export const DEFAULT_TIER = 'high';
let tier = DEFAULT_TIER;

// one uniform for every die with an inside: a new tier reaches the dice on the board with no recompile
export const interiorSteps = { value: TIERS[tier].interiorSteps };

export const currentTier = () => tier;
export const tierConfig = () => TIERS[tier];

export function setTier(name) {
  if (!TIER_ORDER.includes(name) || name === tier) return false;
  tier = name;
  interiorSteps.value = TIERS[name].interiorSteps;
  return true;
}
