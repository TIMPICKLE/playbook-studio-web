import { burstAt } from './effects.js';
import { project } from './field.js';
import { pairFormationPlayers } from './history-transition.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

// Motion describes a change of context. Direct manipulation never waits for it.
// Rendering and decoration are device preferences. Functional transitions only
// follow the user's motion preference, so flat editing keeps clear feedback.
export const reducedMotion = (view = globalThis.window) => !!view?.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
export function animate(node, frames, options = {}) {
  if (!node?.animate || reducedMotion(node.ownerDocument?.defaultView)) return null;
  return node.animate(frames, { duration: 180, easing: 'cubic-bezier(.22,1,.36,1)', ...options });
}
export function enterContext(node) {
  animate(node, [{ opacity: .35, translate: '0 7px' }, { opacity: 1, translate: '0 0' }]);
}
export function enterPlayers(field, ids) {
  let index = 0;
  for (const node of field?.querySelectorAll('[data-player]') || []) {
    if (!ids.has(node.dataset.player)) continue;
    if (!reducedMotion(node.ownerDocument?.defaultView)) burstAt(node, 5);
    // Animate the symbol inside the positioned group; leave its SVG transform intact.
    animate(node.querySelector('.player-symbol'), [
      { opacity: 0, transform: 'translateY(-18px) scale(.5)' },
      { opacity: 1, transform: 'translateY(0) scale(1)' }
    ], { duration: 220, delay: index++ * 12, fill: 'backwards' });
  }
}
export function revealPlay(field) {
  enterContext(field);
  for (const path of field?.querySelectorAll('.route-stroke') || []) {
    if (path.hasAttribute('stroke-dasharray')) continue;
    animate(path, [{ strokeDasharray: '1 1', strokeDashoffset: 1 }, { strokeDasharray: '1 1', strokeDashoffset: 0 }], { duration: 420 });
  }
}

export function enterWorkbench(root) {
  for (const [index, selector] of ['.sidebar','.play-header','.canvas-section','.inspector'].entries()) {
    animate(root?.querySelector(selector), [{opacity:.65,translate:'0 4px'},{opacity:1,translate:'0 0'}], {duration:180,delay:index*20,fill:'backwards'});
  }
}

/**
 * M1 · Update New Play Modal SVG preview in place while preserving the root
 * .pitch-svg node and gliding matched formation players to their new alignment.
 */
export function morphPreviewField(mount, nextPlay, nextMarkup) {
  if (!mount || !nextPlay) return;
  const doc = mount.ownerDocument;
  const win = doc?.defaultView;
  const prevPlay = mount._previewPlay || null;
  mount._previewPlay = nextPlay;

  const template = doc.createElement('template');
  template.innerHTML = nextMarkup;
  const nextSvg = template.content.firstElementChild;
  if (!nextSvg) return;

  const svg = mount.querySelector('.pitch-svg');
  if (!svg || svg.classList.contains('reference-svg') || nextSvg.classList.contains('reference-svg')) {
    mount.replaceChildren(nextSvg);
    return;
  }

  for (const name of svg.getAttributeNames()) {
    if (!nextSvg.hasAttribute(name)) svg.removeAttribute(name);
  }
  for (const attr of nextSvg.attributes) {
    svg.setAttribute(attr.name, attr.value);
  }
  svg.replaceChildren(...nextSvg.childNodes);

  if (!prevPlay || reducedMotion(win)) return;

  const paired = pairFormationPlayers(prevPlay.players || [], nextPlay.players || []);
  const nodesById = new Map(
    [...svg.querySelectorAll('[data-player]')].map(node => [node.dataset.player, node])
  );

  for (const player of nextPlay.players || []) {
    const node = nodesById.get(player.id);
    const symbol = node?.querySelector('.player-symbol');
    if (!symbol) continue;
    const prior = paired.get(player.id);
    if (prior) {
      const from = project(prior), to = project(player);
      const dx = from.x - to.x, dy = from.y - to.y;
      if (Math.hypot(dx, dy) > 0.5) {
        animate(symbol, [
          { transform: `translate(${dx.toFixed(2)}px, ${dy.toFixed(2)}px)` },
          { transform: 'translate(0px, 0px)' }
        ], { duration: 260, easing: 'cubic-bezier(.22,1,.36,1)' });
      }
    } else {
      animate(symbol, [
        { opacity: 0, transform: 'scale(0.72)' },
        { opacity: 1, transform: 'scale(1)' }
      ], { duration: 220, easing: 'cubic-bezier(.22,1,.36,1)' });
    }
  }

  const prevHolder = prevPlay.players?.find(p => p.id === prevPlay.ball?.holderId);
  const nextHolder = nextPlay.players?.find(p => p.id === nextPlay.ball?.holderId);
  const ballNode = svg.querySelector('g[id$="-ball"]');
  if (prevHolder && nextHolder && ballNode) {
    const from = project(prevHolder), to = project(nextHolder);
    const dx = from.x - to.x, dy = from.y - to.y;
    if (Math.hypot(dx, dy) > 0.5) {
      for (const child of ballNode.children) {
        animate(child, [
          { transform: `translate(${dx.toFixed(2)}px, ${dy.toFixed(2)}px) rotate(-35deg)` },
          { transform: 'translate(0px, 0px) rotate(-35deg)' }
        ], { duration: 260, easing: 'cubic-bezier(.22,1,.36,1)' });
      }
    }
  }
}

