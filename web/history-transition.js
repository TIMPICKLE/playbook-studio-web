import { animateFieldObjects } from './assistant-transition.js';

const namespace = 'http://www.w3.org/2000/svg';
const collections = {zone:'zones', route:'routes', player:'players', annotation:'annotations'};
const selector = Object.keys(collections).map(type => '[data-' + type + ']').concat('#pitch-ball').join(',');

// Keep references to the outgoing geometry before the canonical SVG is updated.
// A rapid reversal can start at the currently displayed path or player position.
export function captureHistoryFrame(svg, play, displayed) {
  if (!svg || !play || play.reference) return null;
  const values = new Map();
  for (const [type, collection] of Object.entries(collections))
    for (const item of play[collection]) values.set(type + '/' + item.id, item);
  const objects = new Map();
  for (const node of svg.querySelectorAll(selector)) {
    const type = Object.keys(collections).find(type => node.hasAttribute('data-' + type)) || 'ball';
    const id = type === 'ball' ? 'ball' : node.getAttribute('data-' + type);
    const key = type + '/' + id;
    objects.set(key, {node, type, id, value:values.get(key)});
  }
  return {playId:play.id, objects, displayed, markers:new Map([...svg.querySelectorAll('marker'), ...(displayed?.layer.querySelectorAll('marker') || [])].map(marker => [marker.id, marker]))};
}

function stripPlayerId(value) {
  if (!value) return value;
  const { id: _id, ...rest } = value;
  return rest;
}

function changed(before, after, ignorePlayerId = false) {
  if (!before || !after) return true;
  if (before.type === 'ball') return before.node.getAttribute('transform') !== after.node.getAttribute('transform');
  // A linked block or throw can move even when the stored route stays identical.
  if (before.type === 'route' && before.node.querySelector('.route-stroke')?.getAttribute('d') !== after.node.querySelector('.route-stroke')?.getAttribute('d')) return true;
  if (ignorePlayerId && before.type === 'player') {
    return JSON.stringify(stripPlayerId(before.value)) !== JSON.stringify(stripPlayerId(after.value));
  }
  return JSON.stringify(before.value) !== JSON.stringify(after.value);
}

/**
 * Pair outgoing and incoming formation markers so players glide to their new
 * alignment instead of cross-fading when formation replacement mints new IDs.
 * Priority: (1) identical ID, (2) same side + normalized label sorted left-to-right,
 * (3) remaining same-side markers paired greedily by shortest field distance.
 */
