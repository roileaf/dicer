import { bonusText, flatBonus } from '../../core/flat-bonus.js';

const CLASS = 'dicer-hand-bonus-v2';
const STYLE_ID = 'dicer-hand-bonus-v2-style';
const GAP_PX = 10;
const CSS = `.${CLASS} {
  position: fixed;
  left: 0;
  top: 0;
  z-index: 1001;
  padding: 2px 10px;
  border-radius: 999px;
  background: rgba(15, 15, 20, 0.82);
  color: #ffd54a;
  font-size: 22px;
  font-weight: bold;
  font-variant-numeric: tabular-nums;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.45);
  pointer-events: none;
  transition: opacity 0.15s;
}
.${CLASS}[hidden] {
  display: none;
}`;

const env = () => ({
  game: globalThis.game,
  doc: globalThis.document,
  raf: (fn) => globalThis.requestAnimationFrame(fn),
  caf: (id) => globalThis.cancelAnimationFrame(id),
});

export function pendingBonus(messageId, { game } = env()) {
  const record = game?.dice3d?.pendingThrows?.pending?.get?.(messageId);
  if (!record || record.userId !== game?.user?.id) return 0;
  return flatBonus(record.formula);
}

function freeOf(box) {
  const mouse = box?.inputHandler?.mouse;
  const held = new Set([...(mouse?.heldPersistentDice ?? []), ...(mouse?.pendingThrowDice ?? [])]);
  return (mesh) => !!mesh && !held.has(mesh) && !mesh.persistentThrow;
}

export function untouched(meshes, { game } = env()) {
  let gone = false;
  return () => {
    if (!gone && !meshes.every(freeOf(game?.dice3d?.box))) gone = true;
    return gone ? [] : meshes;
  };
}

export function waitingDice(messageId, { game } = env()) {
  const box = game?.dice3d?.box;
  const list = box?.persistentDiceList;
  if (!Array.isArray(list)) return [];
  const free = freeOf(box);
  const eligible = new Set(Array.isArray(box.outlines?.eligible) ? box.outlines.eligible : []);
  return list.filter(
    (mesh) => (mesh?.userData?.guestPendingId === messageId || eligible.has(mesh)) && free(mesh),
  );
}

function screenOf(mesh, camera, rect) {
  const center = mesh.getWorldPosition(mesh.position.clone());
  const edge = center.clone();
  const radius = mesh.geometry?.boundingSphere?.radius ?? 0;
  const scale = mesh.getWorldScale ? mesh.getWorldScale(mesh.scale.clone()).x : 1;
  edge.x += radius * scale;
  const toPx = (v) => {
    const p = v.project(camera);
    return { x: rect.left + ((p.x + 1) / 2) * rect.width, y: rect.top + ((1 - p.y) / 2) * rect.height };
  };
  const c = toPx(center);
  const e = toPx(edge);
  return { x: c.x, y: c.y, r: Math.abs(e.x - c.x) };
}

export function badgeSpot(meshes, { game } = env()) {
  const box = game?.dice3d?.box;
  const camera = box?.camera;
  const rect = box?.renderer?.domElement?.getBoundingClientRect?.();
  if (!camera || !rect || !rect.width || !meshes.length) return null;
  const spots = meshes.map((mesh) => screenOf(mesh, camera, rect));
  const right = Math.max(...spots.map((s) => s.x + s.r));
  const y = spots.reduce((sum, s) => sum + s.y, 0) / spots.length;
  return Number.isFinite(right) && Number.isFinite(y) ? { x: right + GAP_PX, y } : null;
}

export function createHandBonus(given = null) {
  const now = () => given ?? env();
  const shown = new Map();

  function style(doc) {
    if (doc.getElementById(STYLE_ID)) return;
    const el = doc.createElement('style');
    el.id = STYLE_ID;
    el.textContent = CSS;
    doc.head.append(el);
  }

  function paint(messageId) {
    const entry = shown.get(messageId);
    if (!entry) return;
    let spot = null;
    try {
      spot = badgeSpot(entry.dice(), now());
    } catch {
      spot = null;
    }
    if (spot) {
      entry.el.style.transform = `translate(${spot.x.toFixed(1)}px, ${spot.y.toFixed(1)}px) translate(0, -50%)`;
      entry.el.hidden = false;
    } else entry.el.hidden = true;
    entry.frame = now().raf(() => paint(messageId));
  }

  function open(messageId) {
    return show(messageId, pendingBonus(messageId, now()), () => waitingDice(messageId, now()));
  }

  function show(messageId, bonus, dice) {
    if (shown.has(messageId) || !bonus) return false;
    const { doc } = now();
    style(doc);
    const el = doc.createElement('div');
    el.className = CLASS;
    el.textContent = bonusText(bonus);
    el.hidden = true;
    el.dataset.message = messageId;
    doc.body.append(el);
    shown.set(messageId, { el, frame: null, dice });
    paint(messageId);
    return true;
  }

  function close(messageId) {
    const entry = shown.get(messageId);
    if (!entry) return false;
    if (entry.frame != null) now().caf(entry.frame);
    entry.el.remove();
    shown.delete(messageId);
    return true;
  }

  return { open, show, close, paint, shown };
}

let shared = null;
export const handBonus = () => (shared ??= createHandBonus());

export function registerHandBonus(hooks = globalThis.Hooks, badges = handBonus()) {
  const guard = (fn) => (id) => {
    try {
      fn(id);
    } catch (err) {
      console.warn('dicer: cannot show the roll bonus beside the dice', err);
    }
  };
  hooks.on('diceSoNicePendingThrowOpened', guard(badges.open));
  hooks.on('diceSoNicePendingThrowClosed', guard(badges.close));
  return badges;
}
