import { describe, expect, it, vi } from 'vitest';
import {
  drawsOldDot,
  hasBoth,
  registerSixNine,
  sixNineLabels,
} from '../../src/v2/themes/six-nine.js';

const d6 = ['', '1', '2', '3', '4', '5', '6'];
const d10 = ['', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10'];

describe('six-nine labels', () => {
  it('knows a die with both a 6 and a 9', () => {
    expect(hasBoth(d10)).toBe(true);
    expect(hasBoth(d6)).toBe(false);
  });

  it('drops the dot on a die without both', () => {
    const labels = sixNineLabels(d6, 6, 'd6');
    expect(labels[6]).toBe('6\u200B');
    expect(labels[6].trim()).not.toBe('6');
    expect(d6[6]).toBe('6');
  });

  it('draws digit and dot as one spaced text on a die with both', () => {
    const labels = sixNineLabels(d10, 9, 'd10');
    expect(labels[9]).toBe('\u200B\u2008\u200A9\u200A.');
    expect(labels[9].trim()).not.toBe('9');
  });

  it('leaves other faces, the d4 and changed labels alone', () => {
    expect(sixNineLabels(d10, 5, 'd10')).toBeNull();
    expect(sixNineLabels([[], ['6']], 1, 'd4')).toBeNull();
    expect(sixNineLabels(['', '6\u200B', '9'], 1, 'd10')).toBeNull();
  });
});

describe('registerSixNine', () => {
  const oldDraw = function (c, b, e, layout, face, diceobj, labels) {
    if (labels[face.label] === '6') c.strokeText("  .", 0, 0);
    return labels[face.label];
  };

  it('wraps a Dice So Nice that still draws the old dot', () => {
    const dispose = vi.fn();
    const factory = { createTextMaterial: oldDraw, disposeCachedMaterials: dispose };
    expect(registerSixNine(factory)).toBe(true);
    expect(dispose).toHaveBeenCalled();
    const c = { strokeText: vi.fn() };
    expect(factory.createTextMaterial(c, 0, 0, {}, { label: 6 }, { shape: 'd6' }, d6)).toBe('6\u200B');
    expect(c.strokeText).not.toHaveBeenCalled();
    expect(registerSixNine(factory)).toBe(false);
  });

  it('stays out once Dice So Nice draws the dot itself', () => {
    const fixed = function (ctx) {
      return ctx.fillText('.', 0, 0);
    };
    expect(drawsOldDot(fixed)).toBe(false);
    const factory = { createTextMaterial: fixed };
    expect(registerSixNine(factory)).toBe(false);
    expect(factory.createTextMaterial).toBe(fixed);
  });

  it('spots the minified old dot', () => {
    expect(drawsOldDot(new Function('i', 'i.strokeText("  .",1,2)'))).toBe(true);
  });
});
