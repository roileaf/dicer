import { PET_ACCESSORIES } from '../../api/pet-accessories.js';
import { accessoriesFor, undress, wear } from '../../pet/chunk/accessories.js';

const route = (path) => globalThis.foundry?.utils?.getRoute?.(path) ?? path;
async function loadModel(url) {
  const loader = globalThis.game?.dice3d?.DiceFactory?.loaderGLTF;
  if (!loader) throw new Error('Dice So Nice has no model loader');
  return (await loader.loadAsync(route(url))).scene;
}

function free(template) {
  template?.traverse?.((o) => {
    o.geometry?.dispose();
    for (const m of [o.material].flat()) {
      for (const v of Object.values(m ?? {})) if (v?.isTexture) v.dispose();
      m?.dispose();
    }
  });
}

/** The models add-ons registered for the pets, and what each creature has on. */
export function createWardrobe({
  allowed = () => true,
  load = loadModel,
  onLoaded = () => {},
  accessories = PET_ACCESSORIES,
} = {}) {
  const models = new Map(); // url -> the parsed model, 'loading' or 'failed'
  const worn = new WeakMap();

  function fetchModel(url) {
    models.set(url, 'loading');
    Promise.resolve()
      .then(() => load(url))
      .then((model) => {
        models.set(url, model);
        onLoaded();
      })
      .catch((err) => {
        models.set(url, 'failed');
        console.warn(`dicer: cannot load the pet accessory ${url}`, err);
      });
  }

  function takeOff(creature) {
    undress(worn.get(creature)?.parts);
    worn.delete(creature);
  }

  return {
    /** Puts on what this kind of pet should wear now. True when that changed. */
    dress(creature, kind) {
      const wanted = [];
      for (const a of allowed() ? accessoriesFor(kind, accessories.values()) : []) {
        const model = models.get(a.model);
        if (!model) fetchModel(a.model);
        else if (typeof model === 'object') wanted.push([a, model]);
      }
      const now = worn.get(creature)?.list ?? [];
      if (now.length === wanted.length && wanted.every(([a], i) => a === now[i])) return false;
      takeOff(creature);
      const parts = [];
      for (const [a, model] of wanted) {
        try {
          parts.push(wear(creature, model, a, kind));
        } catch (err) {
          console.warn(`dicer: cannot show the pet accessory "${a.id}"`, err);
        }
      }
      worn.set(creature, { list: wanted.map(([a]) => a), parts });
      return true;
    },
    takeOff,
    /** After an accessory came or went: tries a failed model again, frees the ones nothing names. */
    tidy() {
      const named = new Set([...accessories.values()].map((a) => a.model));
      for (const [url, model] of models) {
        if (model !== 'failed' && (model === 'loading' || named.has(url))) continue;
        models.delete(url);
        if (model !== 'failed') free(model);
      }
    },
  };
}