function estimateBadgeWidth(text) {
  let units = 0;
  for (const ch of text) units += ch.charCodeAt(0) > 255 ? 1.75 : 1;
  return Math.max(52, Math.min(188, Math.round(units * 7.2 + 20)));
}

/**
 * M6 · Sweep a left-to-right staggered gold halo + starter nameplate callout
 * across matched on-field markers when starters are applied from Depth Chart.
 */
export function pulseStarterLineup(field, assignments = [], { showNames = false, light = false } = {}) {
  const doc = field?.ownerDocument;
  const win = doc?.defaultView;
  if (!field || !assignments.length || reducedMotion(win) || doc?.hidden) return null;
  const stage = field.querySelector('.pitch-stage');
  const svg = field.querySelector('.pitch-svg');
  if (!stage || !svg || svg.classList.contains('reference-svg')) return null;

  stage.querySelectorAll('.starter-pulse-layer').forEach(node => node.remove());

  const sorted = [...assignments].sort((a, b) => (a.x - b.x) || (a.y - b.y));
  const layer = doc.createElementNS(SVG_NS, 'svg');
  layer.setAttribute('class', 'starter-pulse-layer');
  layer.setAttribute('viewBox', svg.getAttribute('viewBox') || '0 0 1000 800');
  layer.setAttribute('aria-hidden', 'true');
  layer.setAttribute('focusable', 'false');
  layer.setAttribute('pointer-events', 'none');

  const gold = light ? '#b8740f' : '#ffdc42';
  const pillFill = light ? '#181b20eb' : '#101319f0';
  const pillText = light ? '#fff6cf' : '#ffea85';
  const nodesById = new Map(
    [...svg.querySelectorAll('[data-player]')].map(node => [node.dataset.player, node])
  );

  sorted.forEach((item, index) => {
    const delay = index * 25;
    const token = nodesById.get(item.id);
    const symbol = token?.querySelector('.player-symbol');
    if (symbol) {
      animate(symbol, [
        { transform: 'scale(1)' },
        { transform: 'scale(1.18)', offset: 0.42 },
        { transform: 'scale(1)' }
      ], { duration: 320, delay, easing: 'cubic-bezier(.22,1,.36,1)' });
    }

    const pos = project({ x: item.x, y: item.y });
    const anchor = doc.createElementNS(SVG_NS, 'g');
    anchor.setAttribute('class', 'starter-pulse-item');
    anchor.setAttribute('data-starter-player', String(item.id));
    anchor.setAttribute('transform', `translate(${pos.x.toFixed(2)} ${pos.y.toFixed(2)})`);

    const ringWrap = doc.createElementNS(SVG_NS, 'g');
    ringWrap.setAttribute('class', 'starter-pulse-ring-wrap');
    const ring = doc.createElementNS(SVG_NS, 'circle');
    ring.setAttribute('class', 'starter-pulse-ring');
    ring.setAttribute('r', '20');
    ring.setAttribute('fill', gold);
    ring.setAttribute('fill-opacity', '0.22');
    ring.setAttribute('stroke', gold);
    ring.setAttribute('stroke-width', '2.8');
    ringWrap.append(ring);
    anchor.append(ringWrap);

    animate(ringWrap, [
      { transform: 'scale(0.82)', opacity: 0 },
      { transform: 'scale(1.06)', opacity: 0.98, offset: 0.24 },
      { transform: 'scale(1.74)', opacity: 0 }
    ], { duration: 420, delay, fill: 'both', easing: 'cubic-bezier(.22,1,.36,1)' });

    const badgeLabel = [
      item.number != null && item.number !== '' ? `#${item.number}` : '',
      item.name || ''
    ].filter(Boolean).join(' ').trim();

    if (badgeLabel) {
      if (!showNames) {
        const pill = doc.createElementNS(SVG_NS, 'g');
        pill.setAttribute('class', 'starter-name-pill');
        pill.setAttribute('transform', 'translate(0 34)');
        const width = estimateBadgeWidth(badgeLabel);
        const bg = doc.createElementNS(SVG_NS, 'rect');
        bg.setAttribute('x', String(-width / 2));
        bg.setAttribute('y', '-10');
        bg.setAttribute('width', String(width));
        bg.setAttribute('height', '20');
        bg.setAttribute('rx', '10');
        bg.setAttribute('fill', pillFill);
        bg.setAttribute('stroke', gold);
        bg.setAttribute('stroke-opacity', '0.72');
        bg.setAttribute('stroke-width', '1.2');
        const label = doc.createElementNS(SVG_NS, 'text');
        label.setAttribute('y', '4');
        label.setAttribute('text-anchor', 'middle');
        label.setAttribute('font-size', '11.5');
        label.setAttribute('font-weight', '700');
        label.setAttribute('fill', pillText);
        label.textContent = badgeLabel;
        pill.append(bg, label);
        anchor.append(pill);

        animate(pill, [
          { opacity: 0, transform: 'translate(0px, 40px) scale(0.88)' },
          { opacity: 1, transform: 'translate(0px, 34px) scale(1)', offset: 0.2 },
          { opacity: 1, transform: 'translate(0px, 34px) scale(1)', offset: 0.78 },
          { opacity: 0, transform: 'translate(0px, 29px) scale(0.95)' }
        ], { duration: 1200, delay, fill: 'both', easing: 'cubic-bezier(.22,1,.36,1)' });
      } else {
        const bar = doc.createElementNS(SVG_NS, 'rect');
        bar.setAttribute('x', '-22');
        bar.setAttribute('y', '39');
        bar.setAttribute('width', '44');
        bar.setAttribute('height', '2.4');
        bar.setAttribute('rx', '1.2');
        bar.setAttribute('fill', gold);
        anchor.append(bar);
        animate(bar, [
          { opacity: 0, transform: 'scaleX(0.3)' },
          { opacity: 0.95, transform: 'scaleX(1)', offset: 0.3 },
          { opacity: 0, transform: 'scaleX(1.15)' }
        ], { duration: 540, delay, fill: 'both', easing: 'cubic-bezier(.22,1,.36,1)' });
      }
    }

    layer.append(anchor);
  });

  svg.after(layer);
  const cleanupDelay = Math.max(0, sorted.length - 1) * 25 + (!showNames ? 1260 : 580);
  const timer = win?.setTimeout?.(() => {
    if (layer.isConnected) layer.remove();
  }, cleanupDelay);

  return {
    layer,
    cancel() {
      if (timer != null) win?.clearTimeout?.(timer);
      layer.remove();
    }
  };
}

