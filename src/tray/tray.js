/**
 * The dice tray on this screen (tray-model.js has the rules): an element just under the dice
 * canvas, drawn from the tray look, that every roll this screen shows lands in. Its rim drags it,
 * its corner grip resizes it (the place is saved to the client `trayRect`); with trayShow 'rolls'
 * it slides in while dice are on screen and out once they clear. Its tuck button sets trayShow to
 * 'rolls'; while tucked away, a tab at the bottom of the screen under it sets 'always' again.
 */
import {
  trayLookFor,
  trayPixels,
  trayFractions,
  trayStyle,
  traySound,
  trayArea,
  perchRect,
  STITCH_SVG,
} from './tray-model.js';

/** The table tray element's id, and the event the document gets when it slides in or out. */
export const TRAY_ID = 'dicer-table-tray';
export const TRAY_EVENT = 'dicertray';

/** How often a tray that shows only during rolls checks that the dice have started fading. */
const HIDE_POLL_MS = 100;

/**
 * @param {object} deps
 * @param {(key: string) => unknown} deps.getSetting
 * @param {(key: string, value: unknown) => unknown} deps.setSetting
 * @param {() => {left, top, width, height}} deps.measure the stage
 * @param {(path: string) => string} [deps.route] a data path as a url
 * @param {() => number} [deps.activeRolls] dice rolls on screen (trayShow 'rolls')
 * @param {Document} [deps.doc]
 */
