import { COLORS, BOOKS, clamp, colorOK, defaultBallHolder, uid, validatePlay } from './model.js';
import { LEAGUE_SIZES, defaultCategoryFor, defaultPersonnelFor, resolveFormation } from './game-formats.js';

export const VISION_SOURCE_TYPES = Object.freeze(['diagram_2d', 'whiteboard', 'broadcast_photo']);
export const VISION_ORIENTATIONS = Object.freeze(['up', 'down', 'left', 'right']);

const SCRIMMAGE_Y = 67;
const X_UNITS_PER_YARD = 100 / 53.333333; // 1.875
const Y_UNITS_PER_YARD = 2;
const PX_PER_X = 9.64;
const PX_PER_Y = 7.6;

const INK_MAP = Object.freeze({
  yellow: '#ffdc42',
  gold: '#ffd166',
  red: '#ff6b6b',
  crimson: '#ff6b6b',
  blue: '#88bfff',
  cyan: '#8ce9f2',
  teal: '#7ce3d0',
  white: '#f3f4f6',
  black: '#f3f4f6',
  orange: '#ffa94d',
  green: '#8fe0b2',
  purple: '#c4a5f5',
});

const OL_ORDER = ['LT', 'LG', 'C', 'RG', 'RT'];

const num = value => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const round2 = value => Math.round(value * 100) / 100;
const trimText = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

function resolveColor(value, fallback) {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (colorOK(trimmed)) return trimmed;
    const mapped = INK_MAP[trimmed.toLowerCase()];
    if (mapped) return mapped;
  }
  return fallback;
}

export function normalizeOrientationPoint(rawX, rawY, orientation = 'up', sourceLosY = null) {
  const x = clamp(num(rawX) ?? 50, 0, 100);
  const y = clamp(num(rawY) ?? SCRIMMAGE_Y, 0, 100);
  let rx = x;
  let ry = y;
  if (orientation === 'down') {
    rx = 100 - x;
    ry = 100 - y;
  } else if (orientation === 'right') {
    // Offense faces +x (right): offense left sideline is top (y=0), downfield is x=100.
    // Rotate 90deg CCW so offense attacks up (-y) with left/right handedness preserved.
    rx = y;
    ry = 100 - x;
  } else if (orientation === 'left') {
    // Offense faces -x (left): offense left sideline is bottom (y=100), downfield is x=0.
    // Rotate 90deg CW so offense attacks up (-y).
    rx = 100 - y;
    ry = x;
  }

  let mappedY = ry;
  const los = num(sourceLosY);
  if (los != null && los >= 15 && los <= 88) {
    if (ry <= los) {
      const scaleUp = Math.min(1.18, (SCRIMMAGE_Y - 6) / Math.max(12, los));
      mappedY = SCRIMMAGE_Y - (los - ry) * scaleUp;
    } else {
      const scaleDown = Math.min(1.18, (94 - SCRIMMAGE_Y) / Math.max(12, 100 - los));
      mappedY = SCRIMMAGE_Y + (ry - los) * scaleDown;
    }
  }

  return {
    x: round2(clamp(rx, 3, 97)),
    y: round2(clamp(mappedY, 4, 96)),
  };
}

export function broadcastYardsToBoard(yardsRightOfCenter, yardsDownfieldFromLos) {
  const dx = num(yardsRightOfCenter) ?? 0;
  const dy = num(yardsDownfieldFromLos) ?? 0;
  return {
    x: round2(clamp(50 + dx * X_UNITS_PER_YARD, 4, 96)),
    y: round2(clamp(SCRIMMAGE_Y - dy * Y_UNITS_PER_YARD, 5, 95)),
  };
}

function normalizeSourceLos(rawLos, orientation) {
  const value = num(rawLos);
  if (value == null) return null;
  if (orientation === 'down') return 100 - clamp(value, 0, 100);
  if (orientation === 'right') return 100 - clamp(value, 0, 100);
  if (orientation === 'left') return clamp(value, 0, 100);
  return clamp(value, 0, 100);
}

function pointFromRaw(item, { sourceType, orientation, rotatedLosY }) {
  if (sourceType === 'broadcast_photo') {
    const right = num(item?.yardsRightOfCenter ?? item?.yardsFromCenter);
    const downfield = num(item?.yardsDownfieldFromLos ?? item?.yardsFromLos);
    if (right != null && downfield != null) {
      return broadcastYardsToBoard(right, downfield);
    }
  }
  const px = Array.isArray(item) ? item[0] : item?.x;
  const py = Array.isArray(item) ? item[1] : item?.y;
  return normalizeOrientationPoint(px, py, orientation, rotatedLosY);
}

