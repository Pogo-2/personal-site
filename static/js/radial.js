// Game-style radial menu.
//
// Press and hold anywhere on the landscape: a ring of options appears around
// the cursor. Drag toward an option and release to choose it. Releasing in
// the middle (or pressing Escape) closes the menu without choosing.

const RADIUS_OUTER = 132; // px
const RADIUS_INNER = 54;
const DEAD_ZONE = 30; // px from the centre before anything is selected
const SIZE = 300;
const C = SIZE / 2;

let state = null; // { cx, cy, pointerId, selected }

/**
 * @param {HTMLElement} surface  element whose presses open the menu
 * @param {{id: string, label: string}[]} items  clockwise from the top
 * @param {(id: string) => void} onSelect
 * @param {() => string | null} getCurrent  id of the page currently open
 */
export function initRadialMenu(surface, items, onSelect, getCurrent) {
  const root = buildDom(items);
  document.body.append(root);
  const sectors = [...root.querySelectorAll('.sector')];
  const hubLabel = root.querySelector('.hub-label');
  const stick = root.querySelector('.stick');
  const step = 360 / items.length;

  function open(x, y, pointerId) {
    // Keep the whole ring on screen; selection is measured from its centre.
    const m = RADIUS_OUTER + 10;
    const cx = Math.min(Math.max(x, m), window.innerWidth - m);
    const cy = Math.min(Math.max(y, m), window.innerHeight - m);
    state = { cx, cy, pointerId, selected: null };
    root.style.left = `${cx - C}px`;
    root.style.top = `${cy - C}px`;
    const current = getCurrent();
    sectors.forEach((s) => s.classList.toggle('current', s.dataset.id === (current ?? '')));
    select(null);
    track(x, y);
    root.classList.add('open');
    document.body.classList.add('menu-open', 'menu-used'); // menu-used hides the hint
  }

  function close() {
    state = null;
    root.classList.remove('open');
    document.body.classList.remove('menu-open');
  }

  function select(index) {
    if (!state) return;
    state.selected = index;
    sectors.forEach((s, i) => s.classList.toggle('selected', i === index));
    hubLabel.textContent = index === null ? '' : items[index].label;
  }

  // Work out which option the pointer is aiming at.
  function track(x, y) {
    if (!state) return;
    const dx = x - state.cx;
    const dy = y - state.cy;
    const dist = Math.hypot(dx, dy);
    // The "thumbstick" dot follows the pointer inside the hub.
    const k = dist > 0 ? Math.min(dist, RADIUS_INNER - 14) / dist : 0;
    stick.setAttribute('cx', C + dx * k);
    stick.setAttribute('cy', C + dy * k);
    if (dist < DEAD_ZONE) return select(null);
    // Angle clockwise from straight up, 0..360.
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
    const index = Math.round((((angle % 360) + 360) % 360) / step) % items.length;
    select(index);
  }

  function choose() {
    const index = state?.selected;
    close();
    if (index !== null && index !== undefined) onSelect(items[index].id);
  }

  surface.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    open(e.clientX, e.clientY, e.pointerId);
    try {
      // Keep receiving moves even if the pointer leaves the canvas.
      surface.setPointerCapture(e.pointerId);
    } catch {
      // Not fatal: the menu still works while the pointer is over the canvas.
    }
  });

  surface.addEventListener('pointermove', (e) => {
    if (state && e.pointerId === state.pointerId) track(e.clientX, e.clientY);
  });

  surface.addEventListener('pointerup', (e) => {
    if (!state || e.pointerId !== state.pointerId) return;
    choose(); // released in the middle: nothing selected, so this just closes
  });

  surface.addEventListener('pointercancel', close);
  surface.addEventListener('contextmenu', (e) => e.preventDefault());
  window.addEventListener('blur', close);
  window.addEventListener('resize', close);
  // Capture phase on window, so Escape closes the menu before it reaches the
  // page panel's own Escape handler.
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state) {
      e.stopPropagation();
      close();
    }
  }, true);
}

function buildDom(items) {
  const ns = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs = {}, parent) => {
    const node = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    parent?.append(node);
    return node;
  };
  const polar = (r, deg) => {
    const a = ((deg - 90) * Math.PI) / 180;
    return [C + r * Math.cos(a), C + r * Math.sin(a)];
  };

  const root = document.createElement('div');
  root.className = 'radial';
  root.setAttribute('aria-hidden', 'true');
  const glass = document.createElement('div');
  glass.className = 'radial-glass';
  root.append(glass);

  const svg = el('svg', { viewBox: `0 0 ${SIZE} ${SIZE}`, width: SIZE, height: SIZE });
  root.append(svg);

  const step = 360 / items.length;
  const gap = 1.6; // degrees between sectors
  items.forEach((item, i) => {
    const mid = i * step;
    const a0 = mid - step / 2 + gap;
    const a1 = mid + step / 2 - gap;
    const large = a1 - a0 > 180 ? 1 : 0;
    const [ox0, oy0] = polar(RADIUS_OUTER, a0);
    const [ox1, oy1] = polar(RADIUS_OUTER, a1);
    const [ix1, iy1] = polar(RADIUS_INNER, a1);
    const [ix0, iy0] = polar(RADIUS_INNER, a0);
    const g = el('g', { class: 'sector', 'data-id': item.id }, svg);
    el('path', {
      d: `M${ox0},${oy0} A${RADIUS_OUTER},${RADIUS_OUTER} 0 ${large} 1 ${ox1},${oy1} ` +
        `L${ix1},${iy1} A${RADIUS_INNER},${RADIUS_INNER} 0 ${large} 0 ${ix0},${iy0} Z`,
    }, g);
    const [tx, ty] = polar((RADIUS_OUTER + RADIUS_INNER) / 2, mid);
    const text = el('text', { x: tx, y: ty, 'text-anchor': 'middle', 'dominant-baseline': 'central' }, g);
    text.textContent = item.label;
  });

  el('circle', { class: 'hub', cx: C, cy: C, r: RADIUS_INNER - 8 }, svg);
  const hubLabel = el('text', { class: 'hub-label', x: C, y: C - 14, 'text-anchor': 'middle', 'dominant-baseline': 'central' }, svg);
  hubLabel.textContent = '';
  el('circle', { class: 'stick', cx: C, cy: C, r: 5 }, svg);
  return root;
}