/**
 * M5 · Magnetic snap pulse when a Madden play card is dropped onto a target.
 */
export function snapMaddenDropTarget(target) {
  const doc = target?.ownerDocument;
  const win = doc?.defaultView;
  if (!target || reducedMotion(win) || doc?.hidden) return null;
  if (target._dropSnapTimer != null) win?.clearTimeout?.(target._dropSnapTimer);
  target.classList.add('is-drop-snap');
  animate(target, [
    { transform: 'scale(1.032)' },
    { transform: 'scale(0.985)', offset: 0.44 },
    { transform: 'scale(1)' }
  ], { duration: 280, easing: 'cubic-bezier(.22,1,.36,1)' });
  target._dropSnapTimer = win?.setTimeout?.(() => {
    target.classList.remove('is-drop-snap');
    target._dropSnapTimer = null;
  }, 440);
  return target;
}

/**
 * M5 · Scroll a newly imported play card into view in .play-list and sweep a
 * golden landing highlight across it.
 */
export function landImportedPlayCard(playList, playId) {
  if (!playList || !playId) return null;
  const actionKey = `choose:${playId}`;
  const card = [...playList.querySelectorAll('.play-card')].find(node => node.dataset.action === actionKey);
  if (!card) return null;
  const doc = card.ownerDocument;
  const win = doc?.defaultView;
  const reduced = reducedMotion(win);
  card.scrollIntoView?.({ block: 'nearest', behavior: reduced ? 'instant' : 'smooth' });
  if (reduced || doc?.hidden) return { card, animated: false };

  for (const sibling of playList.querySelectorAll('.play-card-landed')) {
    if (sibling._landTimer != null) win?.clearTimeout?.(sibling._landTimer);
    sibling._landTimer = null;
    sibling.classList.remove('play-card-landed');
  }
  card.classList.add('play-card-landed');
  animate(card, [
    { opacity: 0.38, transform: 'translateY(-8px) scale(0.968)' },
    { opacity: 1, transform: 'translateY(0px) scale(1.014)', offset: 0.62 },
    { opacity: 1, transform: 'translateY(0px) scale(1)' }
  ], { duration: 320, easing: 'cubic-bezier(.22,1,.36,1)' });
  card._landTimer = win?.setTimeout?.(() => {
    card.classList.remove('play-card-landed');
    card._landTimer = null;
  }, 720);
  return { card, animated: true };
}

