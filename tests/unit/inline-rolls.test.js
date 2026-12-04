// @vitest-environment jsdom
import { withInlineRolls } from '../../src/foundry/inline-rolls.js';

const d20 = (result) => ({ dice: [{ faces: 20, results: [{ result, active: true }] }] });
const chip = (roll, cls = '') =>
  `<a class="inline-roll inline-result ${cls}" data-roll="${escape(JSON.stringify(roll))}">${roll.dice[0].results[0].result}</a>`;
const parse = (json) => JSON.parse(json);

test('a message with no inline roll is returned as it is', () => {
  const m = { content: '<p>hello</p>', rolls: [] };
  expect(withInlineRolls(m, parse)).toBe(m);
  expect(withInlineRolls({ rolls: [] }, parse)).toEqual({ rolls: [] });
  expect(withInlineRolls(null, parse)).toBeNull();
});

test("inline rolls follow the message's own rolls; the rest of the message reads through", () => {
  const own = d20(3);
  const m = {
    id: 'm1',
    content: `<p>${chip(d20(17))} and ${chip(d20(5))}</p>`,
    rolls: [own],
    getFlag(scope, key) {
      return `${this.id}:${scope}.${key}`;
    },
  };
  const w = withInlineRolls(m, parse);
  expect(w.rolls).toEqual([own, d20(17), d20(5)]);
  expect(w.id).toBe('m1');
  expect(w.getFlag('dicer', 'x')).toBe('m1:dicer.x');
  expect(m.rolls).toEqual([own]);
});

test('a chip hidden from dice (inline-dsn-hidden), a deferred one and a broken one are skipped', () => {
  const m = {
    content: `${chip(d20(1), 'inline-dsn-hidden')}<a class="inline-roll roll" data-formula="1d20">1d20</a><a class="inline-roll inline-result" data-roll="%%bad">?</a>${chip(d20(9))}`,
    rolls: [],
  };
  expect(withInlineRolls(m, parse).rolls).toEqual([d20(9)]);
});

test('the content is parsed inert: an image in it is never loaded', () => {
  const spy = vi.fn();
  globalThis.__inlineProbe = spy;
  withInlineRolls({ content: `<img src="x" onerror="__inlineProbe()">${chip(d20(2))}`, rolls: [] }, parse);
  return new Promise((r) => setTimeout(r, 50)).then(() => {
    expect(spy).not.toHaveBeenCalled();
    delete globalThis.__inlineProbe;
  });
});
