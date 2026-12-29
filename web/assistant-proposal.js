import { canonical } from './assistant-json.js';
import { buildOperations, measuredRouteBreak, routeDepthYards } from './assistant-operations.js';
import { blockSequence, coverageName, describeTurn, routeTurn } from './assistant-route-report.js';
import { positionLabel } from './assistant-display.js';
import { routeUnit } from './game-formats.js';
import { UNITS_PER_YARD_X, UNITS_PER_YARD_Y } from './field-metrics.js';
import { validatePlay } from './model.js';
import { parseBoardOperations } from './assistant-schema.js';
import { describeEditorPlayCommand, EDITOR_PLAY_COMMANDS } from './editor-play-commands.js';

const round = value => Math.round(value * 100) / 100;
const terms = {
  middle:['中路','middle'], zone:['区域阻挡','zone blocking'], gap:['间隙阻挡','gap blocking'], pass_pro:['传球保护','pass protection'],
  jet:['横向快速预动','jet'], orbit:['绕后预动','orbit'], across:['横跨预动','across'], shift:['换位','shift'],
};
const labels = {
  en: { route: 'route', block: 'block', motion: 'motion', move_player: 'move', pass: 'pass', zone: 'zone', timing: 'timing', remove_route: 'remove route', annotate: 'note', inside: 'inside', outside: 'outside', left: 'left', right: 'right', straight: 'straight', yards: 'yd', breakDepth: 'break depth', endDepth: 'end depth', at: 'at', duration: 'duration', delay: 'delay', to: 'to' },
  'zh-CN': { route: '路线', block: '阻挡', motion: '预动', move_player: '移动站位', pass: '传球', zone: '区域', timing: '时序', remove_route: '移除路线', annotate: '标注', inside: '向内', outside: '向外', left: '向左', right: '向右', straight: '直线', yards: '码', breakDepth: '折点深度', endDepth: '终点深度', at: '位置', duration: '时长', delay: '延迟', to: '至' },
};
const boundaryText = {
  en: { depth: (requested, actual, unit) => `Field boundary adjusted the requested ${requested} ${unit} depth to ${actual} ${unit}`, points: 'Waypoints adjusted to the field boundary' },
  'zh-CN': { depth: (requested, actual, unit) => `受球场边界限制，请求 ${requested} ${unit}，实际 ${actual} ${unit}`, points: '部分落点已调整至球场边界' },
};

function difference(before, after, type) {
  const originals = new Map(before[type].map(item => [item.id, JSON.stringify(item)]));
  return after[type].filter(item => originals.get(item.id) !== JSON.stringify(item)).map(item => item.id);
}


function proposalIds(play, operations) {
  const seed = canonical({play, operations});
  let hash = 14695981039346656037n;
  for (const character of seed) hash = BigInt.asUintN(64, (hash ^ BigInt(character.codePointAt(0))) * 1099511628211n);
  const prefix = 'proposal-' + hash.toString(36) + '-';
  const used = new Set(['players', 'routes', 'zones', 'annotations'].flatMap(type => play[type].map(item => item.id)));
  let next = 0;
  return () => {
    let id;
    do { id = prefix + next++; } while (used.has(id));
    used.add(id);
    return id;
  };
}

// Replay only for open-ended requests that mix model-planned steps with
// explicit constraints. Binding and ID allocation must be identical to the
// proposal. Intermediate diagrams never travel in a model response.
export function proposalTimeline(play, operations, {roster,formations,depthChart} = {}) {
  play = validatePlay(play);
  operations = parseBoardOperations(operations);
  const timeline = [];
  buildOperations(play,operations,{roster,formations,depthChart,idFactory:proposalIds(play,operations),
    beforeStep:(current,operation)=>timeline.push({play:current,operation})});
  return timeline;
}

