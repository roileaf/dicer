import { MATERIALS } from '../../api/theme-registry.js';

export const HOOK_SETTING = 'addon';
const NONE = 'none';

// DsN reads both when it draws the settings, so what an add-on registers later shows up too
const options = { [NONE]: 'DICER.V2.Material.AddonNone' };
const shownFor = [];

/** The setting of a look whose `material` names a surface an add-on registered. */
export const hookSettingOf = (id) =>
  typeof id === 'string' && MATERIALS.has(id) ? { [HOOK_SETTING]: id } : {};

export function offerHook(id, label) {
  options[id] = label;
  shownFor.splice(0, shownFor.length, ...Object.keys(options));
}

export function withdrawHook(id) {
  delete options[id];
  const left = Object.keys(options);
  shownFor.splice(0, shownFor.length, ...(left.length > 1 ? left : []));
}

export function addHookSetting(material, V) {
  options[NONE] = V('AddonNone');
  material.addSettingSelect({
    id: HOOK_SETTING,
    name: V('Addon'),
    defaultValue: NONE,
    options,
    showIf: { [HOOK_SETTING]: shownFor },
  });
  return material;
}

const hookOf = (appearance) =>
  appearance?.isGhost ? null : MATERIALS.get(appearance?.materialSettings?.[HOOK_SETTING]);

/** A surface that moves needs frames after the die has stopped. */
export function markHook(mat, appearance) {
  const on = !!hookOf(appearance);
  mat.userData.dicerHook = on;
  if (on) mat.userData.animated = true;
}

const warned = new Set();

/** Runs an add-on's shader code after Dicer's own; a hook that throws leaves the shader as it was. */
export function runHook(shader, mat, dieType, appearance, dice3d = globalThis.game?.dice3d) {
  const entry = hookOf(appearance);
  if (!entry) return false;
  const { vertexShader, fragmentShader } = shader;
  try {
    shader.uniforms.uTime = dice3d?.uniforms?.time ?? { value: 0 };
    shader.fragmentShader = `uniform float uTime;\n#define vDicerPosition vLocalPos\n${fragmentShader}`;
    entry.run(shader, mat, { themeId: entry.themeId, dieType });
    return true;
  } catch (err) {
    Object.assign(shader, { vertexShader, fragmentShader });
    if (!warned.has(entry.cacheKey))
      console.warn(`dicer: the animated material "${entry.cacheKey}" failed`, err);
    warned.add(entry.cacheKey);
    return false;
  }
}
