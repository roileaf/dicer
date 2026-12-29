const OLD_DOT = /(["'`]) {2}\.\1/;
const PLAIN = '\u200B';
const SPACED = (digit) => `\u200B\u2008\u200A${digit}\u200A.`;

const exact = (label) => (typeof label === 'string' ? label.trim() : String(label ?? ''));

export function hasBoth(labels) {
  const all = (labels ?? []).map(exact);
  return all.includes('6') && all.includes('9');
}

export function sixNineLabels(labels, index, shape) {
  if (shape === 'd4' || !Array.isArray(labels)) return null;
  const label = labels[index];
  if (label !== '6' && label !== '9') return null;
  const copy = [...labels];
  copy[index] = hasBoth(labels) ? SPACED(label) : `${label}${PLAIN}`;
  return copy;
}

export function drawsOldDot(draw) {
  return typeof draw === 'function' && OLD_DOT.test(Function.prototype.toString.call(draw));
}

export function registerSixNine(factory) {
  const owner = factory && Object.getPrototypeOf(factory);
  const draw = owner?.createTextMaterial;
  if (!drawsOldDot(draw) || draw.dicerSixNine) return false;
  const wrapped = function (context, bump, emissive, layout, face, diceobj, labels, ...rest) {
    const swapped = sixNineLabels(labels, face?.label, diceobj?.shape);
    return draw.call(
      this,
      context,
      bump,
      emissive,
      layout,
      face,
      diceobj,
      swapped ?? labels,
      ...rest,
    );
  };
  wrapped.dicerSixNine = true;
  owner.createTextMaterial = wrapped;
  try {
    factory.disposeCachedMaterials?.();
  } catch (err) {
    console.warn('dicer: cannot renew the dice materials', err);
  }
  return true;
}
