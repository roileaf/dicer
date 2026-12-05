import { GROUP } from '../sounds/register.js';

export const ENAMEL_INK = 'dicer.enamel';

export const FILL_INKS = Object.freeze({
  gold: 'metal',
  silver: 'metal',
  holo: 'holographic',
  glow: 'glowing',
  enamel: ENAMEL_INK,
});

export const ENAMEL_GLSL = /* glsl */ `
void diceInk( inout DiceInk ink, in DiceInkInfo info ) {
	ink.metalness = 0.0;
	ink.roughness = 0.15;
	ink.clearcoat = 1.0;
}
`;

export const INK_SETTING_DEFAULTS = Object.freeze({ glowing: Object.freeze({ strength: 1 }) });

export const labelInkOf = (fill) => (Object.hasOwn(FILL_INKS, fill) ? FILL_INKS[fill] : null);

export function registerInks(dice3d, DiceLabelInk) {
  if (typeof DiceLabelInk !== 'function' || typeof dice3d?.addLabelInk !== 'function') return [];
  const enamel = new DiceLabelInk(ENAMEL_INK, 'DICER.V2.Ink.enamel', GROUP).setShader(ENAMEL_GLSL);
  dice3d.addLabelInk(enamel);
  return [enamel.id];
}
