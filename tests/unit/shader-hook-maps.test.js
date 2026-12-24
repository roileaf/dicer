import { chainShaderHook } from '../../src/render/dice-material.js';

const FS = 'void main() {\n#include <map_fragment>\n}';
const mat = (extra = {}) => ({ onBeforeCompile() {}, userData: { programKey: 'k' }, map: null, emissiveMap: null, ...extra });
const compile = (m) => {
  const shader = { vertexShader: 'void main() {}', fragmentShader: FS, uniforms: { a: 1 }, defines: {} };
  m.onBeforeCompile(shader, null);
  return shader;
};
// Ember Lunar Dice's Aura hook: DSN dice always have a map, Dicer's never do.
const aura = (shader) => {
  shader.uniforms.time = { value: 0 };
  shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', 'vec4 t = texture2D(map, vMapUv);');
};

test('a hook that samples a map the material lacks is undone and reported, like a throwing one', () => {
  const m = mat();
  const onError = vi.fn();
  chainShaderHook(m, 'aura', 'c', aura, onError);
  const shader = compile(m);
  expect(shader.fragmentShader).toBe(FS);
  expect(shader.uniforms).toEqual({ a: 1 });
  expect(onError).toHaveBeenCalledTimes(1);
  expect(String(onError.mock.calls[0][0])).toMatch(/map/);
});

test('the same for any other map varying (emissiveMap -> vEmissiveMapUv)', () => {
  const m = mat();
  const onError = vi.fn();
  const hook = (s) => (s.fragmentShader = s.fragmentShader.replace('}', 'vec4 e = texture2D(emissiveMap, vEmissiveMapUv);\n}'));
  chainShaderHook(m, 'ragen', 'c', hook, onError);
  expect(compile(m).fragmentShader).toBe(FS);
  expect(onError).toHaveBeenCalledTimes(1);
});

test('a material that has the map keeps the hook', () => {
  const m = mat({ map: {} });
  const onError = vi.fn();
  chainShaderHook(m, 'aura', 'c', aura, onError);
  expect(compile(m).fragmentShader).toContain('vMapUv');
  expect(onError).not.toHaveBeenCalled();
});

test('a hook that uses no map varying is kept', () => {
  const m = mat();
  const onError = vi.fn();
  chainShaderHook(m, 'x', 'c', (s) => (s.fragmentShader = s.fragmentShader.replace('}', 'float k = 1.0;\n}')), onError);
  expect(compile(m).fragmentShader).toContain('float k');
  expect(onError).not.toHaveBeenCalled();
});
