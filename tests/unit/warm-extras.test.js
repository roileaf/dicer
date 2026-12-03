import { createLookWarm } from '../../src/render/warm-extras.js';

function fakes() {
  const released = [];
  let n = 0;
  let finish;
  const renderer = {
    warmup: vi.fn(() => new Promise((r) => (finish = r))),
    warmObjects: vi.fn(async () => {}),
  };
  const box = {
    acquireWarmup: vi.fn(() => {
      const id = n++;
      return { materials: [], geometry: {}, fades: [], extras: null, release: () => released.push(id) };
    }),
  };
  return { renderer, box, released, finish: () => finish() };
}

test('createLookWarm compiles other looks through the box, coalescing to the latest while one runs', async () => {
  const { renderer, box, released, finish } = fakes();
  const warm = createLookWarm({ getBox: () => box, getRenderer: () => renderer });
  const a = [{ appearance: { body: 'a' } }];
  const b = [{ appearance: { body: 'b' } }];
  const c = [{ appearance: { body: 'c' } }];
  const p1 = warm(a);
  expect(warm(b)).toBe(p1);
  expect(warm(c)).toBe(p1);
  expect(box.acquireWarmup.mock.calls).toEqual([[undefined, a]]);
  finish();
  await vi.waitFor(() => expect(box.acquireWarmup).toHaveBeenCalledTimes(2));
  expect(box.acquireWarmup.mock.calls[1]).toEqual([undefined, c]); // b was superseded
  finish();
  await p1;
  expect(released).toEqual([0, 1]);
});

test('a module set’s extras compile too; a failed compile warns, releases and never rejects; no engine: nothing', async () => {
  const { renderer, box, released } = fakes();
  const mesh = {};
  box.acquireWarmup.mockImplementationOnce(() => ({ materials: [], geometry: {}, fades: [], extras: async () => [mesh], release: () => released.push('x') }));
  renderer.warmup = vi.fn(async () => {});
  const warn = vi.fn();
  const warm = createLookWarm({ getBox: () => box, getRenderer: () => renderer, warn });
  await warm([{}]);
  expect(renderer.warmObjects).toHaveBeenCalledWith([mesh]);
  renderer.warmup = vi.fn(async () => {
    throw new Error('lost');
  });
  await expect(warm([{}])).resolves.toBeUndefined();
  expect(warn).toHaveBeenCalledTimes(1);
  expect(released).toEqual(['x', 0]); // the mocked first acquire took no id
  const none = createLookWarm({ getBox: () => null, getRenderer: () => renderer });
  await expect(none([{}])).resolves.toBeUndefined();
});