function antiOverlapPlayers(players) {
  // Align classic 5-man OL cleanly if closely bunched, then separate any overlapping same-side markers.
  const linemen = OL_ORDER.map(label => players.find(p => p.side === 'offense' && p.label.toUpperCase() === label));
  if (linemen.every(Boolean)) {
    const center = linemen[2];
    const minSpan = 4.6;
    for (let i = 1; i >= 0; i--) {
      if (linemen[i + 1].x - linemen[i].x < minSpan && Math.abs(linemen[i].y - center.y) < 4) {
        linemen[i].x = round2(clamp(linemen[i + 1].x - minSpan, 5, 95));
      }
    }
    for (let i = 3; i < linemen.length; i++) {
      if (linemen[i].x - linemen[i - 1].x < minSpan && Math.abs(linemen[i].y - center.y) < 4) {
        linemen[i].x = round2(clamp(linemen[i - 1].x + minSpan, 5, 95));
      }
    }
  }

  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < players.length; i++) {
      for (let j = i + 1; j < players.length; j++) {
        const a = players[i], b = players[j];
        const dxPx = (b.x - a.x) * PX_PER_X;
        const dyPx = (b.y - a.y) * PX_PER_Y;
        const dist = Math.hypot(dxPx, dyPx);
        if (dist >= 28) continue;
        const pushX = dist < 0.01 ? 1.8 : ((dxPx / dist) * (29 - dist) * 0.5) / PX_PER_X;
        const pushY = dist < 0.01 ? 0 : ((dyPx / dist) * (29 - dist) * 0.5) / PX_PER_Y;
        a.x = round2(clamp(a.x - pushX, 3, 97));
        b.x = round2(clamp(b.x + pushX, 3, 97));
        a.y = round2(clamp(a.y - pushY, 4, 96));
        b.y = round2(clamp(b.y + pushY, 4, 96));
      }
    }
  }
}

function dedupePoints(points) {
  const out = [];
  for (const pt of points) {
    const prev = out.at(-1);
    if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) >= 0.2) {
      out.push({ x: round2(clamp(pt.x, 0, 100)), y: round2(clamp(pt.y, 0, 100)) });
    }
  }
  return out;
}

function routeLength(points) {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  return total;
}

function inferLeague(rawLeague, offenseCount, defenseCount) {
  const explicit = num(rawLeague);
  if (explicit != null && LEAGUE_SIZES.includes(Math.round(explicit))) {
    return Math.round(explicit);
  }
  const perSide = Math.max(offenseCount, defenseCount);
  if (perSide > 0 && perSide <= 5) return 5;
  if (LEAGUE_SIZES.includes(perSide)) return perSide;
  return 11;
}

function inferBook(rawBook, fallbackBook, offenseCount, defenseCount) {
  if (rawBook && Object.hasOwn(BOOKS, rawBook)) return rawBook;
  if (defenseCount > 0 && offenseCount === 0) return 'defense';
  if (offenseCount > 0 && defenseCount === 0) return 'offense';
  return Object.hasOwn(BOOKS, fallbackBook) ? fallbackBook : 'offense';
}

function labelForSource(sourceType, locale) {
  const en = locale === 'en';
  if (sourceType === 'broadcast_photo') return en ? 'Broadcast / All-22 frame' : '电视转播 / 实拍画面';
  if (sourceType === 'whiteboard') return en ? 'Whiteboard / sketch' : '手绘白板 / 草图';
  return en ? '2D playbook diagram' : '2D 战术图';
}