function routeEffect(route, centerX) {
  const first = route.points[0], pivot = route.points[1], last = route.points.at(-1);
  // Wheel geometry can survive an exchange even after its concept has gone.
  const turn = route.kind === 'route' && routeTurn(route.points);
  const origin = route.intent || route.points.length === 2 ? first : pivot;
  const breakTo = measuredRouteBreak(turn?.fromX ?? origin.x, last.x, centerX);
  return { id: route.id, playerId: route.playerId, kind: route.kind,
    ...(turn?.then && {turn:{side:turn.side,then:turn.then}}),
    breakDepthYards: round(routeDepthYards(pivot.y)), endDepthYards: round(routeDepthYards(last.y)), breakTo,
    start: { ...first }, end: { ...last }, points: route.points.map(point => ({ ...point })), delay: route.delay, duration: route.duration,
    targetIds: (route.blockTargets || []).filter(Boolean) };
}

// Both Agent preview tools and the editor build a fully validated proposal here.
// The input play is never mutated and the caller retains ownership of persistence.
export function proposeEdit(play, operations, { roster = [], formations = [], depthChart, locale = 'zh-CN', designDraft = false } = {}) {
  if (play.reference && operations.some(operation => operation.kind !== 'play_update')) throw new Error(locale === 'en' ? 'An original diagram has no editable geometry.' : '原图战术没有可编辑坐标。');
  play = validatePlay(play);
  operations = parseBoardOperations(operations);
  const result = buildOperations(play, operations, { idFactory: proposalIds(play, operations), roster, formations, depthChart });
  // Give the model the same format feedback in preview_edit that the final draft will enforce.
  if (designDraft) {
    const next = result.play;
    const own = next.players.filter(p=>p.side===play.book).length;
    const wrongFormat = result.operationChanges.some(step => step.layout && step.layout.count !== play.league)
      || operations.some(op=>op.kind==='opponents_set' && op.enabled && op.count && op.count!==play.league);
    if (wrongFormat || next.league!==play.league || next.book!==play.book || own!==play.league || next.players.length-own>play.league)
      throw Error(locale==='en' ? `Keep the selected team size and side. Add opponents with opponents_set, count ${play.league}.`
        : `请保留选定的人数制和攻防方。添加对手时使用 opponents_set，count 为 ${play.league}。`);
  }
  const language = locale === 'en' ? 'en' : 'zh-CN';
  const en = language==='en', lang = {...labels[language],yards:routeUnit(result.play,en)}, boundary = boundaryText[language];
  const markers = new Map(play.players.map(p=>[p.id,p]));
  const paths = new Map(play.routes.map(r=>[r.id,r]));
  const term = name => terms[name]?.[en ? 1 : 0] ?? name;
  const describeRoute = (route, concept) => [
    concept,
    route.points.length > 2 && `${lang.breakDepth} ${route.breakDepthYards} ${lang.yards}`,
    lang[route.breakTo],
    route.turn && describeTurn(route.turn,en,markers.get(route.playerId)?.side==='defense'),
    `${lang.endDepth} ${route.endDepthYards} ${lang.yards}`,
  ];
  const people = new Map(roster.map(person => [person.id, person]));
  const display = (id,unit) => {
    const player = unit.find(item=>item.id===id) || markers.get(id) || play.players.find(item=>item.id===id);
    const person = people.get(player?.rosterId);
    const name = player && [positionLabel(unit,player,en), person?.name || player.name, person?.number && '#' + person.number].filter(Boolean).join(' ');
    return name || (en ? 'Player' : '球员');
  };
  const effects = result.operationChanges.map((step, index) => {
    for (const id of step.removedPlayers) markers.delete(id);
    for (const p of step.players) markers.set(p.id,p);
    for (const id of step.removedRoutes) paths.delete(id);
    for (const r of step.routes) paths.set(r.id,r);
    const currentPlayers = [...markers.values()];
    const personName = id => display(id,currentPlayers);
    const operation = step.operation || operations[index];
    const routes = (step.unchangedRoute ? [step.unchangedRoute, ...step.routes] : step.routes).map(route => routeEffect(route, step.centerX));
    const playerIds = [...new Set([operation.playerId, operation.otherPlayerId, operation.nearId, operation.receiverId, ...(operation.playerIds || []), ...step.players.map(player => player.id)].filter(Boolean))];
    const targetIds = routes.flatMap(route => route.targetIds);
    const effect = { index, kind: operation.kind, playerIds, playerLabels: playerIds.map(personName),
      routeIds: [...step.routes.map(route => route.id), ...step.removedRoutes],
      zoneIds: step.zone ? [step.zone.id] : step.zones.map(zone => zone.id), annotationIds: step.annotations.map(item => item.id),
      routes, targetIds, targetLabels: targetIds.map(personName) };
    if (step.limitedRouteIds) effect.limitedRouteIds = step.limitedRouteIds;
    const editorCommand = Object.values(EDITOR_PLAY_COMMANDS).some(command => command.id === operation.kind);
    const descriptions = editorCommand || step.layout || operation.kind === 'route_exchange'
      ? [] : [effect.playerLabels.join(', '), lang[operation.kind]].filter(Boolean);
    if (step.layout) {
      const {name, side, source, count, groups, mode} = step.layout;
      const defense = side === 'defense';
      const unit = defense ? (en ? 'defense' : '防守') : (en ? 'offense' : '进攻');
      const verb = mode === 'reset' ? (en ? 'Reset' : '重置') : (en ? 'Add' : '添加');
      Object.assign(effect, {formation:name, mode, side, source, count, groups,
        addedPlayerCount:step.players.length, createdPlayerIds:step.players.map(p=>p.id),
        removedPlayerIds:step.removedPlayers, removedRouteIds:step.removedRoutes});
      if (operation.formationId) effect.formationId = operation.formationId;
      if (step.bindings) effect.bindings = step.bindings;
      descriptions.push([verb, name, unit].join(' '), en ? count + (defense ? ' defenders' : ' offensive players') : count + ' 名' + unit + '球员');
      if (groups) {
        const [line,lb,db] = groups;
        descriptions.push(en ? line + ' linemen, ' + lb + ' linebackers, ' + db + ' defensive backs' : line + ' 锋线、' + lb + ' 线卫、' + db + ' 后卫');
      }
      if (defense) descriptions.push(en ? 'formation does not assign coverage' : '阵型本身不指定覆盖');
      if (step.layout.offset) {
        effect.offset = {...step.layout.offset};
        descriptions.push(en ? 'Adjusted spacing to avoid existing players' : '已整体调整站位，避开现有球员');
      }
      if (step.removedRoutes.length) descriptions.push(en ? 'Removes ' + step.removedRoutes.length + ' paths' : '将移除 ' + step.removedRoutes.length + ' 条原有路线');
      if (step.removedZones.length) descriptions.push(en ? 'Removes ' + step.removedZones.length + ' zones' : '将移除 ' + step.removedZones.length + ' 个区域');
      if (step.independentZones) descriptions.push(en
        ? 'Keeps '+step.independentZones+' independent areas. Check their coverage.'
        : '保留 '+step.independentZones+' 个未绑定区域，请核对防区');
      if (step.removedAnnotations.length) descriptions.push(en ? 'Removes ' + step.removedAnnotations.length + ' notes' : '将移除 ' + step.removedAnnotations.length + ' 个标注');
    } else if (operation.kind === 'route_exchange') {
      const [from,to] = effect.playerLabels;
      const verb = {swap:en?'Swap assignments':'互换路线', copy:en?'Copy assignment':'复制路线', move:en?'Move assignment':'转移路线'}[operation.mode];
      descriptions.push(verb, from + (operation.mode === 'swap' ? ' ↔ ' : ' → ') + to);
      effect.mode = operation.mode;
      effect.geometry = operation.geometry || 'automatic';
      effect.clippedAtBoundary = step.clippedAtBoundary;
      effect.adapted = !!step.adapted;
      if (step.limitedPlayerIds) effect.limitedLabels = step.limitedPlayerIds.map(personName);
      for (const item of routes) {
        const route = step.routes.find(r=>r.id===item.id);
        const path = route?.intent?.concept;
        const what = item.kind === 'block' ? lang.block : path ? path[0].toUpperCase()+path.slice(1)
          : item.points.length === 2 && item.breakTo === 'straight' ? (en ? 'straight' : '直线')
          : item.breakTo === 'inside' ? (en ? 'inside break' : '内切')
          : item.breakTo === 'outside' ? (en ? 'outside break' : '外切') : lang.route;
        descriptions.push(personName(item.playerId) + ' ' + what);
        if (item.turn) descriptions.push(describeTurn(item.turn,en,markers.get(item.playerId)?.side==='defense'));
      }
      descriptions.push(en?'Positions and pass target stay the same':'站位与传球目标不变');
      if (operation.geometry === 'landmarks') descriptions.push(en?'Field landmarks kept':'保留原落点');
      if (operation.geometry === 'relative') descriptions.push(en?'Original direction kept':'按原方向平移');
      if (step.adapted) descriptions.push(effect.limitedLabels.join(' / ') + (en?' · Shortened to fit the field':' · 受边线限制，已等比例缩短超出部分'));
      if (step.clippedAtBoundary) descriptions.push(boundary.points);
      if (step.replaced) descriptions.push(en?'Replaces the destination path':'会替换接收方的原路线');
      if (!step.routes.length && !step.removedRoutes.length) descriptions.push(en?'Assignments unchanged':'路线相同，未发生变化');
    } else if (editorCommand) {
      descriptions.push(describeEditorPlayCommand(operation, language));
      if (operation.patch?.blockTargets) {
        const owner = paths.get(operation.routeId);
        if (owner) descriptions.push(personName(owner.playerId),blockSequence(owner,en,personName));
      }
      if (effect.playerLabels.length && effect.playerLabels.length <= 3) descriptions.unshift(effect.playerLabels.join(', '));
      if (operation.kind === 'object_remove') {
        const type={player:'players',route:'routes',zone:'zones',annotation:'annotations'}[operation.objectType];
        const removed=play[type].find(item => item.id === operation.objectId);
        if (removed) descriptions.push(removed.label || removed.text || (removed.playerId ? personName(removed.playerId) : ''));
      }
      effect.createdPlayerIds = step.players.filter((_, i) => !step.previousPlayers[i]).map(player => player.id);
      effect.removedPlayerIds = step.removedPlayers;
    } else if (operation.kind === 'route') {
      const route = routes[0];
      effect.concept = operation.concept;
      const depthPoint = operation.concept === 'slant' ? route.end : route.points[1];
      const actualDepth = routeDepthYards(depthPoint.y);
      effect.depthYards = round(actualDepth);
      effect.endDepthYards = route.endDepthYards;
      effect.breakTo = route.breakTo;
      descriptions.push(...describeRoute(route, operation.concept));
      if (operation.depthYards != null) {
        effect.requestedDepthYards = operation.depthYards;
        effect.depthLimited = operation.concept !== 'screen' && Math.abs(actualDepth - operation.depthYards) > 1e-6;
        effect.clippedAtBoundary = step.clippedAtBoundary || effect.depthLimited;
        if (effect.depthLimited) descriptions.push(boundary.depth(operation.depthYards, effect.depthYards,lang.yards));
        else if (effect.clippedAtBoundary) descriptions.push(boundary.points);
      }
    } else if (operation.kind === 'block') {
      effect.scheme = operation.scheme;
      descriptions.push(term(operation.scheme), operation.direction ? lang[operation.direction] : '', effect.targetLabels.join(' → '));
    } else if (operation.kind === 'motion') {
      const route = routes.find(item => item.kind === 'motion');
      descriptions.push(term(operation.type), lang[operation.toward], `${round(Math.abs(route.end.x - route.start.x) / UNITS_PER_YARD_X)} ${lang.yards}`, `${lang.duration} ${route.duration}s`);
    } else if (operation.kind === 'move_player') {
      const player = step.unchangedPlayer || step.players[0], previous = step.unchangedPlayer || step.previousPlayers[0];
      effect.dxYards = round((player.x - previous.x) / UNITS_PER_YARD_X);
      effect.dyYards = round((previous.y - player.y) / UNITS_PER_YARD_Y);
      effect.forwardYards = effect.dyYards;
      effect.start = { x: previous.x, y: previous.y };
      effect.end = { x: player.x, y: player.y };
      descriptions.push(`x ${effect.dxYards} ${lang.yards}`, `y ${effect.dyYards} ${lang.yards}`);
      if (step.positionLimited) {
        effect.positionLimited = true;
        descriptions.push(en ? 'Player stopped at the field boundary' : '站位已停在球场边界');
      }
      if (step.adjustments?.length) {
        effect.clippedAtBoundary = true;
        effect.adapted = true;
        effect.adjustments = step.adjustments.map(({routeId, axis, beforeYards, afterYards}) => {
          const kind = routes.find(route => route.id === routeId).kind;
          const span = axis === 'x' ? (en ? 'width' : '横向跨度') : (en ? 'depth' : '纵向跨度');
          const change = `${round(beforeYards)} → ${round(afterYards)} ${lang.yards}`;
          descriptions.push(en ? `Field boundary reduced ${lang[kind]} ${span} ${change}` : `受球场边界限制，${lang[kind]}${span}缩短 ${change}`);
          return {routeId, axis, beforeYards:round(beforeYards), afterYards:round(afterYards)};
        });
      }
    } else if (operation.kind === 'timing') {
      const timed = routes.find(item=>item.id===step.routeId) || routes[0];
      descriptions.push(`${lang.delay} ${timed.delay}s`, `${lang.duration} ${timed.duration}s`);
    } else if (operation.kind === 'pass') {
      descriptions.unshift(personName(result.play.ball.holderId));
      descriptions.push(`${operation.throwAt}s → ${operation.arriveAt}s`);
    } else if (operation.kind === 'zone') {
      effect.zones = [step.zone].map(zone => ({ id: zone.id, x: zone.x, y: zone.y, rx: zone.rx, ry: zone.ry }));
      descriptions.push(coverageName(step.zone,en), lang[operation.side] || term(operation.side));
    } else if (operation.kind === 'annotate') descriptions.push(operation.text);
    if (operation.kind === 'motion' || operation.kind === 'remove_route') {
      for (const follower of step.routes.filter(route => route.intent)) {
        const measured = routes.find(route => route.id === follower.id);
        descriptions.push(lang.route, ...describeRoute(measured, follower.intent.concept));
      }
      if (step.clippedAtBoundary) {
        effect.clippedAtBoundary = true;
        descriptions.push(boundary.points);
      }
    }
    if (step.lostBlockTargets?.length) {
      effect.lostBlockTargets = step.lostBlockTargets;
      effect.lostContacts = step.lostContacts;
      const links = step.lostBlockTargets.reduce((sum,loss) => sum + loss.count,0);
      // A later exchange can give this assignment to a newly added player.
      const labels = [...new Set(step.lostBlockTargets.map(loss => loss.playerId))].map(id=>display(id,result.play.players))
        .join(language === 'en' ? ', ' : '、').replace(/[\r\n|*]/g,' ').trim();
      descriptions.push(language === 'en'
        ? 'Clears '+links+' block target'+(links === 1 ? '' : 's')+' ('+labels+'). Reassign those targets.'
        : '将解除 '+links+' 处阻挡关联（'+labels+'），请重新指定目标');
    }
    if (!step.layout && step.removedZones.length)
      descriptions.push(language === 'en' ? 'Removes '+step.removedZones.length+' zones' : '将移除 '+step.removedZones.length+' 个区域');
    effect.text = descriptions.filter(Boolean).join(' · ');
    return effect;
  });
  const removed = Object.fromEntries(['players', 'routes', 'zones', 'annotations'].map(type => [type, play[type].filter(item => !result.play[type].some(next => next.id === item.id)).map(item => item.id)]));
  const changes = effects.map(effect => effect.text);
  return { play: result.play, routeId: result.routeId, routeIds: result.routeIds,
    playerIds: difference(play, result.play, 'players'), zoneIds: difference(play, result.play, 'zones'), annotationIds: difference(play, result.play, 'annotations'),
    removed, effects, changes, summary: changes.join('\n') };
}
