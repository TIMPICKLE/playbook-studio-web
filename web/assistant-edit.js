import { proposeEdit } from './assistant-proposal.js';
import { isFlag5Play } from './game-formats.js';

const norm = value => String(value ?? '').normalize('NFKC').trim().toLowerCase();
const ends = ['le','re','lde','rde','sde','wde'];
const tackles = ['ldt','rdt'];
const interior = ['ilb','lilb','rilb','mlb','m','mike'];
const outside = ['olb','lolb','rolb','slb','wlb','w','will','sam'];
const corners = ['lcb','rcb','corner','cornerback'];
const safeties = ['s','fs','ss','ws','safety'];
const positionGroups = new Map([
  ['lb', [...interior, ...outside, 'linebacker']],
  ['ilb', interior], ['olb', outside], ['mlb', ['m','mike']],
  ['sam', ['slb']], ['will', ['w','wlb']], ['mike', ['m','mlb']],
  ['dt', tackles], ['de', ends], ['nt', ['nose']],
  ['dl', ['dt', ...tackles, 'de', ...ends, 'nt', 'nose']],
  ['db', ['cb', ...corners, ...safeties, 'nb','nickel','dime']],
  ['cb', corners], ['nb', ['nickel']], ['safety', safeties],
  ['edge', ['de', ...ends, 'olb','lolb','rolb']],
  ['r', ['rusher', 'blitzer']],
  ['wr', ['x', 'y', 'z', 'h']],
  ['ol', ['lt', 'lg', 'c', 'rg', 'rt', 'center', 'guard', 'tackle']],
  ['rb', ['hb', 'fb', 'tb', 'halfback', 'fullback', 'tailback']],
  ['te', ['tight end']],
]);
const aliases = new Map([
  ['安全卫','safety'], ['s','safety'], ['进攻锋线','ol'], ['防守锋线','dl'], ['线卫','lb'], ['外线卫','olb'],
  ['内线卫','ilb'], ['中线卫','mlb'], ['强侧线卫','sam'], ['弱侧线卫','will'], ['防守后卫','db'], ['角卫','cb'],
  ['跑卫','rb'], ['外接手','wr'], ['近端锋','te'], ['中锋','c'], ['冲传手','r'], ['冲传人','r'],
  ['rusher','r'], ['blitzer','r'], ['nickel','nb'], ['nose','nt'], ['nose tackle','nt'], ['cornerback','cb'],
  ['linebacker','lb'], ['inside linebacker','ilb'], ['outside linebacker','olb'], ['defensive back','db'],
  ['receiver','wr'], ['wide receiver','wr'], ['wideout','wr'], ['quarterback','qb'], ['running back','rb'], ['tight end','te'],
  ['offensive line','ol'], ['offensive lineman','ol'], ['offensive linemen','ol'],
  ['defensive line','dl'], ['defensive lineman','dl'], ['defensive linemen','dl'],
  ['defensive end','de'], ['defensive tackle','dt'], ['middle linebacker','mlb'],
  ['corner','cb'], ['safeties','safety'], ['free safety','fs'], ['strong safety','ss'],
  ['free safeties','fs'], ['strong safeties','ss'],
]);
for (const role of ['receiver','wide receiver','wideout','quarterback','running back','tight end',
  'defensive end','defensive tackle','nose tackle','linebacker','inside linebacker','outside linebacker',
  'middle linebacker','defensive back','corner','cornerback','rusher','blitzer',
  'qb','rb','wr','te','de','dt','nt','lb','ilb','mlb','olb','db','cb','fs','ss']) {
  aliases.set(role+'s',aliases.get(role) || role);
}

// The editor's 4–3 uses W/M/S for Will, Mike and Sam. A solitary S in
// a flag diagram is a safety. A more specific roster position takes priority.
function defensiveRoles(players) {
  const defenders = players.filter(p => p.side === 'defense');
  const labels = defenders.map(p => norm(p.label));
  const sam = labels.filter(label => label === 's').length === 1 &&
    ['w','m','ss','fs'].every(label => labels.includes(label));
  return {sam, hasS:labels.includes('s')};
}

export function assistantPlayers(play, roster = []) {
  const byId = new Map(roster.map(person => [person.id, person]));
  const flag5 = isFlag5Play(play);
  return play.players.map(({ id, label, name, side, x, y, rosterId }) => {
    const person = byId.get(rosterId);
    return { id, label, name: person?.name || name || '', number: person?.number || '', position: person?.position || label, side, x, y, ...(flag5 ? { gameFormat:'flag5' } : {}) };
  });
}