export function compileVisionPlay(raw, {
  locale = 'zh-CN',
  fallbackTitle = '',
  fallbackBook = 'offense',
  sourceType = 'diagram_2d',
  orientation = 'up',
  hasTelestratorRoutes = false,
  idFactory = uid,
  now = new Date().toISOString(),
} = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Vision extractor did not return a diagram object.');
  }

  const en = locale === 'en';
  const warnings = [];
  const effectiveSourceType = VISION_SOURCE_TYPES.includes(raw.sourceType) ? raw.sourceType : (VISION_SOURCE_TYPES.includes(sourceType) ? sourceType : 'diagram_2d');
  const effectiveOrientation = VISION_ORIENTATIONS.includes(raw.orientation) ? raw.orientation : (VISION_ORIENTATIONS.includes(orientation) ? orientation : 'up');
  const effectiveTelestrator = typeof raw.hasTelestratorRoutes === 'boolean'
    ? raw.hasTelestratorRoutes
    : hasTelestratorRoutes === true;

  // Broadcast photos already carry real yard coordinates relative to LOS; skip 2D LOS rescaling when yards are used.
  const rawLos = raw.sourceLosY ?? raw.losY ?? raw.lineOfScrimmageY ?? null;
  const rotatedLosY = effectiveSourceType === 'broadcast_photo' ? null : normalizeSourceLos(rawLos, effectiveOrientation);

  const rawPlayers = Array.isArray(raw.players) ? raw.players.slice(0, 40) : [];
  if (!rawPlayers.length) {
    throw new Error('No players were detected in this diagram.');
  }

  const keyToPlayer = new Map();
  const indexToPlayer = new Map();
  const players = [];

  rawPlayers.forEach((item, index) => {
    if (!item || typeof item !== 'object') return;
    const side = item.side === 'defense' ? 'defense' : 'offense';
    const rawLabel = trimText(item.label ?? item.role ?? item.position ?? (side === 'defense' ? 'D' : 'O'), 10) || (side === 'defense' ? 'D' : 'O');
    const pos = pointFromRaw(item, { sourceType: effectiveSourceType, orientation: effectiveOrientation, rotatedLosY });
    const shape = ['circle', 'square', 'triangle'].includes(item.shape)
      ? item.shape
      : (side === 'defense' ? 'square' : rawLabel.toUpperCase() === 'C' && effectiveSourceType === 'diagram_2d' ? 'square' : 'circle');
    const color = resolveColor(item.color, COLORS[side]);
    const player = {
      id: idFactory(),
      label: rawLabel,
      name: trimText(item.name ?? '', 80),
      x: pos.x,
      y: pos.y,
      side,
      color,
      shape,
    };
    players.push(player);
    indexToPlayer.set(index, player);
    const key = trimText(item.key ?? item.id ?? '', 60);
    if (key && !keyToPlayer.has(key)) keyToPlayer.set(key, player);
  });

  if (!players.length) {
    throw new Error('No valid players could be compiled from this diagram.');
  }

  antiOverlapPlayers(players);

  const offenseCount = players.filter(p => p.side === 'offense').length;
  const defenseCount = players.filter(p => p.side === 'defense').length;
  const book = inferBook(raw.book, fallbackBook, offenseCount, defenseCount);
  const league = inferLeague(raw.league, offenseCount, defenseCount);

  if (effectiveSourceType === 'broadcast_photo' && !effectiveTelestrator) {
    warnings.push(en
      ? 'Broadcast photo alignment only: no on-screen route graphics were detected, so no routes were invented.'
      : '转播实拍站位还原：画面中未检测到转播画线，已按事实保留空路线，未凭空编造路线。');
  }
  if (effectiveSourceType === 'broadcast_photo') {
    warnings.push(en
      ? 'Player depths were estimated from visible turf yard lines and hash marks; verify exact spacing on the board.'
      : '站位深度依据画面码线与 Hash 标线换算，建议在战术板上微调精确间距。');
  }

  const rawRoutes = (effectiveSourceType === 'broadcast_photo' && !effectiveTelestrator)
    ? []
    : (Array.isArray(raw.routes) ? raw.routes.slice(0, 100) : []);

  const resolveOwner = (routeItem, startPt) => {
    const byKey = trimText(routeItem.playerKey ?? routeItem.playerId ?? '', 60);
    if (byKey && keyToPlayer.has(byKey)) return keyToPlayer.get(byKey);
    const byIdx = num(routeItem.playerIndex);
    if (byIdx != null && indexToPlayer.has(Math.trunc(byIdx))) return indexToPlayer.get(Math.trunc(byIdx));
    const byLabel = trimText(routeItem.playerLabel ?? routeItem.owner ?? routeItem.label ?? '', 10).toLowerCase();
    const candidates = byLabel ? players.filter(p => p.label.toLowerCase() === byLabel) : [];
    if (candidates.length === 1) return candidates[0];
    const pool = candidates.length ? candidates : players;
    if (!startPt) return candidates[0] || null;
    let best = null;
    let bestDist = Infinity;
    for (const candidate of pool) {
      const d = Math.hypot(candidate.x - startPt.x, candidate.y - startPt.y);
      if (d < bestDist) {
        bestDist = d;
        best = candidate;
      }
    }
    return bestDist <= 28 || candidates.length ? best : null;
  };

  // Compile motion routes first so subsequent routes from the same player can chain from motionEnd cleanly.
  const orderedRoutes = [
    ...rawRoutes.filter(r => r && r.kind === 'motion'),
    ...rawRoutes.filter(r => r && r.kind !== 'motion'),
  ];

  const mainMotionByPlayer = new Map();
  const hasMainRoute = new Set();
  const routes = [];

  for (const item of orderedRoutes) {
    if (!item || typeof item !== 'object') continue;
    const rawPts = Array.isArray(item.points) ? item.points.slice(0, 199) : [];
    if (!rawPts.length) continue;
    const mappedPts = rawPts.map(pt => pointFromRaw(pt, { sourceType: effectiveSourceType, orientation: effectiveOrientation, rotatedLosY }));
    const owner = resolveOwner(item, mappedPts[0]);
    if (!owner) continue;

    const kind = ['route', 'block', 'motion', 'pass'].includes(item.kind) ? item.kind : 'route';
    let optional = item.optional === true;
    let delay = clamp(num(item.delay) ?? 0, 0, 10);
    let duration = clamp(num(item.duration) ?? (kind === 'block' ? 2 : kind === 'motion' ? 1.5 : 4), 0.2, 10);

    let anchor = { x: owner.x, y: owner.y };
    const priorMotion = mainMotionByPlayer.get(owner.id);
    if (kind !== 'motion' && priorMotion) {
      const distOwner = Math.hypot(mappedPts[0].x - owner.x, mappedPts[0].y - owner.y);
      const distMotionEnd = Math.hypot(mappedPts[0].x - priorMotion.end.x, mappedPts[0].y - priorMotion.end.y);
      if (item.afterMotion === true || distMotionEnd + 1 < distOwner) {
        anchor = { x: priorMotion.end.x, y: priorMotion.end.y };
        delay = clamp(Math.max(delay, priorMotion.finish), 0, 10);
      }
    }

    // Ensure the first point matches the owner (or motion end) within <= 0.01 invariant.
    const tail = mappedPts.length >= 2 && Math.hypot(mappedPts[0].x - anchor.x, mappedPts[0].y - anchor.y) < 12
      ? mappedPts.slice(1)
      : mappedPts;
    const points = dedupePoints([anchor, ...tail]);
    if (points.length < 2 || routeLength(points) < 0.6) continue;

    if (kind === 'motion') {
      if (mainMotionByPlayer.has(owner.id)) optional = true;
      else if (!optional) mainMotionByPlayer.set(owner.id, { end: points.at(-1), finish: round2(delay + duration) });
    } else if (kind === 'route') {
      if (!optional && hasMainRoute.has(owner.id)) optional = true;
      else if (!optional) hasMainRoute.add(owner.id);
    }

    const endCap = ['arrow', 'bar', 'dot'].includes(item.endCap)
      ? item.endCap
      : (kind === 'block' ? 'bar' : 'arrow');
    const fallbackColor = kind === 'pass' ? COLORS.pass : kind === 'motion' ? '#8ce9f2' : owner.color;
    const color = resolveColor(item.color ?? item.ink, fallbackColor);

    routes.push({
      id: idFactory(),
      playerId: owner.id,
      points,
      kind,
      color,
      smooth: item.smooth === true,
      endCap,
      delay: round2(delay),
      duration: round2(duration),
      optional,
    });
  }

  const zones = [];
  for (const item of Array.isArray(raw.zones) ? raw.zones.slice(0, 60) : []) {
    if (!item || typeof item !== 'object') continue;
    const center = pointFromRaw(item, { sourceType: effectiveSourceType, orientation: effectiveOrientation, rotatedLosY });
    const rawRx = num(item.rx) ?? 12;
    const rawRy = num(item.ry) ?? 10;
    const rotated = effectiveOrientation === 'left' || effectiveOrientation === 'right';
    const rx = round2(clamp(rotated ? rawRy : rawRx, 2, 45));
    const ry = round2(clamp(rotated ? rawRx : rawRy, 2, 45));
    zones.push({
      id: idFactory(),
      x: center.x,
      y: center.y,
      rx,
      ry,
      color: resolveColor(item.color, COLORS.zone),
      label: trimText(item.label ?? '', 80),
    });
  }

  const annotations = [];
  for (const item of Array.isArray(raw.annotations) ? raw.annotations.slice(0, 100) : []) {
    if (!item || typeof item !== 'object') continue;
    const text = trimText(item.text ?? item.label ?? '', 200);
    if (!text) continue;
    const pos = pointFromRaw(item, { sourceType: effectiveSourceType, orientation: effectiveOrientation, rotatedLosY });
    annotations.push({
      id: idFactory(),
      x: pos.x,
      y: pos.y,
      text,
    });
  }

  const rawBall = raw.ball && typeof raw.ball === 'object' ? raw.ball : {};
  let holderId = '';
  if (rawBall.holderKey && keyToPlayer.has(String(rawBall.holderKey))) {
    holderId = keyToPlayer.get(String(rawBall.holderKey)).id;
  } else if (rawBall.holderLabel) {
    const match = players.find(p => p.label.toLowerCase() === String(rawBall.holderLabel).trim().toLowerCase());
    if (match) holderId = match.id;
  }
  if (!holderId && offenseCount > 0) {
    holderId = defaultBallHolder(players);
  }

  let receiverId = '';
  if (!(effectiveSourceType === 'broadcast_photo' && !effectiveTelestrator)) {
    if (rawBall.receiverKey && keyToPlayer.has(String(rawBall.receiverKey))) {
      receiverId = keyToPlayer.get(String(rawBall.receiverKey)).id;
    } else if (rawBall.receiverLabel) {
      const match = players.find(p => p.side === 'offense' && p.label.toLowerCase() === String(rawBall.receiverLabel).trim().toLowerCase());
      if (match) receiverId = match.id;
    }
  }
  if (!holderId || receiverId === holderId) receiverId = '';

  const passAt = round2(clamp(num(rawBall.passAt) ?? 2, 0, 10));
  const arriveAt = round2(clamp(Math.max(passAt + 0.5, num(rawBall.arriveAt) ?? passAt + 1), 0.1, 15));

  const title = trimText(raw.title ?? fallbackTitle, 120) || (en ? 'Imported diagram' : '识图导入战术');
  const rawFormation = trimText(raw.formation ?? '', 100);
  const formation = rawFormation ? resolveFormation(rawFormation, book, league) : resolveFormation('', book, league);
  const category = trimText(raw.category ?? '', 60) || defaultCategoryFor(book, formation, locale);
  const personnel = trimText(raw.personnel ?? '', 80) || defaultPersonnelFor(book, formation, league, locale);

  const rawWarnings = Array.isArray(raw.warnings)
    ? raw.warnings.filter(w => typeof w === 'string').map(w => w.trim().slice(0, 220)).filter(Boolean).slice(0, 6)
    : [];
  for (const w of rawWarnings) {
    if (!warnings.includes(w)) warnings.push(w);
  }

  const provenanceLine = en
    ? `[AI Vision · ${labelForSource(effectiveSourceType, locale)}]`
    : `[AI 识图 · ${labelForSource(effectiveSourceType, locale)}]`;
  const noteParts = [trimText(raw.notes ?? '', 8000), provenanceLine, ...warnings].filter(Boolean);
  const notes = noteParts.join('\n').slice(0, 10000);

  const play = validatePlay({
    id: idFactory(),
    title,
    book,
    formation,
    ...(LEAGUE_SIZES.includes(league) ? { league } : {}),
    category,
    personnel,
    notes,
    favorite: false,
    players,
    routes,
    zones,
    annotations,
    ball: { holderId, receiverId, passAt, arriveAt },
    createdAt: now,
  });

  const confidence = ['high', 'medium', 'low'].includes(raw.confidence) ? raw.confidence : 'medium';
  const summary = en
    ? `${play.title} · ${play.formation} (${play.players.length} players, ${play.routes.length} routes${play.zones.length ? `, ${play.zones.length} zones` : ''})`
    : `${play.title} · ${play.formation}（${play.players.length} 名球员，${play.routes.length} 条路线${play.zones.length ? `，${play.zones.length} 个防守区` : ''}）`;

  return {
    play,
    warnings,
    confidence,
    sourceType: effectiveSourceType,
    orientation: effectiveOrientation,
    hasTelestratorRoutes: effectiveTelestrator,
    summary,
  };
}
