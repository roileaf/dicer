const DSN = 'dice-so-nice';
export const TRAY_ID = 'dice-so-nice-tray';
export const AWAY = 'dsn-tray-away';
export const TUCKED = 'rolling';
export const SHOWN = 'always';
export const PLACE_SETTING = 'pullTabPlace';
const MODULE = 'dicer';
const DRAG_PX = 4;
const EDGE_X = 30;
const EDGE_Y = 40;

const env = () => ({ game: globalThis.game, doc: globalThis.document });

const read = (game, key, fallback) => {
  try {
    return game.settings.get(DSN, key) ?? fallback;
  } catch {
    return fallback;
  }
};

export function trayShow({ game } = env()) {
  const table = { enabled: false, show: SHOWN, ...read(game, 'tableTray', {}) };
  const state = read(game, 'trayWindow', {})?.state ?? 'follow';
  const own = game?.user?.getFlag?.(DSN, 'settings')?.trayShow ?? SHOWN;
  if (state === 'follow') return table.enabled ? table.show : 'off';
  return state === 'closed' ? 'off' : own;
}

const keepsLayer = (box) =>
  !!box.rolling || box.persistentDiceList?.length > 0 || !!box.tabletopObjects?.hasPersistent?.();

export function hideIdleLayer({ game } = env()) {
  const dice3d = game?.dice3d;
  const box = dice3d?.box;
  if (!box || keepsLayer(box) || dice3d.pendingThrows?.pending?.size) return false;
  if (typeof dice3d._hideCanvas !== 'function') return false;
  dice3d._hideCanvas();
  return true;
}

export async function setTrayShow(show, { game } = env()) {
  const table = { enabled: false, show: SHOWN, ...read(game, 'tableTray', {}) };
  const win = read(game, 'trayWindow', {}) ?? {};
  if (table.enabled && table.show === show) {
    await game.settings.set(DSN, 'trayWindow', { ...win, state: 'follow' });
  } else {
    await game.user.setFlag(DSN, 'settings', { trayShow: show });
    if (win.state === 'open') game.dice3d?._applyRollArea?.();
    else await game.settings.set(DSN, 'trayWindow', { ...win, state: 'open' });
  }
  if (show === TUCKED) hideIdleLayer({ game });
}

const label = (game, key) => game?.i18n?.localize(`DICER.DiceTray.${key}`) ?? key;

export const EDGES = Object.freeze(['bottom', 'top', 'left', 'right']);
const TURN = Object.freeze({ bottom: 0, top: 180, left: 90, right: -90 });
const ARROW = Object.freeze({ bottom: 'up', top: 'down', left: 'right', right: 'left' });
export const arrowOf = (edge) => ARROW[edge] ?? ARROW.bottom;
export const turnOf = (edge) => TURN[edge] ?? 0;

const unit = (v) => Math.min(Math.max(v, 0), 1);

export function nearestEdge(px, py, width, height) {
  const x = Math.min(Math.max(px, 0), width);
  const y = Math.min(Math.max(py, 0), height);
  const gaps = { bottom: height - y, top: y, left: x, right: width - x };
  const edge = EDGES.reduce((best, e) => (gaps[e] < gaps[best] ? e : best), 'bottom');
  const along = edge === 'left' || edge === 'right' ? y / (height || 1) : x / (width || 1);
  return { edge, at: unit(along) };
}

export function placeOf(game) {
  let p;
  try {
    p = game.settings.get(MODULE, PLACE_SETTING);
  } catch {
    return null;
  }
  if (EDGES.includes(p?.edge) && Number.isFinite(p.at)) return { edge: p.edge, at: unit(p.at) };
  if (Number.isFinite(p?.x) && Number.isFinite(p?.y)) return nearestEdge(p.x, p.y, 1, 1);
  return null;
}

export function edgePoint({ edge, at }, width, height) {
  const side = edge === 'left' || edge === 'right';
  const span = side ? height : width;
  const margin = side ? EDGE_Y : EDGE_X;
  const along = Math.min(Math.max(at * span, margin), Math.max(margin, span - margin));
  if (edge === 'top') return { left: along, top: 0 };
  if (edge === 'left') return { left: 0, top: along };
  if (edge === 'right') return { left: width, top: along };
  return { left: along, top: height };
}

async function savePlace(game, place) {
  try {
    await game.settings.set(MODULE, PLACE_SETTING, place);
  } catch (err) {
    console.warn('dicer: cannot keep where the tray tab is', err);
  }
}

export function tuckButton(element, { game } = env()) {
  const header = element?.querySelector?.('.window-header');
  if (!header) return null;
  let button = header.querySelector('.dicer-tray-tuck');
  if (!button) {
    button = element.ownerDocument.createElement('button');
    button.type = 'button';
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const back = trayShow({ game }) === TUCKED;
      setTrayShow(back ? SHOWN : TUCKED, { game }).catch((err) =>
        console.warn('dicer: cannot tuck the dice tray away', err),
      );
    });
    const spot = header.querySelector('.dsn-tray-controls') ?? header;
    spot.prepend(button);
  }
  const show = trayShow({ game });
  const back = show === TUCKED;
  button.className = `header-control icon fa-solid ${back ? 'fa-angles-up' : 'fa-angles-down'} dicer-tray-tuck`;
  button.dataset.tooltip = label(game, back ? 'Untuck' : 'Tuck');
  button.setAttribute('aria-label', button.dataset.tooltip);
  button.hidden = show !== SHOWN && !back;
  return button;
}