/**
 * M8 · Snapshot visible play card/row bounding boxes in #print-preview prior
 * to a layout or scope switch so shared plays can FLIP-morph smoothly.
 */
export function capturePrintPreviewState(previewEl) {
  const doc = previewEl?.ownerDocument;
  const win = doc?.defaultView;
  if (!previewEl || reducedMotion(win) || doc?.hidden) return null;
  const firstPage = previewEl.querySelector('.print-page');
  if (!firstPage) return null;
  const prevLayout = previewEl.dataset.layout || firstPage.dataset.printLayout || '';
  const items = new Map();
  for (const el of firstPage.querySelectorAll('[data-print-play]')) {
    const id = el.dataset.printPlay;
    if (!id || items.has(id)) continue;
    const rect = el.getBoundingClientRect?.() || { left: 0, top: 0, width: 0, height: 0 };
    items.set(id, {
      rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      isRow: el.tagName === 'TR',
    });
  }
  return { prevLayout, items, hadPages: true };
}

/**
 * M8 · Morph #print-preview paper and FLIP/cascade its playbook cards,
 * wristband 3x3 cells, or call-sheet table rows (~280ms).
 */
export function morphPrintPreview(previewEl, beforeSnap, { layout = '' } = {}) {
  const doc = previewEl?.ownerDocument;
  const win = doc?.defaultView;
  if (!previewEl || !beforeSnap?.hadPages || reducedMotion(win) || doc?.hidden) return null;
  const pages = [...previewEl.querySelectorAll('.print-page')];
  if (!pages.length) return null;

  if (beforeSnap.prevLayout && beforeSnap.prevLayout !== layout) previewEl.scrollTop = 0;

  const firstPage = pages[0];
  animate(firstPage, [
    { transform: 'scale(0.968)', opacity: 0.78 },
    { transform: 'scale(1)', opacity: 1 }
  ], { duration: 240, easing: 'cubic-bezier(.22,1,.36,1)' });

  const stamp = firstPage.querySelector('.print-heading span');
  if (stamp && beforeSnap.prevLayout && beforeSnap.prevLayout !== layout) {
    animate(stamp, [
      { opacity: 0, transform: 'translateY(-5px)' },
      { opacity: 1, transform: 'translateY(0px)' }
    ], { duration: 220, easing: 'cubic-bezier(.22,1,.36,1)' });
  }

  let morphedCount = 0;
  let enteredCount = 0;
  const targets = [...firstPage.querySelectorAll('[data-print-play]')].slice(0, 18);

  targets.forEach((el, idx) => {
    const id = el.dataset.printPlay;
    const prior = id ? beforeSnap.items.get(id) : null;
    const nextRect = el.getBoundingClientRect?.() || { left: 0, top: 0, width: 0, height: 0 };
    const hasGeometry = Boolean(prior && prior.rect.width > 0 && nextRect.width > 0);
    const isRow = el.tagName === 'TR';

    if (hasGeometry && !isRow && !prior.isRow) {
      const dx = prior.rect.left - nextRect.left;
      const dy = prior.rect.top - nextRect.top;
      const sx = Math.max(0.28, Math.min(2.8, prior.rect.width / nextRect.width));
      const sy = Math.max(0.24, Math.min(2.8, prior.rect.height / nextRect.height));
      if (Math.hypot(dx, dy) > 1 || Math.abs(sx - 1) > 0.03 || Math.abs(sy - 1) > 0.03) {
        el.style.transformOrigin = '0 0';
        const anim = animate(el, [
          { transform: `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`, opacity: 0.86 },
          { transform: 'translate(0px, 0px) scale(1, 1)', opacity: 1 }
        ], { duration: 280, easing: 'cubic-bezier(.22,1,.36,1)' });
        anim?.finished?.then?.(() => { el.style.transformOrigin = ''; }, () => { el.style.transformOrigin = ''; });
        morphedCount++;
        return;
      }
    }

    if (hasGeometry && isRow !== prior.isRow) {
      const dy = Math.max(-72, Math.min(72, prior.rect.top - nextRect.top));
      animate(el, [
        { opacity: 0.35, transform: isRow ? `translateY(${dy.toFixed(1)}px)` : `translateY(${dy.toFixed(1)}px) scale(0.92)` },
        { opacity: 1, transform: isRow ? 'translateY(0px)' : 'translateY(0px) scale(1)' }
      ], { duration: 250, delay: Math.min(idx, 10) * 14, fill: 'backwards', easing: 'cubic-bezier(.22,1,.36,1)' });
      morphedCount++;
      return;
    }

    const delay = Math.min(idx, 12) * 18;
    animate(el, [
      { opacity: 0, transform: isRow ? 'translateX(-8px)' : 'translateY(8px) scale(0.92)' },
      { opacity: 1, transform: isRow ? 'translateX(0px)' : 'translateY(0px) scale(1)' }
    ], { duration: 220, delay, fill: 'backwards', easing: 'cubic-bezier(.22,1,.36,1)' });
    enteredCount++;
  });

  return { pages: pages.length, morphedCount, enteredCount, layout };
}