function roleMatches(player, role, context) {
  const label = norm(player.label);
  if (label === role) return true;
  if (role === 's' && context?.hasS) return false;
  role = aliases.get(role) || role;
  if (player.gameFormat === 'flag5' && role === 'ol') return false;
  // W is a receiver on a twelve-player offense and a weak-side LB in a 4–3.
  // The kicking team also uses LE/RE for the ends of its own line.
  if (player.side === 'offense') {
    if (role === 'wr' && label === 'w') return true;
    if (['lb','olb','will','db','safety','dl','de','edge'].includes(role)) return false;
  }
  const position = norm(player.position);
  const slots = label === 's' && player.side === 'defense'
    ? (position && position !== 's' ? position : context?.sam ? 'sam' : 's')
    : [position,label].filter(Boolean).join('/');
  const group = positionGroups.get(role);
  return (label !== 's' && group?.includes(position)) || slots.split(/[/,\s]+/).some(value => value === role || group?.includes(value));
}
// Report the actual markers on the board, including imported diagrams.
// An unfamiliar or conflicting label is not evidence for any one group.
export function defensivePersonnel(players) {
  const defenders = players.filter(p=>p.side==='defense');
  const roles = defensiveRoles(defenders);
  const groups = {dl:[],lb:[],db:[],r:[],unclassified:[]};
  for (const defender of defenders) {
    const matches = ['dl','lb','db','r'].filter(role=>roleMatches(defender,role,roles));
    groups[matches.length===1 ? matches[0] : 'unclassified'].push(defender.id);
  }
  const counts = Object.fromEntries(Object.entries(groups).map(([role,ids])=>[role,ids.length]));
  return {groups,counts:{total:defenders.length,...counts}};
}

