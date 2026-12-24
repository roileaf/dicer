/**
 * Table warm-ups for the appearance editor and the theme browser. Their previews draw in a renderer
 * of their own (thumbnailer.js: another GL context), so nothing they compile helps the table: a
 * Throw of a look whose program changed froze the canvas compiling it (twice ~240 ms; a cold module
 * dice set 200-600 ms). These compile the look on the table (game.dice3d._warmLook, which skips
 * while dice roll) ahead of the Throw.
 */

/** Quiet time after the last edit before the editor's working look is compiled on the table. */
export const TABLE_WARM_MS = 600;

const dice3d = () => globalThis.game?.dice3d;

/** Compiles `theme` on the table now (unless dice roll); never throws. */
export function warmOnTable(theme, api = dice3d()) {
  try {
    if (typeof api?._warmLook === 'function') return api._warmLook(theme, { idle: true });
  } catch {
    // a table that cannot warm only means the Throw compiles
  }
  return Promise.resolve();
}

/**
 * The editor's debounced warm-up: schedule(theme) on each preview pass; the latest theme is
 * compiled once edits pause for `delay` ms, and the same theme twice in a row only once.
 */
export function createTableWarm({ api = dice3d, delay = TABLE_WARM_MS, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let timer = null;
  let last = null;
  return {
    schedule(theme) {
      if (timer !== null) clearTimer(timer);
      timer = setTimer(() => {
        timer = null;
        let key = null;
        try {
          key = JSON.stringify(theme);
        } catch {
          // not comparable: compile it
        }
        if (key !== null && key === last) return;
        last = key;
        warmOnTable(theme, api());
      }, delay);
    },
    cancel() {
      if (timer !== null) clearTimer(timer);
      timer = null;
    },
  };
}

/**
 * The theme browser's warm-up of the entry whose details opened: in an idle moment (a 2 s cap),
 * so opening the panel stays instant. Returns a cancel function.
 */
export function warmWhenIdle(theme, { api = dice3d, idle = globalThis.requestIdleCallback, cancelIdle = globalThis.cancelIdleCallback } = {}) {
  const run = () => warmOnTable(theme, api());
  if (typeof idle === 'function') {
    const id = idle(run, { timeout: 2000 });
    return () => cancelIdle?.(id);
  }
  const id = setTimeout(run, 200);
  return () => clearTimeout(id);
}
