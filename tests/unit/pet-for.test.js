import { petFor, readPet, PET_KINDS } from '../../src/pet/pet-for.js';

const on = () => undefined;
const user = (flag, color = '#112233') => ({ id: 'u1', color, getFlag: () => flag });

test('PET_KINDS is frozen', () => {
  expect(PET_KINDS).toEqual(['none', 'mimic', 'slime', 'dragonling', 'owl', 'frog', 'ghost', 'mushroom', 'eye', 'golem', 'cat', 'fox', 'lantern', 'imp', 'robot', 'jester', 'raven', 'spider', 'skull', 'drone']);
  expect(Object.isFrozen(PET_KINDS)).toBe(true);
});

test('no user, none view, either switch off, kind none -> null', () => {
  expect(petFor({ user: undefined, view: 'real', getSetting: on })).toBeNull();
  expect(petFor({ user: user(), view: 'none', getSetting: on })).toBeNull();
  expect(petFor({ user: user(), view: 'real', getSetting: (k) => (k === 'petsAllowed' ? false : undefined) })).toBeNull();
  expect(petFor({ user: user(), view: 'real', getSetting: (k) => (k === 'showPets' ? false : undefined) })).toBeNull();
  expect(petFor({ user: user({ kind: 'none', color: '#ffffff' }), view: 'real', getSetting: on })).toBeNull();
});

test("showOthersPets off: another player's roll brings no pet; this player's own still does", () => {
  const prev = globalThis.game;
  globalThis.game = { user: { id: 'me' } };
  try {
    const off = (k) => (k === 'showOthersPets' ? false : undefined);
    const other = { id: 'u1', getFlag: () => ({ kind: 'cat' }) };
    const mine = { id: 'me', getFlag: () => ({ kind: 'cat' }) };
    expect(petFor({ user: other, view: 'real', getSetting: off })).toBeNull();
    expect(petFor({ user: mine, view: 'real', getSetting: off })).toMatchObject({ userId: 'me', kind: 'cat' });
    expect(petFor({ user: other, view: 'real', getSetting: on })).toMatchObject({ userId: 'u1' });
  } finally {
    globalThis.game = prev;
  }
});

test('a real view gives the spec; a ghost view sets ghost true', () => {
  const u = user({ kind: 'slime', color: '#00ff00' });
  expect(petFor({ user: u, view: 'real', getSetting: on })).toEqual({ userId: 'u1', kind: 'slime', color: '#00ff00', ghost: false });
  expect(petFor({ user: u, view: 'ghost', getSetting: on }).ghost).toBe(true);
});

test("natural colours: the spec colour is null (the pet chunk fills the kind's own); readPet says natural", () => {
  const u = user({ kind: 'frog', color: '#00ff00', natural: true });
  expect(readPet(u)).toEqual({ kind: 'frog', color: '#00ff00', natural: true });
  expect(petFor({ user: u, view: 'real', getSetting: on }).color).toBeNull();
});

const fallback = (id) => readPet({ id, color: '#112233', getFlag: () => undefined }).kind;

test("a junk flag falls back to the user's own pet in the user colour", () => {
  expect(petFor({ user: user({ kind: 'hydra', color: 'red' }), view: 'real', getSetting: on })).toMatchObject({ kind: fallback('u1'), color: '#112233' });
});

test('a missing flag picks a pet from the user id: never none, the same every time, and not everyone the same', () => {
  const kinds = Array.from({ length: 40 }, (_, i) => fallback(`user${i}x9Qa`));
  for (const k of kinds) expect(PET_KINDS.slice(1)).toContain(k);
  expect(new Set(kinds).size).toBeGreaterThan(8);
  expect(fallback('abc123')).toBe(fallback('abc123'));
  expect(readPet(user(undefined))).toEqual({ kind: fallback('u1'), color: '#112233', natural: false });
});

test('no user id: a mimic', () => {
  expect(readPet({ getFlag: () => undefined }).kind).toBe('mimic');
});

test('a user with no colour gets the default gold', () => {
  expect(readPet({ id: 'u', getFlag: () => undefined })).toEqual({ kind: fallback('u'), color: '#c9a227', natural: false });
  expect(readPet(user(null, null)).color).toBe('#c9a227');
});

test('a throwing or non-object flag never throws', () => {
  const boom = () => {
    throw new Error('x');
  };
  expect(readPet({ getFlag: boom }).kind).toBe('mimic');
  expect(readPet({ flags: { dicer: { pet: 'junk' } } }).kind).toBe('mimic');
  expect(readPet(null).kind).toBe('mimic');
});
