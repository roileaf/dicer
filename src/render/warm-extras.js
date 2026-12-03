/**
 * Lazy warm-up parts: a module dice set's face layers and models (only a look that has them loads
 * this), and the table warm-up of other looks the editors ask for (createLookWarm). DiceBox.acquireWarmup queues them, as the first roll of that set would load them: without
 * this the set's first roll built and compiled them on its first frames (audit: a cold module set
 * froze the canvas 200-600 ms per program).
 */
import * as THREE from 'three';

/**
 * Loads the queued face layers and models and returns the meshes to compile. A layered material is
 * held (with its face texture) until the box's next invalidation (DiceBox._dropWarm), so the first
 * roll finds it cached instead of building it; a model is dressed by its dice system first. A load
 * that fails warns and is skipped. Never rejects.
 * @param {object} box the DiceBox
 * @param {{type: string, look: object, faces?: object, model?: string, shapeType: string,
 *   source: {system: string, dsnType: string|null}|null}[]} list
 * @param {THREE.BufferGeometry} geometry the warm-up's die geometry (every die program shares it)
 * @returns {Promise<THREE.Mesh[]>}
 */
export async function warmExtras(box, list, geometry) {
  const meshes = [];
  const ft = box._faceTextures;
  for (const x of list) {
    try {
      if (x.model) {
        if (box._modelPresets() === false) continue;
        const radius = box._geometry(x.shapeType, x.look.edges.radius).boundingSphere.radius;
        const model = await box._loadModel(x.model, { radius });
        if (!model?.geometry || !model.material) continue;
        const systemInstance = x.source ? box._systemOf(x.source.system) : null;
        if (systemInstance) model.dress?.(model, { systemInstance, ...x.source, type: x.type, appearance: x.look });
        for (const m of [model.material].flat()) if (m?.isMaterial) meshes.push(new THREE.Mesh(model.geometry, m));
      } else if (ft && (box._faceLayers() !== false || x.faces.key.startsWith('look|'))) {
        const tex = await ft.acquire(x.faces);
        const mat = tex?.texture && box._material(x.look, box._flags(), x.shapeType, undefined, x.faces, false, tex, x.source);
        if (!mat || box._warmHeld.has(mat)) {
          ft.release(x.faces);
          continue;
        }
        box._retain(mat);
        box._warmHeld.set(mat, () => (box._release(mat), ft.release(x.faces)));
        meshes.push(new THREE.Mesh(geometry, mat), new THREE.Mesh(geometry, box._keptFade(mat)));
      }
    } catch (err) {
      console.warn('dicer: cannot warm up a dice set’s faces or model', err);
    }
  }
  return meshes;
}

/**
 * The table warm-up of looks the appearance editor and theme browser ask for (game.dice3d
 * _warmLook / _throwLook: their previews draw in a renderer of their own, which warms nothing on
 * the table). warm(looks) compiles them through the box (resolved die looks or appearances, with
 * their kept fades, face layers and models); calls while one runs coalesce, so only the latest
 * looks compile next. Resolves once nothing is queued; never rejects.
 * @param {{getBox: () => object|null, getRenderer: () => object|null, warn?: Function}} o
 * @returns {(looks: object[]) => Promise<void>}
 */
export function createLookWarm({ getBox, getRenderer, warn = (m, e) => console.warn(m, e) }) {
  let queued = null;
  let queue = null;
  const pass = async (renderer, warm) => {
    try {
      await renderer.warmup(warm.materials, warm.geometry, warm.fades);
      const more = warm.extras ? await warm.extras() : null;
      if (more?.length) await renderer.warmObjects(more);
    } catch (err) {
      if (err?.reason !== 'timeout') warn('dicer: look warm-up failed', err);
    } finally {
      warm.release();
    }
  };
  return (looks) => {
    queued = looks;
    return (queue ??= (async () => {
      try {
        while (queued) {
          const next = queued;
          queued = null;
          const box = getBox();
          const renderer = getRenderer();
          if (!box || !renderer) return;
          await pass(renderer, box.acquireWarmup(undefined, next));
        }
      } finally {
        queue = null;
      }
    })());
  };
}