export function createPullTab(given = null) {
  const now = () => given ?? env();
  let tab = null;
  let watched = null;
  let observer = null;

  function put(place, width, height) {
    const at = edgePoint(place, width, height);
    tab.style.left = `${at.left}px`;
    tab.style.top = `${at.top}px`;
    tab.dataset.edge = place.edge;
    tab.style.transform = `translate(-50%, -100%) rotate(${turnOf(place.edge)}deg)`;
  }

  function build() {
    const { game, doc } = now();
    tab = doc.createElement('button');
    tab.type = 'button';
    tab.className = 'dicer-tt-tab dicer-tray-pull';
    tab.hidden = true;
    tab.dataset.tooltip = game?.i18n?.localize('DICER.V2.Tray.PullHint') ?? label(game, 'Untuck');
    tab.setAttribute('aria-label', label(game, 'Untuck'));
    tab.innerHTML = '<i class="fa-solid fa-angles-up" inert></i>';
    let press = null;
    let dragged = false;
    tab.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      press = { x: event.clientX, y: event.clientY, id: event.pointerId };
      dragged = false;
      tab.setPointerCapture?.(event.pointerId);
    });
    tab.addEventListener('pointermove', (event) => {
      if (!press || event.pointerId !== press.id) return;
      if (!dragged && Math.hypot(event.clientX - press.x, event.clientY - press.y) < DRAG_PX)
        return;
      dragged = true;
      tab.classList.add('dicer-dragging');
      const view = now().doc.defaultView;
      const place = nearestEdge(event.clientX, event.clientY, view.innerWidth, view.innerHeight);
      tab.dicerPlace = place;
      put(place, view.innerWidth, view.innerHeight);
    });
    const release = (event) => {
      if (!press || event.pointerId !== press.id) return;
      press = null;
      tab.classList.remove('dicer-dragging');
      if (!dragged || !tab.dicerPlace) return;
      savePlace(now().game, tab.dicerPlace);
    };
    tab.addEventListener('pointerup', release);
    tab.addEventListener('pointercancel', release);
    tab.addEventListener('click', (event) => {
      if (dragged) {
        dragged = false;
        event.preventDefault();
        return;
      }
      setTrayShow(SHOWN, { game: now().game }).catch((err) =>
        console.warn('dicer: cannot bring the dice tray back', err),
      );
    });
    tab.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      savePlace(now().game, null).then(paint);
    });
    doc.body.append(tab);
  }

  function paint() {
    const { game, doc } = now();
    const tray = doc.getElementById(TRAY_ID);
    if (tray !== watched) {
      observer?.disconnect();
      watched = tray;
      if (tray && typeof MutationObserver === 'function') {
        observer = new MutationObserver(paint);
        observer.observe(tray, { attributes: true, attributeFilter: ['class', 'style'] });
      }
    }
    const away = trayShow({ game }) === TUCKED && (!tray || tray.classList.contains(AWAY));
    if (!away) {
      if (tab) tab.hidden = true;
      return false;
    }
    if (!tab) build();
    if (tab.classList.contains('dicer-dragging')) return true;
    const view = doc.defaultView;
    const width = view?.innerWidth ?? 0;
    const height = view?.innerHeight ?? 0;
    const r = tray?.getBoundingClientRect?.();
    const place = placeOf(game) ?? {
      edge: 'bottom',
      at: r && r.width && width ? (r.left + r.width / 2) / width : 0.5,
    };
    put(place, width, height);
    tab.hidden = false;
    return true;
  }

  return {
    paint,
    get element() {
      return tab;
    },
  };
}

export function registerTrayTuckSettings(settings = globalThis.game.settings) {
  settings.register(MODULE, PLACE_SETTING, {
    scope: 'client',
    config: false,
    type: Object,
    default: null,
  });
}

export function registerTrayTuck(hooks = globalThis.Hooks) {
  const pull = createPullTab();
  const repaint = () => {
    pull.paint();
    const tray = globalThis.document?.getElementById(TRAY_ID);
    if (tray) tuckButton(tray);
  };
  hooks.on('renderTrayFrame', (_app, element) => {
    tuckButton(element);
    pull.paint();
  });
  hooks.on('closeTrayFrame', () => pull.paint());
  hooks.on('ready', repaint);
  hooks.on('updateSetting', (doc) => {
    if (String(doc?.key ?? '').startsWith(`${DSN}.`)) repaint();
  });
  hooks.on('clientSettingChanged', (key) => {
    if (String(key).startsWith(`${DSN}.`) || key === `${MODULE}.${PLACE_SETTING}`) repaint();
  });
  globalThis.window?.addEventListener?.('resize', () => pull.paint());
  hooks.on('updateUser', (user, changed) => {
    if (user?.isSelf && changed?.flags?.[DSN]) repaint();
  });
  return pull;
}
