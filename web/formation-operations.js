import { syncCoverage } from './defense-impact.js';
import { defaultBallHolder, makePlay, setBallHolder, uid } from './model.js';
import { defaultCategoryFor, defaultPersonnelFor, getPlayLeague, isAutoPersonnel } from './game-formats.js';
import { compileFormation, formationCatalog, normalizeFormationName } from './formation-layout.js';

export function defaultOpponentLayout(side, count) {
  if (side === 'offense' && count !== 5) return 'Gun Doubles';
  return formationCatalog({side,count}).presets[0];
}

// Historical 4-3 diagrams are explicitly eleven-a-side, including comparison
// overlays on a smaller play. Never turn them into a partial, cropped front.
export function defensiveCount(play, spec) {
  const count = getPlayLeague(play);
  return count < 11 && normalizeFormationName(spec.formation) === '4–3' ? 11 : count;
}

export function formationPersonnel(layout, side, count, locale) {
  if (side === 'defense' && count === 11 && layout.source !== 'preset') {
    return layout.groups?.join('–') || (locale === 'en' ? '11 players' : '11 人制');
  }
  return defaultPersonnelFor(side, layout.name, count, locale);
}

// All unit-level commands use this path. A layout supplies geometry; it cannot
// change the target side, erase the other unit or inject IDs from a template.
// Mutates only a caller-owned draft and returns the created markers in slot order.
export function applyUnitFormation(play, spec, {
  side, count = getPlayLeague(play), reset = false, idFactory = uid, formations = [], home = false,
} = {}) {
  if (play.reference) throw Error('A reference diagram has no editable player coordinates.');
  const target = side === 'defense' ? 'defense' : 'offense';
  const removed = new Set(play.players.filter(p => p.side === target).map(p => p.id));
  if (removed.size && !reset) throw Error(target === 'defense'
    ? 'This play already has defenders. Explicitly request a reset to replace them.'
    : 'This play already has offensive players. Explicitly request a reset to replace them.');
  const retained = play.players.filter(player => !removed.has(player.id));
  const layout = compileFormation(spec, {side, count, formations, opponents:retained});
  const players = layout.players.map(marker => ({...marker, id:idFactory()}));
  // Preserve the editor's paired saved-play workflow for a fresh home template.
  // An overlay or a board with existing opponents always changes one side only.
  const paired = home && !retained.length && layout.source === 'saved'
    ? formations.find(f => f.id === spec.formationId).players.filter(p => p.side !== target).map(p => ({...p, id:idFactory()}))
    : [];
  if (retained.length + players.length + paired.length > 40) throw Error('Adding the formation would exceed 40 player markers.');
  const previousLeague = getPlayLeague(play);
  play.players = home ? [...players, ...retained, ...paired] : [...retained, ...players];
  if (removed.size) {
    play.routes = play.routes.filter(route => !removed.has(route.playerId)).map(route => {
      if (!route.blockTargets?.some(id => removed.has(id))) return route;
      return {...route, blockTargets:route.blockTargets.map(id => removed.has(id) ? null : id)};
    });
    syncCoverage(play);
    if (removed.has(play.ball.holderId)) setBallHolder(play, defaultBallHolder(play.players));
    if (removed.has(play.ball.unconfirmedHolderId)) delete play.ball.unconfirmedHolderId;
    if (removed.has(play.ball.receiverId)) play.ball.receiverId = '';
  }
  if (home) {
    play.league = count;
    // A defensive reset drops only areas whose assignments disappeared.
    // Independent markup and older unlinked drawings remain the coach's.
    if (!retained.length && target !== 'defense') play.zones = [];
    if (!retained.length) play.annotations = [];
  }
  if (home || side === play.book) {
    play.formation = layout.name;
    if (previousLeague !== count || isAutoPersonnel(play.personnel) || /^\d+–\d+–\d+$/.test(play.personnel)) {
      play.personnel = formationPersonnel(layout, side, count, /人制|腰旗/.test(play.personnel) ? 'zh-CN' : 'en');
    }
  }
  return {...layout, players, side:target, count, mode:reset ? 'reset' : 'add'};
}

// Creation and draft design share the same side/size rules as a live edit.
// A workspace may restore its own saved roster bindings. Unsaved drafts only
// contain anonymous slots and cannot consult the workspace.
export function makeAlignedPlay({book, count, title, category, ...spec}, {locale = 'zh-CN', formations = []} = {}) {
  const layout = compileFormation(spec, {side:book, count, formations});
  const play = makePlay({book, count, title, category:category || defaultCategoryFor(book,layout.name,locale)});
  play.formation = layout.name;
  play.players = layout.source === 'saved' ? structuredClone(formations.find(f => f.id === spec.formationId).players)
    : layout.players.map(marker => ({...marker, id:uid()}));
  play.ball.holderId = defaultBallHolder(play.players);
  play.personnel = formationPersonnel(layout, book, count, locale);
  return play;
}
