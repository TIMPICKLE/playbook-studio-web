import { getPlayLeague } from './game-formats.js';
import { defensiveCount } from './formation-operations.js';

// The tool gate checks reference types. While replaying the same operations,
// the executor additionally resolves every binding to an actual generated ID.
const objectTypes = new Map([
  ['player_add','player'], ['route_add','route'], ['zone_add','zone'], ['annotation_add','annotation'],
]);
const formations = new Set(['defense_formation', 'formation_apply', 'opponents_set']);
const referenceFields = new Set(['playerId','otherPlayerId','receiverId','holderId','nearId','objectId','routeId','otherRouteId','zoneId','annotationId','relativeToId']);

// Imported board IDs may legitimately start with "$". Reserve them for the
// whole transaction, even if a command later removes their original objects.
const boardId = Symbol('existing board object');
const contexts = new WeakMap();
export function nextFormationPrefix(names, side) {
  const stem = side === 'defense' ? 'front' : 'unit';
  let prefix = stem, index = 1;
  while ([...names].some(name=>name === prefix || name.startsWith(prefix+'.'))) prefix = stem + (++index);
  return prefix;
}

export function createOperationAliases(play, formations = []) {
  const aliases = new Map();
  contexts.set(aliases, {count:getPlayLeague(play),formations});
  for (const type of ['players','routes','zones','annotations']) {
    for (const {id} of play[type] || []) if (typeof id === 'string' && id.startsWith('$')) aliases.set(id.slice(1),boardId);
  }
  return aliases;
}

export function registerOperationAliases(aliases, op, outcome) {
  const context = contexts.get(aliases);
  // Preflight sees the operations before they have run. Track size changes even
  // for an unbound home layout. Reserving all twelve slots would incorrectly
  // shadow a real $front.12 in an eleven-player diagram.
  if (context && op.kind === 'formation_apply') {
    const template = op.formationId && context.formations.find(f => f.id === op.formationId);
    context.count = outcome?.layout?.count ?? op.count ?? getPlayLeague(template,context.count);
  }
  if (!op.as) return;
  function define(name, type, id) {
    if (aliases.get(name) === boardId)
      throw Error('This local reference conflicts with an existing board ID. Choose another alias or formation prefix.');
    if (!type || aliases.has(name) || (outcome && !id && type !== 'formation')) throw Error('Local object references must be unique and name a newly created object.');
    aliases.set(name, outcome ? id : type);
  }
  if (!formations.has(op.kind)) {
    define(op.as, objectTypes.get(op.kind), outcome?.createdId);
    return;
  }
  const players = outcome?.layout?.players;
  if (outcome && !players?.length) throw Error('Bind a formation only when it creates players.');
  // Reserve the group name itself. A group is not a player.
  define(op.as, 'formation', players ? null : undefined);
  const count = players?.length ?? op.alignment?.players.length ?? op.count ??
    (op.kind === 'defense_formation' && context ? defensiveCount({league:context.count}, op) : context?.count ?? 12);
  const bindings = [];
  for (let i = 0; i < count; i++) {
    const name = op.as + '.' + (i + 1);
    const player = players?.[i];
    define(name, 'player', player?.id);
    if (player) {
      const {label, side, x, y} = player;
      bindings.push({ref:'$' + name, label, side, x, y});
    }
  }
  return bindings;
}

export function bindOperation(value, aliases, key) {
  if (typeof value === 'string' && referenceFields.has(key) && value.startsWith('$')) {
    const id = aliases.get(value.slice(1));
    if (id === boardId) return value;
    if (!id) throw Error('Unknown local object reference. Create it earlier in this operation group and use a returned binding.');
    return id;
  }
  if (Array.isArray(value)) return value.map(item => bindOperation(item, aliases, ['targetIds','playerIds','blockTargets'].includes(key) ? 'playerId' : key));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([field,item]) => [field,bindOperation(item, aliases, field)]));
  return value;
}