function nameMatches(value, query) {
  const tokens = norm(value).match(/[\p{L}\p{N}]+/gu) || [];
  const requested = norm(query).match(/[\p{L}\p{N}]+/gu) || [];
  return requested.length > 0 && requested.every(token => tokens.some(candidate =>
    candidate === token || (/^\p{Script=Han}+$/u.test(token) && candidate.includes(token))));
}
const normalizedNumber = value => norm(value).replace(/^#\s*/, '').replace(/\s*号$/, '').trim();

// The agent decides which references to look up. This tool searches only markers
// on the selected play; a roster member without a marker cannot be a route target.
export function resolveBoardPlayer(players, selector) {
  const empty = status => ({ status, candidates: [] });
  if (!selector || typeof selector !== 'object' || Array.isArray(selector)) return empty('invalid');
  const fields = ['playerId', 'label', 'role', 'name', 'number', 'side', 'relativeToId', 'relation', 'selectMany', 'receiverNumber', 'fieldSide'];
  if (Object.entries(selector).some(([key, value]) => !fields.includes(key) ||
    (key === 'selectMany' ? typeof value !== 'boolean' :
      key === 'receiverNumber' ? !Number.isInteger(value) || value < 1 || value > 3 :
        typeof value !== 'string' || !value.trim()))) return empty('invalid');
  const { playerId, label, role, name, number, side, relativeToId, relation, selectMany, receiverNumber, fieldSide } = selector;
  if (!playerId && !label && !role && !name && !number && !side && !relation) return empty('invalid');
  if (side && !['offense', 'defense'].includes(side)) return empty('invalid');
  const formationRelation = ['strong_side', 'weak_side', 'receiver_number'].includes(relation);
  if (!formationRelation && Boolean(relativeToId) !== Boolean(relation)) return empty('invalid');
  if (fieldSide && !['left', 'right'].includes(fieldSide)) return empty('invalid');
  if (relation === 'receiver_number' && (!receiverNumber || !fieldSide)) return empty('invalid');
  if (playerId) {
    const occurrences = players.filter(p => p.id === playerId).length;
    if (occurrences !== 1) return empty(occurrences ? 'ambiguous' : 'missing');
  }
  const defense = defensiveRoles(players);
  const centers = players.filter(player => player.side === 'offense' && roleMatches(player, 'c'));
  const matching = byLabel => players.filter(player =>
    (!playerId || player.id === playerId) &&
    (!label || norm(player.label) === norm(label)) &&
    (!role || roleMatches(player, norm(role), defense)) &&
    (!name || (byLabel ? norm(player.label) === norm(name) : nameMatches(player.name, name))) &&
    (!number || normalizedNumber(player.number) === normalizedNumber(number)) &&
    (!side || player.side === side)
  );
  let candidates = matching(false);
  // Coaches and models call an unnamed marker by its label ("X", "H"). Only a
  // search that found no roster name falls back to the exact label.
  if (!candidates.length && name && !role && !label && !playerId) candidates = matching(true);
  if (fieldSide && relation !== 'receiver_number') {
    if (centers.length > 1) return empty('ambiguous');
    const axis = centers[0]?.x ?? 50;
    candidates = candidates.filter(p => fieldSide === 'left' ? p.x < axis : p.x > axis);
  }
  if (formationRelation) {
    if (centers.length !== 1) return empty('invalid');
    const center = centers[0].x;
    const eligible = players.filter(player => player.side === 'offense' &&
      (roleMatches(player, 'wr') || roleMatches(player, 'te')) && player.x !== center);
    const left = eligible.filter(player => player.x < center);
    const right = eligible.filter(player => player.x > center);
    if (relation === 'receiver_number') {
      const ranked = [...(fieldSide === 'left' ? left : right)].sort((a, b) => Math.abs(b.x - center) - Math.abs(a.x - center));
      const receiver = ranked[receiverNumber - 1];
      if (!receiver) return empty('missing');
      if ((ranked[receiverNumber - 2] && Math.abs(ranked[receiverNumber - 2].x - receiver.x) < .01) ||
          (ranked[receiverNumber] && Math.abs(ranked[receiverNumber].x - receiver.x) < .01)) return empty('ambiguous');
      candidates = candidates.filter(player => player.id === receiver.id);
    } else {
      if (left.length === right.length) return empty('ambiguous');
      const strongIsLeft = left.length > right.length;
      const targetLeft = relation === 'strong_side' ? strongIsLeft : !strongIsLeft;
      candidates = candidates.filter(player => targetLeft ? player.x < center : player.x > center);
    }
  } else if (relation) {
    const anchor = players.find(player => player.id === relativeToId);
    if (!anchor || !['in_front', 'nearest', 'left_of', 'right_of', 'outside_of', 'inside_of', 'over'].includes(relation)) return empty('invalid');
    candidates = candidates.filter(player => player.id !== anchor.id);
    if (relation === 'in_front') candidates = candidates.filter(player =>
      anchor.side === 'offense' ? player.y < anchor.y : player.y > anchor.y);
    if (relation === 'left_of') candidates = candidates.filter(player => player.x < anchor.x);
    if (relation === 'right_of') candidates = candidates.filter(player => player.x > anchor.x);
    if (relation === 'outside_of' || relation === 'inside_of') {
      if (centers.length !== 1) return empty('invalid');
      const center = centers[0].x;
      const anchorDistance = Math.abs(anchor.x - center);
      candidates = candidates.filter(player => (player.x - center) * (anchor.x - center) > 0 &&
        (relation === 'outside_of' ? Math.abs(player.x - center) > anchorDistance : Math.abs(player.x - center) < anchorDistance));
    }
    if (relation === 'over') {
      candidates = candidates.filter(player => player.side !== anchor.side);
      const minimum = Math.min(...candidates.map(player => Math.abs(player.x - anchor.x)));
      candidates = candidates.filter(player => Math.abs(Math.abs(player.x - anchor.x) - minimum) < .01);
    }
    if (relation === 'in_front' || relation === 'nearest' || relation === 'over') {
      const distance = player => Math.hypot((player.x - anchor.x) * 9.64, (player.y - anchor.y) * 7.6);
      const nearest = Math.min(...candidates.map(distance));
      candidates = candidates.filter(player => Math.abs(distance(player) - nearest) < .01);
    }
  }
  if (!candidates.length) return empty('missing');
  return { status: candidates.length === 1 || (selectMany && !name && !number) ? 'found' : 'ambiguous', candidates };
}

// Legacy callers share the same fully validated proposal engine.
export function buildAssistantEdit(play, roster, operation, locale = 'zh-CN') {
  return proposeEdit(play, Array.isArray(operation) ? operation : [operation], { roster, locale });
}