export function pairFormationPlayers(beforePlayers = [], afterPlayers = []) {
  const paired = new Map();
  const usedBefore = new Set();
  const usedAfter = new Set();
  const beforeById = new Map(beforePlayers.map(p => [p.id, p]));

  for (const next of afterPlayers) {
    const exact = beforeById.get(next.id);
    if (exact && exact.side === next.side) {
      paired.set(next.id, exact);
      usedBefore.add(exact.id);
      usedAfter.add(next.id);
    }
  }

  const normLabel = p => String(p.label || '').trim().toUpperCase();
  const byX = (a, b) => (a.x - b.x) || (a.y - b.y);
  const sides = new Set([
    ...beforePlayers.map(p => p.side),
    ...afterPlayers.map(p => p.side),
  ]);

  for (const side of sides) {
    const remBefore = beforePlayers.filter(p => p.side === side && !usedBefore.has(p.id));
    const remAfter = afterPlayers.filter(p => p.side === side && !usedAfter.has(p.id));
    if (!remBefore.length || !remAfter.length) continue;

    const labels = new Set(remAfter.map(normLabel));
    for (const label of labels) {
      if (!label) continue;
      const bGroup = remBefore.filter(p => !usedBefore.has(p.id) && normLabel(p) === label).sort(byX);
      const aGroup = remAfter.filter(p => !usedAfter.has(p.id) && normLabel(p) === label).sort(byX);
      const count = Math.min(bGroup.length, aGroup.length);
      for (let i = 0; i < count; i++) {
        paired.set(aGroup[i].id, bGroup[i]);
        usedBefore.add(bGroup[i].id);
        usedAfter.add(aGroup[i].id);
      }
    }

    const leftBefore = remBefore.filter(p => !usedBefore.has(p.id));
    const leftAfter = remAfter.filter(p => !usedAfter.has(p.id));
    const pairs = [];
    for (const a of leftAfter) {
      for (const b of leftBefore) {
        const distSq = (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
        pairs.push({ a, b, distSq });
      }
    }
    pairs.sort((u, v) => u.distSq - v.distSq);
    for (const { a, b } of pairs) {
      if (usedAfter.has(a.id) || usedBefore.has(b.id)) continue;
      paired.set(a.id, b);
      usedAfter.add(a.id);
      usedBefore.add(b.id);
    }
  }

  return paired;
}

function copyRemovedMarkers(node, markers, defs) {
  for (const path of node.querySelectorAll('path')) for (const name of ['marker-mid','marker-end']) {
    const id = path.getAttribute(name)?.match(/^url\(#(.+)\)$/)?.[1];
    const marker = markers.get(id);
    if (!marker) continue;
    const copy = marker.cloneNode(true);
    copy.id = 'history-removed-' + defs.children.length;
    defs.append(copy);
    path.setAttribute(name, 'url(#' + copy.id + ')');
  }
}

export function presentHistoryFrame(svg, play, before, {ready, pairPlayers = false, duration = 280} = {}) {
  const doc = svg?.ownerDocument, win = doc?.defaultView;
  if (!before || before.playId !== play?.id || play.reference || !svg?.isConnected || doc.hidden || svg.closest('[hidden]') ||
    win.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return null;
  const bounds = svg.getBoundingClientRect();
  if (bounds.height && (bounds.bottom <= 0 || bounds.top >= win.innerHeight || bounds.right <= 0 || bounds.left >= win.innerWidth)) return null;
  const after = captureHistoryFrame(svg, play);
  const pairedPlayers = pairPlayers
    ? pairFormationPlayers(
        [...before.objects.values()].filter(o => o.type === 'player' && o.value).map(o => o.value),
        play.players
      )
    : null;
  const consumedPriorKeys = new Set();
  if (pairedPlayers) {
    for (const [afterId, priorPlayer] of pairedPlayers) {
      if (afterId !== priorPlayer.id) consumedPriorKeys.add('player/' + priorPlayer.id);
    }
  }
  const keys = new Set([...after.objects.keys(), ...before.objects.keys()]);
  const layer = doc.createElementNS(namespace, 'svg'), defs = doc.createElementNS(namespace, 'defs');
  layer.setAttribute('class','history-transition');
  layer.setAttribute('viewBox',svg.getAttribute('viewBox'));
  layer.setAttribute('aria-hidden','true');
  layer.setAttribute('focusable','false');
  layer.setAttribute('pointer-events','none');
  layer.append(defs);
  const objects = [], shown = new Map(), hidden = new Map();
  const mask = {playerIds:[], routeIds:[], zoneIds:[], ball:false};
  for (const key of keys) {
    if (consumedPriorKeys.has(key) && !after.objects.has(key)) continue;
    const next = after.objects.get(key);
    const pairedPrior = pairedPlayers && next?.type === 'player' && !before.objects.has(key) && pairedPlayers.has(next.id)
      ? before.objects.get('player/' + pairedPlayers.get(next.id).id)
      : null;
    const prior = before.objects.get(key) || pairedPrior;
    if (!changed(prior, next, Boolean(pairedPrior))) continue;
    const {type,id} = next || prior;
    const priorKey = pairedPrior ? 'player/' + pairedPrior.id : key;
    const source = before.displayed?.shown.get(priorKey) || prior?.node;
    const node = (next?.node || source).cloneNode(true);
    node.querySelectorAll('.player-hit,.route-hit,.selection-ring').forEach(hit => hit.remove());
    for (const name of ['id','role','aria-label','aria-pressed','tabindex','data-' + type]) node.removeAttribute(name);
    node.setAttribute('data-history-' + type, id);
    if (!next) copyRemovedMarkers(node, before.markers, defs);
    if (next) {
      hidden.set(next.node, next.node.style.opacity);
      next.node.style.opacity = '0'; // opacity preserves the final pointer and keyboard targets.
    }
    if (type === 'ball') mask.ball = true;
    else mask[type + 'Ids']?.push(id);
    layer.append(node);
    shown.set(key, node);
    objects.push({node, source, type, removing:!next, fadeChange:true});
  }
  if (!objects.length) return null;
  svg.after(layer);
  const transition = animateFieldObjects({layer, objects, duration, stagger:0, ready});
  return {
    layer, shown, mask, finished:transition.finished,
    unmask() {
      for (const [node, opacity] of hidden) node.style.opacity = opacity;
      hidden.clear();
    },
    cancel() {
      transition.cancel();
      this.unmask();
      layer.remove();
    },
  };
}
