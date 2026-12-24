/**
 * The message with its inline roll results ([[5d20]] in the text) added after its own rolls, as
 * Dice So Nice throws them; the message itself when it has none. Chips marked inline-dsn-hidden
 * and unreadable ones are left out. The content is parsed in a template: nothing in it loads.
 */
export function withInlineRolls(message, parseRoll = (json) => foundry.dice.Roll.fromJSON(json)) {
  if (!message?.content?.includes?.('inline-roll')) return message;
  const t = document.createElement('template');
  t.innerHTML = message.content;
  const extra = [];
  for (const el of t.content.querySelectorAll('.inline-roll.inline-result:not(.inline-dsn-hidden)')) {
    try {
      extra.push(parseRoll(unescape(el.dataset.roll)));
    } catch {
      // unreadable: skipped
    }
  }
  if (!extra.length) return message;
  const rolls = [...(message.rolls ?? []), ...extra];
  return new Proxy(message, {
    get: (o, k) => (k === 'rolls' ? rolls : typeof o[k] === 'function' ? o[k].bind(o) : o[k]),
  });
}
