import { vi } from 'vitest';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function mergeUpdate(target, change) {
  for (const [key, value] of Object.entries(change)) {
    if (key.startsWith('-=')) delete target[key.slice(2)];
    else if (isObj(value)) target[key] = mergeUpdate(isObj(target[key]) ? target[key] : {}, value);
    else target[key] = value;
  }
  return target;
}

export function hookBus() {
  const all = new Map();
  let next = 0;
  const bus = {
    fired: [],
    on: (name, fn) => {
      if (!all.has(name)) all.set(name, new Map());
      all.get(name).set(++next, fn);
      return next;
    },
    off: (name, id) => void all.get(name)?.delete(id),
    callAll: (name, ...args) => {
      bus.fired.push(name);
      for (const fn of [...(all.get(name)?.values() ?? [])]) fn(...args);
    },
  };
  return bus;
}

/** A user or an actor whose flags merge, as Foundry's do; `onUpdate` hears each change. */
export function flagDoc(id, flags = {}, { onUpdate = () => {}, ...rest } = {}) {
  const doc = {
    id,
    flags: { dicer: {}, 'dice-so-nice': {}, ...structuredClone(flags) },
    isOwner: true,
    getFlag: (scope, key) => doc.flags[scope]?.[key],
    update: async (change) => {
      mergeUpdate(doc.flags, structuredClone(change));
      onUpdate(doc, { flags: change });
    },
    setFlag: vi.fn((scope, key, value) => doc.update({ [scope]: { [key]: value } })),
    unsetFlag: vi.fn((scope, key) => doc.update({ [scope]: { [`-=${key}`]: null } })),
    ...rest,
  };
  return doc;
}

export const settle = (ms = 0) => new Promise((done) => setTimeout(done, ms));
