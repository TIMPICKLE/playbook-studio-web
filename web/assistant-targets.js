import { assistantPlayers, resolveBoardPlayer } from './assistant-edit.js';
import { canonical } from './assistant-json.js';
import { validatePlay } from './model.js';

// A literal diagram label is more specific than a position group. When it
// isn't present, use the same role and roster lookup as the model tools.
function matches(players, label, selector) {
  const literal = resolveBoardPlayer(players,{...selector,label}).candidates;
  if (literal.length) return literal;
  const roles = resolveBoardPlayer(players,{...selector,role:label}).candidates;
  const named = resolveBoardPlayer(players,{...selector,name:label}).candidates;
  return [...new Set([...roles,...named])];
}

// Compare the resolved result, not just a list of command names. A mirror,
// a reset or a group operation can affect a protected marker indirectly.
export function assertPreserved(rules, context, proposal) {
  if (!rules?.length) return;
  const before = validatePlay(context.play);
  const players = assistantPlayers(before,context.roster);
  for (const {scope,side,labels,field,fields} of rules) {
    if (scope==='ball') {
      if (!proposal || fields.some(key=>before.ball[key]!==proposal.play.ball[key]))
        throw Error('Keep the specified possession, receiver or pass timing unchanged.');
      continue;
    }
    const ids = new Set();
    if (scope==='actors') {
      for (const label of labels) {
        const candidates = matches(players,label);
        if (!candidates.length) throw Error('Confirm the protected player with the coach before making changes.');
        for (const candidate of candidates) ids.add(candidate.id);
      }
    } else for (const player of players) if (!side || player.side===side) ids.add(player.id);
    const positions = scope==='positions' || field==='positions';
    const snapshot = play => {
      const markers = play.players.filter(p=>side ? p.side===side : ids.has(p.id));
      if (positions) return markers.map(({id,x,y,side})=>({id,x,y,side}));
      const routes = play.routes.filter(route=>ids.has(route.playerId));
      if (field==='routes') return {routes,owners:markers.map(p=>p.id)};
      return {markers,routes,...(side==='defense' && {zones:play.zones}),...(side==='offense' && {ball:play.ball})};
    };
    if (!proposal || canonical(snapshot(before)) !== canonical(snapshot(proposal.play)))
      throw Error('Keep the protected players, assignments or positions unchanged as requested by the coach.');
  }
}

function chooseActor(label, candidates, resolvedIds, en) {
  const message = candidates.length
    ? (en ? 'Which '+label+' do you mean?' : '请选择要使用的 '+label+'。')
    : (en ? 'No player matches '+label+' on this diagram. Check the label or name.' : '图上没有匹配 '+label+' 的球员，请核对标记或姓名。');
  return {clarification:{kind:'clarify',message,candidates,resolvedIds}};
}

// An unlabeled swap may start with no selection, or with an unrelated single
// marker still focused. Only two explicit picks (or an existing pair) bind it.
export function chooseExchangePair({play,roster,locale,picks=[]}) {
  const en = locale==='en';
  const players = assistantPlayers(play,roster);
  const assignments = new Set(play.routes.filter(r=>!r.optional && ['route','block'].includes(r.kind)).map(r=>r.playerId));
  const first = picks.length===1 && players.find(p=>p.id===picks[0] && assignments.has(p.id));
  const eligible = players.filter(p=>assignments.has(p.id) && (!first || p.side===first.side && p.id!==first.id));
  const bySide = new Map();
  for (const player of eligible) bySide.set(player.side,1+(bySide.get(player.side) || 0));
  const candidates = eligible.filter(p=>first || bySide.get(p.side)>1).sort((a,b)=>a.x-b.x || a.y-b.y);
  if (!candidates.length) return {kind:'clarify',message:en
    ? 'Swapping requires two teammates with routes or blocks. You can also name a player to copy a route to.'
    : '互换需要两名队友都有主路线或阻挡任务。也可以说出球员标记，把已有路线复制给队友。'};
  const message = first
    ? (en ? 'Who should swap assignments with '+first.label+'?' : '要让谁和 '+first.label+' 互换路线？')
    : (en ? 'Choose the first player, then a teammate to swap with.' : '先点一名球员，再选一名队友互换路线。');
  return {kind:'clarify',message,candidates,resolvedIds:first ? [first.id] : []};
}

// A click supplies the confirmed IDs, never a pre-authorized operation.
// Rebuild the entire set of possible actors on the current, possibly staged,
// diagram so a resolved teammate is retained when the other name is ambiguous.
export function resolveActors(decision, context, selectedIds = context.selectedPlayerIds || []) {
  const {play,roster,locale} = context;
  if (!decision.labels?.length) {
    const count = decision.kind === 'route' ? 1 : 2;
    const actors = selectedIds.length === count ? selectedIds.map(id=>play.players.find(player=>player.id===id)) : [];
    return {actors:actors.every(Boolean) ? actors : []};
  }
  const en = locale === 'en';
  const clarify = (english,chinese) => ({clarification:{kind:'clarify',message:en ? english : chinese}});
  const players = assistantPlayers(play,roster);
  const labels = decision.labels.map(label=>label.normalize('NFKC').trim());
  const slots = labels.map(label=>matches(players,label,decision.selector));
  const missing = slots.findIndex(slot=>!slot.length);
  if (missing !== -1) return chooseActor(labels[missing],[],[],en);
  const selected = new Set(selectedIds);
  if (slots.length === 1) {
    const [candidates] = slots;
    const focused = candidates.filter(p=>selected.has(p.id));
    if (focused.length === 1) return {actors:focused};
    return candidates.length === 1 ? {actors:candidates} : chooseActor(labels[0],candidates,[],en);
  }

  // Resolve both ends together. For "WR and Z", Z cannot also be the first
  // receiver. Ranking before the team check prevents a different teammate
  // from silently replacing an explicitly selected opponent.
  const [left,right] = slots;
  const directional = decision.kind === 'exchange' && decision.mode !== 'swap';
  const needDirection = () => clarify('Specify the source and receiver with distinct names or labels.',
    '请用不同的姓名或标记分别指明路线来源和接收球员。');
  if (directional && left.length === right.length && left.every(p=>right.includes(p))) return needDirection();
  let pairs = left.flatMap(a=>right.filter(b=>a.id!==b.id).map(b=>[a,b]));
  if (!pairs.length) {
    if (decision.kind === 'inspect') return {actors:[left[0]]};
    return clarify('Choose two different players.', '请选择两名不同的球员。');
  }
  const score = pair => pair.filter(p=>selected.has(p.id)).length;
  const best = Math.max(...pairs.map(score));
  pairs = pairs.filter(pair=>score(pair)===best);
  if (decision.kind === 'exchange') {
    pairs = pairs.filter(([a,b])=>a.side===b.side);
    if (!pairs.length) return clarify('Choose two teammates.', '请在同一攻防方选择两名球员。');
  }
  if (pairs.length === 1) return {actors:pairs[0]};
  const shared = pairs[0].filter(p=>pairs.every(pair=>pair.includes(p)));
  if (shared.length === 2) {
    // The same two IDs in opposite order describe one swap, but a transfer
    // needs an explicit source. Manual multi-selection does not imply order.
    return directional ? needDirection() : {actors:shared};
  }
  const slot = pairs.some(([actor])=>!shared.includes(actor)) ? 0 : 1;
  const candidates = [...new Set(pairs.map(pair=>pair[slot]))].filter(p=>!shared.includes(p));
  return chooseActor(labels[slot],candidates,shared.map(p=>p.id),en);
}