export function createTray({
  getSetting,
  setSetting,
  measure,
  route = (p) => p,
  activeRolls = () => 0,
  doc = globalThis.document,
}) {
  let el = null;
  let tab = null; // the pull tab of a tucked-away tray (a sibling: it shows while the tray is hidden)
  let look = null;
  let px = null;
  let poll = null;
  let previewing = false; // the Dice tray window is open: shown whatever trayShow says
  let raised = false; // over windows with the dice (kept for a tray built again)

  const lookNow = () =>
    trayLookFor({
      mode: getSetting('trayMode'),
      mine: getSetting('myTray'),
      table: getSetting('tableTray'),
    });
  const showMode = () => (getSetting('trayShow') === 'rolls' ? 'rolls' : 'always');

  function place() {
    if (!el) return;
    const stage = measure();
    px = trayPixels(getSetting('trayRect'), stage);
    Object.assign(el.style, {
      left: `${px.left}px`,
      top: `${px.top}px`,
      width: `${px.width}px`,
      height: `${px.height}px`,
    });
    tab.style.left = `${px.left + px.width / 2}px`;
    tab.style.top = `${stage.top + stage.height}px`;
  }

  const tip = (key, fallback) => globalThis.game?.i18n?.localize?.(key) ?? fallback;

  /** A round rim button (pop out, tuck) that never starts a drag. */
  function rimButton(cls, label, icon, onClick) {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.dataset.tooltip = label;
    b.setAttribute('aria-label', label);
    b.innerHTML = `<i class="fa-solid ${icon}"></i>`;
    b.addEventListener('pointerdown', (e) => e.stopPropagation());
    b.addEventListener('click', onClick);
    return b;
  }

  const saveShow = (v) => Promise.resolve(setSetting('trayShow', v)).catch(() => {});

  /** Drags the tray (`mode` 'move') or its corner ('size') with the pointer; the place is saved on release. */
  function drag(event, mode) {
    if (event.button !== 0 || !px) return;
    event.preventDefault();
    const start = { x: event.clientX, y: event.clientY, ...px };
    const stage = measure();
    el.classList.add('is-dragging');
    const move = (e) => {
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      const next =
        mode === 'move'
          ? { ...start, left: start.left + dx, top: start.top + dy }
          : {
              ...start,
              width: Math.max(120, start.width + dx),
              height: Math.max(90, start.height + dy),
            };
      // the same rules as a stored place (kept inside the stage, never too small), shown live
      const fr = trayFractions(next, stage);
      const shown = trayPixels(fr, stage);
      Object.assign(el.style, {
        left: `${shown.left}px`,
        top: `${shown.top}px`,
        width: `${shown.width}px`,
        height: `${shown.height}px`,
      });
      px = shown;
    };
    const up = () => {
      doc.removeEventListener('pointermove', move);
      doc.removeEventListener('pointerup', up);
      el?.classList.remove('is-dragging');
      if (px) Promise.resolve(setSetting('trayRect', trayFractions(px, stage))).catch(() => {});
    };
    doc.addEventListener('pointermove', move);
    doc.addEventListener('pointerup', up);
  }

  function build() {
    el = doc.createElement('div');
    el.id = TRAY_ID;
    el.className = raised ? 'dicer-tt dicer-above' : 'dicer-tt';
    el.setAttribute('aria-hidden', 'true');
    // the hexagon and octagon draw their rim and floor here (clipped to the shape)
    const skin = doc.createElement('div');
    skin.className = 'dicer-tt-skin';
    const stitch = doc.createElement('div'); // a leather rim's stitches along the shape
    stitch.className = 'dicer-tt-stitch';
    stitch.innerHTML = STITCH_SVG;
    skin.append(stitch);
    el.append(skin);
    for (const side of ['top', 'right', 'bottom', 'left']) {
      const edge = doc.createElement('div');
      edge.className = `dicer-tt-edge dicer-tt-edge-${side}`;
      edge.addEventListener('pointerdown', (e) => drag(e, 'move'));
      el.append(edge);
    }
    const grip = doc.createElement('div');
    grip.className = 'dicer-tt-grip';
    grip.addEventListener('pointerdown', (e) => drag(e, 'size'));
    // the tray in a window of its own (another screen), one click away from the table
    const pop = rimButton('dicer-tt-popout', tip('DICER.DiceTray.PopOut', 'Pop out'), 'fa-up-right-from-square', () =>
      globalThis.Hooks?.callAll('dicerTrayPopOut'),
    );
    const tuck = rimButton('dicer-tt-tuck', tip('DICER.DiceTray.Tuck', 'Tuck away'), 'fa-angles-down', () => saveShow('rolls'));
    el.append(grip, pop, tuck);
    tab = doc.createElement('button');
    tab.type = 'button';
    tab.className = 'dicer-tt-tab';
    tab.hidden = true;
    tab.dataset.tooltip = tip('DICER.DiceTray.Untuck', 'Show the dice tray');
    tab.setAttribute('aria-label', tab.dataset.tooltip);
    tab.innerHTML = '<i class="fa-solid fa-angles-up"></i>';
    tab.addEventListener('click', () => saveShow('always'));
    // just under the dice canvas: after the board, as the canvas's layer is
    const board = doc.getElementById('board');
    if (board) board.after(el, tab);
    else doc.body.append(el, tab);
  }

  /** The pull tab shows while a tucked-away tray is out of sight. */
  const paintTab = () => {
    if (tab) tab.hidden = !(showMode() === 'rolls' && el?.classList.contains('is-hidden'));
  };

  /**
   * Slides the tray out (true) or back in, and says so: a TRAY_EVENT on the document (the pets on
   * its rim leave with it, pets.js). Nothing when it already is.
   */
  function setHidden(on) {
    paintTab();
    if (!el || el.classList.contains('is-hidden') === on) return;
    el.classList.toggle('is-hidden', on);
    paintTab();
    doc.dispatchEvent?.(new Event(TRAY_EVENT));
  }

  function remove() {
    el?.remove();
    tab?.remove();
    el = tab = px = null;
  }

  function hideWhenClear() {
    clearInterval(poll);
    poll = setInterval(() => {
      if (activeRolls() > 0) return;
      clearInterval(poll);
      poll = null;
      if (showMode() === 'rolls' && !previewing) setHidden(true);
    }, HIDE_POLL_MS);
  }

  return {
    /** Re-reads the settings: draws, restyles, moves or removes the tray. */
    refresh() {
      look = lookNow();
      if (!look) return remove();
      if (!el) build();
      el.dataset.surface = look.surface;
      el.dataset.rim = look.rim.style;
      el.dataset.shape = look.shape;
      for (const [k, v] of Object.entries(trayStyle(look, route))) el.style.setProperty(k, v);
      setHidden(showMode() === 'rolls' && !previewing && !(activeRolls() > 0));
      place();
    },
    /**
     * The px rect dice land in, or null with no tray (the roll area decides): the floor, its edges
     * at the rim's inner edge, so the dice's walls are the tray's own sides (no gap before them).
     */
    area() {
      if (!el || !look || !px) return null;
      return { ...trayArea(px, look), strict: true }; // strict: never grown past the tray
    },
    /** Dice are coming: a tray that shows only during rolls slides in, and out once they clear. */
    rolling() {
      if (!el || showMode() !== 'rolls') return;
      setHidden(false);
      hideWhenClear();
    },
    /** The Dice tray window opened (true) or closed: while open the tray shows, so its look can be seen. */
    preview(on) {
      previewing = !!on;
      if (!el) return;
      if (previewing) setHidden(false);
      else if (showMode() === 'rolls' && !(activeRolls() > 0)) setHidden(true);
    },
    /** Over windows with the dice (diceAboveWindows). */
    raise(on) {
      raised = !!on;
      el?.classList.toggle('dicer-above', raised);
      tab?.classList.toggle('dicer-above', raised);
    },
    /** The px strip along the tray's top rim the pets sit on, or null (no tray, or one slid away). */
    perch() {
      if (!el || !look || !px || el.classList.contains('is-hidden')) return null;
      return perchRect(px, look);
    },
    /** The table sound of the tray's surface, or null with no tray. */
    sound: () => (look ? traySound(look) : null),
    get element() {
      return el;
    },
    dispose() {
      clearInterval(poll);
      remove();
    },
  };
}
