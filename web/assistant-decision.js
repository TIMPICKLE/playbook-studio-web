import { routeBreak } from './assistant-schema.js';
import { measuredRouteBreak, routeCenterX, routeDepthYards } from './assistant-operations.js';
import { CHECK_SUMMARY_LIMIT, validateTactics } from './play-validator.js';
import { crossingDefenders } from './defense-impact.js';
import { compileFormation, formationCatalog } from './formation-layout.js';
import { isAssignment, isEditIntent, isReadOnlyRequest, recognizeBoardRequest, requestedChanges } from './assistant-language.js';
export { isReadOnlyRequest, recognizeBoardRequest };
import { getPlayLeague, isFlag5Play } from './game-formats.js';
import { routeReport, trialReport } from './assistant-route-report.js';
import { assistantPlayers, defensivePersonnel } from './assistant-edit.js';
import { chooseAssignment } from './route-exchange.js';
import { proposeEdit, proposalTimeline } from './assistant-proposal.js';
import { providerMessages } from './locales/assistant-provider.js';
import { assertPreserved, chooseExchangePair, resolveActors } from './assistant-targets.js';
import { createOperationAliases, nextFormationPrefix } from './operation-bindings.js';

// Choice buttons only submit another fully recognised local instruction.
// The same resolver runs again on the staged board when the coach picks one.
function alignText(name, reset, en) {
  return (en ? (reset ? 'Reset defense ' : 'Add defense ') : (reset ? '重设防守阵型 ' : '添加防守阵型 ')) + name;
}

export function boardExamples({play, selectedPlayerIds = []}, locale, {localOnly=false} = {}) {
  const en = locale === 'en';
  const count = getPlayLeague(play);
  const reset = play.players.some(player => player.side === 'defense');
  const {presets} = formationCatalog({count});
  const front = presets.find(name => name === '3–4') || presets[0];
  const exchange = selectedPlayerIds.length === 2;
  const active = play.routes?.filter(r=>['route','block'].includes(r.kind) && !r.optional) || [];
  const label = play.players.find(p=>selectedPlayerIds.includes(p.id) && active.some(r=>r.playerId===p.id))?.label ||
    play.players.find(p=>p.label==='X' && active.some(r=>r.playerId===p.id))?.label ||
    play.players.find(p=>active.some(r=>r.playerId===p.id) && play.players.filter(q=>q.label===p.label).length===1)?.label;
  const inspect = localOnly && /^[a-z][a-z0-9-]{0,9}$/i.test(label || '');
  return {
    edit:alignText(front, reset, en),
    chooser:en ? (reset ? 'Reset defense' : 'Add defense') : (reset ? '更换防守阵型' : '添加防守阵型'),
    ...(inspect && {route:en?'Show '+label+' route':'查看 '+label+' 的路线',routeLabel:en?'Inspect '+label+' route':'查看 '+label+' 路线'}),
    editLabel:en ? (reset ? 'Change defense' : 'Add defense') : (reset ? '更换防守阵型' : '添加防守阵型'),
    ...(exchange && {route:en ? 'Swap selected routes' : '互换选中两人的路线',routeLabel:en ? 'Swap selected routes' : '互换选中路线'}),
  };
}

function defenseOptions(context, reset) {
  const {play,locale,formations} = context;
  const {presets,saved} = formationCatalog({count:getPlayLeague(play),formations});
  const options = [...presets.map(name=>({name})),...saved];
  const choices = [];
  for (const {name:label,id} of options) {
    const instruction = alignText(label,reset,locale === 'en');
    const match = recognizeBoardRequest(instruction,context);
    if (match?.kind !== 'align' || match.spec.formationId !== id || (!id && match.spec.formation !== label)) continue;
    choices.push({label,instruction,expected:match});
    if (choices.length === 6) break;
  }
  return choices;
}

// Re-resolve against the actual staged play. Never keep IDs from a UI render.
export function planBoardRequest(decision, context) {
  const {play,formations=[],selectedPlayerIds,locale,staged} = context;
  const en = locale === 'en';
  const clarify = (english,chinese) => ({kind:'clarify',message:en ? english : chinese});
  const edit = operation => ({kind:'edit',operations:[operation]});
  if (decision.kind === 'sequence' || decision.trial) {
    const trial = !!decision.trial, steps = [];
    try {
      const plan = compileSteps(decision.trial || decision.items,context,steps);
      // Never carry a write button or a simulated ID into the real thread.
      if (plan.kind!=='edit') return trial ? {kind:'clarify',message:plan.message} : plan;
      if (repeatedSwap(plan.operations)) return clarify('Which exchange should be simulated?', '请指明要试算的那次互换。');
      if (plan.operations.filter(op=>op.kind==='pass').length>1)
        return clarify('This play has one pass. Which receiver and timing should I use?', '这张战术图只能演练一次传球，请确认接球人和传球时间。');
      const proposal = proposeEdit(play,plan.operations,context);
      assertPreserved(decision.preserve,context,proposal);
      // Local commands bypass the model submission gate. Enforce the same
      // final assignments here, including on a purely hypothetical diagram.
      verifySteps(steps,plan.operations,proposal,false,true,context);
      if (!trial) return plan;
      return {kind:'answer',message:trialReport(proposal,{locale,staged,flag:isFlag5Play(play)}),highlights:[]};
    } catch (error) {
      const message = providerMessages[en?'en':'zh-CN'].operationErrors[error.code];
      if (message) return {kind:'clarify',message};
      return clarify('The final play cannot satisfy every step. Check the assignment order and what should stay unchanged.',
        '最终战术无法同时满足这些要求。请核对任务顺序和需要保持不变的内容。');
    }
  }
  if (decision.kind === 'inspect') {
    if (decision.validation) {
      const {issues,pass,unavailable} = context.checks || validateTactics(play,{locale});
      if (unavailable) return clarify('Open an editable play to check it.', '请打开可编辑战术再校验。');
      const title = staged ? (en?'Preview check':'预览战术校验') : (en?'Current play check':'当前战术校验');
      // History is a recap. The interactive report can page through every
      // entry, even on imported diagrams with many missing block targets.
      const lines = ['### '+title,pass?.text,...issues.slice(0,CHECK_SUMMARY_LIMIT).map(row=>'- '+row.text)];
      const rest = issues.length-CHECK_SUMMARY_LIMIT;
      if (rest>0) lines.push(en ? rest+' more in the play check.' : '还有 '+rest+' 项，详见战术校验。');
      if (!issues.length) lines.push(en?'No diagram warnings. Confirm assignments with the team.':'未发现图面异常，请结合本档战术意图确认。');
      const highlights = [...new Set(issues.flatMap(row=>[...row.playerIds,...row.routeIds]))];
      return {kind:'answer',message:lines.filter(Boolean).join('\n'),highlights};
    }
    if (decision.role) {
      const {groups,counts} = defensivePersonnel(assistantPlayers(play,context.roster));
      const names = en ? {dl:'DL',lb:'LB',db:'DB',r:'Rushers',total:'Defenders',unclassified:'Role unknown'} :
        {dl:'锋线',lb:'线卫',db:'防守后卫',r:'冲传手',total:'防守球员',unclassified:'位置待确认'};
      const title = staged ? (en ? 'Pending preview' : '待应用预览') : (en ? 'Current diagram' : '当前战术');
      if (decision.role === 'r') {
        const crossings = crossingDefenders(play);
        const ids = [...new Set([...groups.r, ...crossings])];
        const labels = list => list.map(id => play.players.find(p => p.id === id).label.replace(/[\r\n|*]/g,' ').trim()).join(en ? ', ' : '、');
        const rows = ['### '+title];
        if (counts.r) rows.push('**'+(en ? 'Marked rushers ' + counts.r : '标注冲传手 '+counts.r+' 人')+'** · '+labels(groups.r));
        if (crossings.length) {
          rows.push('**'+(en ? 'Possible rushers '+crossings.length : '疑似冲传 '+crossings.length+' 人')+'** · '+labels(crossings));
          rows.push(en ? 'Their primary paths cross the line into the offensive backfield. Confirm the assignments.'
            : '这些球员的主路线越过争球线进入进攻后场，请确认实际职责。');
        }
        if (!ids.length) rows.push(en ? 'No marked rushers or primary paths crossing into the offensive backfield. Rush assignments are unknown.'
          : '没有冲传手标记或进入进攻后场的越线主路线，暂时无法确定冲传人数。');
        return {kind:'answer',message:rows.join('\n'),playerIds:ids,highlights:ids};
      }
      const order = [...new Set([decision.role,...Object.keys(names).filter(k=>counts[k])])];
      const rows = order.map(k=>names[k]+' '+counts[k]+(en ? '' : ' 人'));
      if (counts.unclassified && decision.role!=='total') rows[0] = (en ? 'Identified ' : '已识别') + rows[0];
      const ids = groups[decision.role] || Object.values(groups).flat();
      return {kind:'answer',message:'### '+title+'\n**'+rows[0]+'**\n'+rows.slice(1).join(' · '),playerIds:ids,highlights:ids};
    }
    const {actors:subjects,clarification} = resolveActors(decision,context);
    if (clarification) return clarification;
    return routeReport(play,[...new Set(subjects)],{locale,flag:isFlag5Play(play),staged});
  }
  if (decision.kind === 'pass' || decision.kind === 'motion') {
    if (decision.ambiguousTime)
      return clarify('Separate the receiver label and time, e.g. “Pass to Y, release at 10 s, arrive at 12 s”.',
        '球员标记和时间可能混淆，请用逗号分开，例如「传给 Y，10 秒出手、12 秒到达」。');
    const {actors,clarification} = resolveActors(decision,context);
    if (clarification) return clarification;
    const playerId = actors[0].id;
    if (decision.kind === 'motion') {
      const motions = play.routes.filter(r=>r.playerId===playerId && r.kind==='motion' && !r.optional);
      if (decision.toward==='left' ? actors[0].x===0 : actors[0].x===100)
        return clarify('Move the player in from the sideline or change direction.', '球员已在边线，请先向场内移动或更换预动方向。');
      if (motions.length>1) return clarify('Which pre-snap motion should change?', '这名球员有多条预动，请先确认要调整哪一条。');
      return edit({kind:'motion',playerId,type:decision.type,toward:decision.toward});
    }
    const holder = play.players.find(p=>p.id===play.ball.holderId);
    if (!holder || holder.id===playerId || holder.side!==actors[0].side ||
        (decision.passer && holder.label.toLowerCase()!==decision.passer.toLowerCase()))
      return clarify('Check the ball carrier and choose a different teammate to receive the pass.', '请核对持球人，并指定另一名队友接球。');
    const throwAt = decision.throwAt ?? play.ball.passAt, arriveAt = decision.arriveAt ?? play.ball.arriveAt;
    if (throwAt>10 || arriveAt<.1 || arriveAt>15 || arriveAt<=throwAt)
      return clarify('Use a release at 0–10 seconds and a later arrival at 0.1–15 seconds.', '请在 0 至 10 秒出手，到达时间应晚于出手且在 0.1 至 15 秒内。');
    return edit({kind:'pass',receiverId:playerId,throwAt,arriveAt});
  }
  if (decision.kind === 'zone') {
    const {actors,clarification} = resolveActors(decision,context);
    if (clarification) return clarification;
    if (!decision.preset) return clarify('Which part of the deep field, a half or a third?', '深区按半场还是三分之一区域布置？');
    const playerId = actors[0].id;
    const active = play.routes.filter(r=>r.playerId===playerId && !r.optional && ['route','block'].includes(r.kind));
    if (active.length>1) return clarify('Which assignment should the zone replace?', '这名球员有多个任务。请指明要替换的那一条。');
    return edit({kind:'zone',playerId,preset:decision.preset,side:decision.side});
  }
  if (decision.kind === 'route') {
    const recent = context.previous?.at(-1);
    const previous = !decision.labels && Array.isArray(recent?.routeIds) && recent.playerIds?.length;
    if (previous && (recent.playerIds.length!==1 || recent.routeIds.length!==1 ||
        recent.status && !['pending','applied','redone'].includes(recent.status) ||
        !play.routes.some(route=>route.id===recent.routeIds[0] && route.playerId===recent.playerIds[0] &&
          !route.optional && ['route','block'].includes(route.kind))))
      return clarify('Which current route? Specify one player and a depth.', '请指明当前的球员和路线深度，例如「把 Y 改成 12 码 Post」。');
    const {actors,clarification} = resolveActors(decision,context,previous ? recent.playerIds : selectedPlayerIds);
    if (clarification) return clarification;
    const [player] = actors;
    if (!player) return clarify('Which player should run the route?', '这条路线由谁跑？请选中一名球员，或直接说出球员标记。');
    const playerId = player.id;
    const active = play.routes.filter(r=>r.playerId===playerId && !r.optional && ['route','block'].includes(r.kind));
    if (active.length>1) return clarify('Specify the route by direction and depth.', '这名球员有多个任务，请用方向和深度指明路线。');
    const depthYards = decision.depthYards ?? active[0]?.intent?.depthYards;
    if (!depthYards || depthYards>40)
      return clarify('Specify a route depth up to 40 yards.', '请补充路线深度，例如「把 Y 改成 12 码 Post」。');
    const route = {kind:'route',playerId,concept:decision.concept,depthYards};
    if (decision.delay == null) return edit(route);
    let first;
    try { first = proposeEdit(play,[route],context).play.routes.find(r=>r.playerId===playerId && !r.optional && r.kind==='route'); }
    catch (error) {
      const message = providerMessages[en?'en':'zh-CN'].operationErrors[error.code];
      if (message) return {kind:'clarify',message};
      throw error;
    }
    const motion = play.routes.find(r=>r.playerId===playerId && !r.optional && r.kind==='motion');
    const release = motion ? motion.delay+motion.duration : 0;
    const requested = Math.round((first.delay+decision.delay)*1000)/1000;
    const delay = Math.abs(requested-release)<1e-9 ? release : requested;
    if (delay>10 || delay<release)
      return clarify('Choose a start after pre-snap motion and within ten seconds.', '请让路线在预动完成后启动，且启动时间在 0 至 10 秒之间。');
    return {kind:'edit',operations:[route,{kind:'timing',playerId,delay,duration:first.duration}]};
  }
  if (decision.kind === 'playback') return {kind:'editor',actions:[decision.action]};
  if (decision.kind === 'chooseDefense') {
    const reset = play.players.some(p=>p.side==='defense');
    const message = reset ? clarify('Choose a new front to preview. Replacing the current defense removes its routes.',
      '想试哪种防守？可以先看预览，应用后会替换原防守及其路线。')
      : clarify('Pick a front or describe the alignment in your own words.', '想试哪种防守？也可以直接描述人数和站位。');
    return {...message,choices:defenseOptions({play,locale,formations}, reset),frontPrompt:alignText('',reset,en)};
  }
  if (decision.kind === 'ambiguousFormation')
    return clarify('More than one formation matches. Choose the intended one under Add objects.', '有多个同名阵型，请在「添加对象」中选择要用的阵型。');
  if (decision.kind === 'align') {
    const count = getPlayLeague(play);
    try { compileFormation(decision.spec, {count,formations}); }
    catch {
      const examples = formationCatalog({count}).presets.slice(0,2).join(' / ');
      return {...clarify('Check the alignment for ' + count + ' defenders. Try ' + examples + ' or specify each group.',
        '当前是 ' + count + ' 人制，请核对各组人数。可以用 ' + examples + '，或分别说明三组人数。'),
        choices:defenseOptions({play,locale,formations},play.players.some(p=>p.side==='defense')),
        frontPrompt:alignText('',play.players.some(p=>p.side==='defense'),en)};
    }
    if (decision.mode === 'add' && play.players.some(p=>p.side==='defense')) {
      const label = decision.name;
      const result = clarify('There are already defenders. Preview a reset to ' + label + '? Their routes would be removed.',
        '图上已有防守球员。要换成 ' + label + ' 吗？替换会清除原防守球员的路线。');
      result.choices = [{label:en ? 'Preview replacement' : '预览替换效果',instruction:alignText(label,true,en),expected:{...decision,mode:'reset'}}];
      return result;
    }
    return edit({kind:'defense_formation',mode:decision.mode,...decision.spec});
  }
  if (decision.kind === 'exchange') {
    const recent = context.previous?.at(-1);
    const hasPair = recent?.playerIds?.length === 2 && Array.isArray(recent.routeIds) &&
      (recent.kind === 'answer' && !recent.status || ['pending','applied','redone'].includes(recent.status));
    const fromReport = !decision.labels && decision.reference !== 'selected' && hasPair &&
      (decision.reference === 'previous' || !selectedPlayerIds?.length && !!recent.routeIds.length);
    if (fromReport && recent.routeIds.some(id=>!play.routes.some(r=>r.id===id && recent.playerIds.includes(r.playerId))))
      return clarify('These assignments have changed. Select the two players again.', '之前的路线已变化，请重新选中两名球员或直接说出标记。');
    const {actors:[player,other]=[],clarification} = resolveActors(decision,context,fromReport ? recent.playerIds :
      decision.reference === 'previous' && recent?.playerIds?.length ? [] : selectedPlayerIds);
    if (clarification) return clarification;
    if (!player || !other || player === other) return chooseExchangePair(context);
    if (player.side !== other.side) return clarify('Choose two teammates.', '请在同一攻防方选择两名球员。');
    const active = p => play.routes.filter(r=>r.playerId === p.id && !r.optional && ['route','block'].includes(r.kind));
    const a = active(player), b = active(other);
    const suffix = !decision.geometry ? '' : decision.geometry==='relative'
      ? (en ? ', translate without mirroring' : '，按原方向平移') : (en ? ', keep landmarks' : '，保留原落点');
    const swap = (en ? 'Swap ' + player.label + ' and ' + other.label + ' routes' : '互换 ' + player.label + ' 和 ' + other.label + ' 的路线') + suffix;
    if (!a.length || !b.length && decision.mode === 'swap') {
      const missing = !a.length && !b.length ? player.label + ' / ' + other.label : !a.length ? player.label : other.label;
      const message = clarify('No primary route or block for ' + missing + '. Draw an assignment or choose another player.',
        missing + ' 还没有主路线或阻挡任务。可以先画路线，或选择其他球员。');
      if (decision.mode === 'swap' && a.length + b.length === 1 && player.label!==other.label) {
        const [source,dest] = a.length ? [player,other] : [other,player];
        message.choices = ['copy','move'].map(mode => {
          const verb = en ? (mode === 'copy' ? 'Copy' : 'Move') : (mode === 'copy' ? '复制' : '转移');
          const instruction = (en ? verb + ' ' + source.label + '’s route to ' + dest.label : '把 ' + source.label + ' 的路线' + verb + '给 ' + dest.label) + suffix;
          return {label:verb + ' ' + source.label + ' → ' + dest.label, instruction,resolvedIds:[source.id,dest.id]};
        }).filter(({instruction}) => recognizeBoardRequest(instruction,{play})?.kind === 'exchange');
      }
      return message;
    }
    if (decision.mode !== 'swap' && b.length) {
      const message = clarify(other.label + ' already has an assignment. Would you like to swap both instead?',
        other.label + ' 已经有任务。要保留两条路线并互换吗？');
      if (recognizeBoardRequest(swap,{play})?.kind === 'exchange')
        message.choices = [{label:en ? 'Preview swap' : '预览互换',instruction:swap,resolvedIds:[player.id,other.id]}];
      return message;
    }
    const operation = {kind:'route_exchange',mode:decision.mode,playerId:player.id,otherPlayerId:other.id,...(decision.geometry && {geometry:decision.geometry})};
    if (a.length > 1 || b.length > 1 || context.routeChoice) {
      // Name both actors when the clarification itself will be the next turn.
      // The selected route fingerprint still binds their IDs and geometry.
      const instruction = !decision.labels && recognizeBoardRequest(swap,{play})?.kind==='exchange'
        ? swap : context.prompt || (en ? 'Swap selected routes' : '互换选中两人的路线') + suffix;
      return chooseAssignment(operation,a,b,{play,player,other,en,instruction,choice:context.routeChoice});
    }
    return edit(operation);
  }
  throw Error('Unknown local decision.');
}

// A legacy 4–3 overlay is eleven-a-side. It must never silently turn a
// small-sided request into a tackle comparison, even through opponents_set.
function checkSize(instruction, play, proposal) {
  const count = getPlayLeague(play);
  for (const effect of proposal?.effects || []) {
    if (!effect.formation || effect.count === count) continue;
    const size = effect.count;
    const explicit = new RegExp('(?:^|[^0-9])' + size + '\\s*(?:人|名|位|[- ]?(?:players?|defenders?|man|a[- ]side|on[- ]' + size + ')\\b|v' + size + '\\b)', 'i');
    const chinese = {5:'五',6:'六',7:'七',8:'八',9:'九',11:'十一',12:'十二'}[size];
    const requested = instruction.normalize('NFKC');
    if (!explicit.test(requested) && !new RegExp('(?:^|[^十])' + chinese + '\\s*(?:人|名|位)').test(requested))
      throw Error('Keep the current ' + count + '-player format. Use the matching formation catalog or ask before changing team size.');
  }
}


function motionEnd(play,playerId) {
  const motion = play.routes.find(r=>r.playerId===playerId && !r.optional && r.kind==='motion');
  return motion ? motion.delay+motion.duration : 0;
}

function assignmentStep(item,operation,play,owner=operation.playerId) {
  const actors = [operation.playerId,operation.otherPlayerId,operation.receiverId].filter(Boolean);
  return {item,operation,play,actors,...(operation.kind==='timing' && {release:motionEnd(play,owner)})};
}

// Keep the evolving diagram and its discourse focus together. Scratch IDs
// may be used to plan the next step, never to execute the finished group.
function compileSteps(items, context, steps = [], prefix) {
  const operations = [], slots = new Map();
  let {play,previous} = context;
  for (const [index,item] of items.entries()) {
    const plan = planBoardRequest(item,{...context,play,previous});
    if (plan.kind !== 'edit') return plan;
    // A motion may temporarily put the old path outside the field. When
    // this same player immediately receives an explicit new concept, plan
    // both together. Resolve timing in the following turn from the new anchor.
    let intermediate = plan.operations;
    const next = items[index+1];
    if (item.kind==='motion' && next?.kind==='route' && next.labels && next.depthYards) {
      const follow = planBoardRequest({...next,delay:undefined},{...context,play,previous});
      if (follow.kind==='edit' && follow.operations[0].playerId===plan.operations[0].playerId)
        intermediate = [...plan.operations,follow.operations[0]];
    }
    const result = next ? proposeEdit(play,intermediate,context) : null;
    for (const raw of plan.operations) {
      const operation = {...raw};
      for (const field of ['playerId','otherPlayerId','receiverId']) {
        const slot = slots.get(operation[field]);
        if (!slot) continue;
        prefix ??= nextFormationPrefix(new Set(createOperationAliases(context.play).keys()),'defense');
        slot.source.as = prefix;
        operation[field] = '$' + prefix + '.' + slot.number;
      }
      steps.push(assignmentStep(item,operation,play,raw.playerId));
      operations.push(operation);
    }
    if (result) {
      if (item.kind === 'align') {
        const source = operations.at(-1);
        result.effects[0].createdPlayerIds.forEach((id,i)=>slots.set(id,{source,number:i+1}));
      }
      play = result.play;
      const playerIds = [...new Set(result.effects.flatMap(effect=>effect.playerIds))];
      const routeIds = [...new Set(result.effects.flatMap(effect=>effect.routes.map(route=>route.id)))];
      previous = [{kind:'edit',status:'pending',playerIds,routeIds}];
    }
  }
  return {kind:'edit',operations};
}

function repeatedSwap(operations) {
  let recent = [];
  for (const op of operations) {
    if (!['route','route_exchange','block','route_update','remove_route'].includes(op.kind)) continue;
    const [a,b] = [op.playerId,op.otherPlayerId];
    const swap = op.kind==='route_exchange' && op.mode==='swap';
    const samePair = pair=>pair.has(a) && pair.has(b);
    // Intervening assignments can change a prior swap's meaning. Independent
    // route slots on the same pair are also legitimate separate requests.
    recent = recent.filter(pair=>!pair.has(a) && !pair.has(b) || swap && samePair(pair));
    if (!swap) continue;
    const slots = new Map([[a,op.routeId],[b,op.otherRouteId]]);
    if (recent.some(pair=>samePair(pair) &&
        [a,b].every(id=>!pair.get(id) || !slots.get(id) || pair.get(id)===slots.get(id)))) return true;
    recent.push(slots);
  }
  return false;
}

export function recognizeBoardCommand(instruction, context) {
  if (!context?.play || typeof instruction !== 'string' || instruction.length > 2000) return null;
  const single = recognizeBoardRequest(instruction,context);
  if (single) return single;
  const {decisions,complete,forbidden,preserve,trial,needsModel} = requestedChanges(instruction,context);
  if (needsModel || !complete || !decisions.length || !decisions.every(isEditIntent)) return null;
  if (forbidden?.length) return null;
  if (trial) return {kind:'inspect',trial:decisions,preserve};
  if (isReadOnlyRequest(instruction)) return null;
  if (decisions.length === 1 && !preserve?.length) return decisions[0];
  if (decisions.filter(d=>d.kind==='align').length>1) return null;
  const steps = [];
  try {
    const plan = compileSteps(decisions,context,steps);
    if (plan.kind!=='edit') return null;
    if (preserve?.length) assertPreserved(preserve,context,proposeEdit(context.play,plan.operations,context));
  } catch { return null; }
  // Repeating a swap can be a correction or an instruction to undo it.
  if (repeatedSwap(steps.map(step=>step.operation))) return null;
  return decisions.length===1 ? decisions[0] : {kind:'sequence',items:decisions};
}

function verifyAlignment(decision, wanted, context, proposal, partial) {
  const target = compileFormation(decision.spec,{count:getPlayLeague(context.play), formations:context.formations});
  const alignments = proposal?.effects.filter(effect => effect.formation && effect.side === 'defense') || [];
  if (partial && proposal && !alignments.length) return -1;
  const actual = alignments.at(-1);
  const same = alignments.length === 1 && (target.groups
    ? JSON.stringify(target.groups) === JSON.stringify(actual.groups)
    : actual.formation === target.name && actual.source === target.source &&
      (!decision.spec.formationId || actual.formationId === decision.spec.formationId));
  if (!same || actual.mode !== wanted.mode || proposal.play.players.filter(p=>p.side==='defense').length !== target.players.length)
    throw Error('Preview the requested ' + target.name + ' defense using defense_formation with mode ' + wanted.mode + '. Do not substitute a default opponent.');
  return actual.index;
}

function matchesAssignment(step, op, complete) {
  const {operation:wanted,play} = step;
  // The model may choose the wording and placement, not replace existing
  // notes or bundle unrelated metadata into a play update.
  if (wanted.kind==='annotate') return ['annotate','annotation_add'].includes(op.kind) ||
    op.kind==='play_update' && Object.keys(op.patch).length===1 && !!op.patch.notes?.trim() &&
    op.patch.notes!==play.notes && op.patch.notes.includes(play.notes || '');
  if (op.kind!==wanted.kind) return false;
  if (op.kind==='motion') return op.playerId===wanted.playerId && op.type===wanted.type && op.toward===wanted.toward &&
    (!op.routeId || play.routes.some(r=>r.id===op.routeId && r.playerId===op.playerId && r.kind==='motion' && !r.optional));
  if (op.kind==='pass') return op.receiverId===wanted.receiverId &&
    (!complete && step.item?.throwAt==null || op.throwAt===wanted.throwAt) &&
    (!complete && step.item?.arriveAt==null || op.arriveAt===wanted.arriveAt);
  if (op.kind==='zone') return op.playerId===wanted.playerId && op.side===wanted.side && op.preset===wanted.preset;
  const primary = (playerId,routeId) => {
    if (!routeId) return true;
    const paths = play.routes.filter(r=>r.playerId===playerId && !r.optional && ['route','block'].includes(r.kind));
    return paths.length===1 && paths[0].id===routeId;
  };
  if (!primary(op.playerId,op.routeId)) return false;
  if (op.kind==='route') return op.playerId===wanted.playerId && op.concept===wanted.concept && op.depthYards===wanted.depthYards;
  if (op.kind==='timing') return op.playerId===wanted.playerId && Math.abs(op.delay-wanted.delay)<1e-9 && Math.abs(op.duration-wanted.duration)<1e-9;
  return op.kind==='route_exchange' && op.mode===wanted.mode &&
    (op.playerId===wanted.playerId && op.otherPlayerId===wanted.otherPlayerId ||
      op.mode==='swap' && op.playerId===wanted.otherPlayerId && op.otherPlayerId===wanted.playerId) &&
    (!(complete || wanted.geometry) || op.geometry===wanted.geometry) && primary(op.otherPlayerId,op.otherRouteId);
}

// A new formation may supply a new player. Renaming a different existing
// marker must not make it satisfy an unambiguous name on the starting board.
function keepsNamedActors(item,operation,context,final) {
  if (!item.labels) return true;
  const {actors} = resolveActors(item,context);
  if (!actors) return true;
  const key = label=>label.normalize('NFKC').trim().toLowerCase();
  return actors.every((actor,i)=>{
    const name = key(item.labels[i]);
    if (key(actor.label)!==name) return true;
    const id = i ? operation.otherPlayerId : operation.playerId || operation.receiverId;
    if (actor.id!==id) return !context.play.players.some(p=>p.id===id);
    const current = final.players.find(p=>p.id===id);
    return !current || key(current.label)===name || !final.players.some(p=>key(p.label)===name);
  });
}

// A coach may describe one prerequisite in free text, then give an exact
// command. Resolve the exact parts in the actual before-state of each
// candidate operation. For example, H might acquire a route or a previously
// occupied destination may be cleared by a model-planned step.
function bindOpenSteps(items,context,operations,proposal) {
  const timeline = proposalTimeline(context.play,operations,context);
  const steps = [], used = new Set();
  let previous = context.previous;
  for (const item of items) {
    if (item.kind==='align') {
      steps.push({item,operation:{kind:'defense_formation',mode:item.mode,...item.spec},actors:[]});
      previous = [];
      continue;
    }
    const kind = item.kind==='exchange' ? 'route_exchange' : item.kind;
    let found = false;
    for (const [i,{play,operation:actual}] of timeline.entries()) {
      if (actual.kind!==kind || used.has(i)) continue;
      if (item.presets && !item.presets.includes(actual.preset)) continue;
      // An open request can specify just one endpoint. Validate the proposed
      // complementary time, even if the old release/arrival no longer fits.
      const intent = item.kind==='pass' ? {throwAt:actual.throwAt,arriveAt:actual.arriveAt,...item}
        : item.presets ? {...item,preset:actual.preset} : item;
      const plan = planBoardRequest(intent,{...context,play,previous});
      if (plan.kind!=='edit' || !matchesAssignment({item,operation:plan.operations[0],play},actual,false)) continue;
      if (!keepsNamedActors(item,plan.operations[0],context,proposal.play)) continue;
      used.add(i);
      for (const [j,operation] of plan.operations.entries()) {
        steps.push({...assignmentStep(item,operation,play),...(!j && {at:i}),
          ...(operation.kind==='route_exchange' && {after:timeline[i+1]?.play || proposal.play})});
      }
      const {playerIds,routes} = proposal.effects[i];
      previous = [{kind:'edit',status:'pending',playerIds,routeIds:routes.map(r=>r.id)}];
      found = true;
      break;
    }
    if (!found) {
      // No candidate yet. A partial trial can grow, but cannot count as a
      // complete simulation or a submittable group. Expose no scratch IDs.
      const {labels,mode,preset,presets,side,selector,concept,depthYards,type,toward,throwAt,arriveAt} = item;
      steps.push({item,operation:{kind,labels,mode,preset,presets,side,selector,concept,depthYards,type,toward,throwAt,arriveAt},actors:[],at:-1});
      previous = [];
    }
  }
  return {steps,operations:timeline.map(entry=>entry.operation)};
}

// An exchange can reuse both slot IDs. Check each surviving assignment, not
// just the presence of a swap in the middle of the operation list. Motion,
// alignment and timing can legitimately move or retime a transferred path.
function verifyExchange(step,index,later,operations,proposal) {
  for (const actor of step.actors) {
    if (later.some(next=>reassigns(next.operation,actor))) continue;
    const primary = play=>play.routes.filter(r=>r.playerId===actor && !r.optional && ['route','block'].includes(r.kind));
    const expected = primary(step.after), actual = primary(proposal.play);
    const replaced = operations.some((op,i)=>i>index && expected.some(route=>
      proposal.effects[i].routeIds.includes(route.id) &&
      (['route','block','zone','route_exchange'].includes(op.kind) ||
        op.kind==='route_update' && op.routeId===route.id && (op.patch.points || op.patch.blockTargets))));
    if (replaced || expected.length!==actual.length || expected.some(r=>!actual.some(a=>a.id===r.id && a.kind===r.kind)))
      throw Error('The requested route exchange was overwritten. Keep both assignments unless a later step explicitly changes them.');
  }
}

function reassigns(op,actor) {
  if (op.kind==='route_exchange') return op.otherPlayerId===actor || (op.mode!=='copy' && op.playerId===actor);
  return ['route','zone'].includes(op.kind) && op.playerId===actor;
}

function checkFinalAssignment(step,proposal,index) {
  const {play,effects} = proposal;
  const {item} = step;
  const [id] = effects[index].playerIds;
  if (item.kind==='pass') {
    const {holderId,receiverId,passAt,arriveAt} = play.ball;
    const holder = play.players.find(p=>p.id===holderId);
    if (receiverId!==id || !holder || holder.id===id || holderId!==step.play.ball.holderId ||
        holder.side!==play.players.find(p=>p.id===id)?.side ||
        (item.passer && holder.label.toLowerCase()!==item.passer.toLowerCase()) ||
        (item.throwAt!=null && item.throwAt!==passAt) || (item.arriveAt!=null && item.arriveAt!==arriveAt))
      throw Error('The final play changed the requested receiver or pass timing. Rebuild the preview.');
    return;
  }
  const motions = play.routes.filter(r=>r.playerId===id && !r.optional && r.kind==='motion');
  const motion = motions[0];
  if (motions.length!==1 || (motion.points.at(-1).x-motion.points[0].x)*(item.toward==='left'?-1:1)<=0 ||
      effects.slice(index+1).some(e=>e.kind==='motion' && e.playerIds.includes(id)))
    throw Error('The requested motion was overwritten or cannot move in the specified direction.');
}

// The zone and its actual owner must survive. A superseded ellipse, an
// orphaned drawing and a newly created defender with the same label do not
// satisfy the original assignment.
function verifyFinalZone(step,index,proposal,operations) {
  const {play,effects} = proposal;
  const [owner] = effects[index].playerIds, [planned] = effects[index].zones;
  const zone = play.zones.find(z=>z.id===planned.id);
  const route = play.routes.find(r=>r.id===zone?.coverageRouteId);
  if (!route || route.playerId!==owner || route.optional || route.kind!=='route' ||
      ['x','y','rx','ry'].some(field=>zone[field]!==planned[field]) ||
      operations.some((op,i)=>i>index && op.kind==='zone' && effects[i].playerIds.includes(owner) &&
        (op.preset!==step.operation.preset || op.side!==step.operation.side)))
    throw Error('The requested coverage was removed or changed. Assign the zone to the final defender after changing the formation.');
}

// For free-form plans an editor action may have changed a previously
// accepted concept. Check the actual final landmark, side and snap timing.
// An explicit later exchange or new assignment supersedes that request.
function verifyFinalRoute(step,index,proposal) {
  const {play,effects} = proposal, [actor] = effects[index].playerIds;
  const expected = step.operation, id = effects[index].routes.find(r=>r.kind==='route' && r.playerId===actor)?.id;
  const route = play.routes.find(r=>r.playerId===actor && r.id===id && !r.optional && r.kind==='route');
  if (!route || route.intent?.concept!==expected.concept)
    throw Error('The final play no longer has the requested primary route.');
  const start = route.points[0], end = route.points.at(-1);
  const landmark = expected.concept==='slant' ? end : route.points[1];
  const side = measuredRouteBreak(start.x,end.x,routeCenterX(play.players));
  const motion = play.routes.find(r=>r.playerId===actor && r.kind==='motion' && !r.optional);
  const anchor = motion?.points.at(-1);
  if (anchor && (Math.hypot(anchor.x-start.x,anchor.y-start.y)>.01 || route.delay+1e-9<motion.delay+motion.duration))
    throw Error('Start the route at the end of the requested motion.');
  if (expected.concept!=='screen' && (Math.abs(routeDepthYards(landmark.y)-effects[index].depthYards)>.0051 ||
      (side!=='left' && side!=='right' && side!==routeBreak(expected))))
    throw Error('The final break or depth changed. Check the route after motion and movement.');
}

function verifySteps(steps, operations, proposal, partial, closed, context) {
  const matched = new Set(), last = new Map();
  const remaining = [];
  for (const step of steps) {
    const index = step.item.kind === 'align'
      ? verifyAlignment(step.item,step.operation,context,proposal,partial)
      : step.at ?? operations.findIndex((op,i)=>!matched.has(i) && matchesAssignment(step,op,closed));
    if (index<0 && !partial && step.item.kind==='pass')
      throw Error('Check the requested receiver, throw and arrival time on the final play.');
    if (index<0 && !partial && step.item.kind==='motion')
      throw Error('Include the requested motion for the correct player, direction and type.');
    if (index<0 && !partial && step.item.kind==='zone')
      throw Error('Assign the requested zone and field side to the specified defender. Use the formation bindings for a new player.');
    if (index<0 && !partial && step.item.kind==='note')
      throw Error('Include the requested note without replacing existing notes or other play details.');
    if (index<0 && !partial) throw Error(step.item.kind==='exchange'
      ? 'Use one route_exchange for both resolved players. Do not replace or move the markers.'
      : 'Check the requested player, route concept, depth and timing, then submit the entire group.');
    for (const id of step.actors) {
      // Independent pairs commute. A missing predecessor or reversed action
      // on a shared player gives a different play and cannot be accepted.
      if (index>=0 && last.has(id) && (last.get(id)<0 || index<=last.get(id)))
        throw Error('Preview dependent route assignments in the order requested by the coach.');
      last.set(id,index);
    }
    if (index>=0 && proposal && step.after) verifyExchange(step,index,steps.slice(steps.indexOf(step)+1),operations,proposal);
    if (index>=0 && proposal && ['route','timing','zone'].includes(step.operation.kind)) {
      const later = steps.slice(steps.indexOf(step)+1).filter(next=>next.actors.includes(step.operation.playerId));
      const reassigned = later.some(next=>reassigns(next.operation,step.operation.playerId));
      if (!reassigned) {
        if (step.operation.kind==='zone') verifyFinalZone(step,index,proposal,operations);
        else if (step.operation.kind==='route') verifyFinalRoute(step,index,proposal);
        else if (!later.some(next=>next.operation.kind==='timing')) {
          const [actor] = proposal.effects[index].playerIds;
          const route = proposal.play.routes.find(r=>r.playerId===actor && !r.optional && r.kind==='route');
          // A subsequent motion shifts the clock but preserves extra wait.
          const shift = later.some(next=>next.operation.kind==='motion') ? motionEnd(proposal.play,actor)-step.release : 0;
          if (!route || Math.abs(route.delay-(step.operation.delay+shift))>1e-9 || Math.abs(route.duration-step.operation.duration)>1e-9)
            throw Error('The final route timing changed. Restore the requested start and duration.');
        }
      }
    }
    if (index>=0 && proposal && ['pass','motion'].includes(step.item.kind)) {
      // A later operation can overwrite the same player or ball. A valid
      // intermediate match cannot establish that the final play is correct.
      checkFinalAssignment(step,proposal,index);
    }
    if (index>=0) matched.add(index);
    else remaining.push(step.operation);
  }
  if (closed && operations.length > steps.length)
    throw Error('Only preview the requested operations: ' + steps.map(step=>step.item.name || step.operation.kind).join(', ') + '.');
  if (closed && matched.size!==operations.length)
    throw Error('Preview only the requested route_exchange, formation and route changes. Check both actors.');
  return remaining;
}

// Partial tool calls can grow a plan. Submission checks all recognized clauses
// and a closed request cannot silently carry extra operations.
export function assertRequestedEdit(input, operations, proposal, {partial=false} = {}) {
  const play = input.board.play || input.board;
  const data = input.designDraft ? undefined : input.editor?.data;
  const context = {play,formations:data?.formations,roster:data?.roster,depthChart:data?.depthChart,selectedPlayerIds:input.board.selectedPlayerIds,
    previous:input.previous,locale:input.locale};
  const instruction = String(input.instruction || '');
  if (repeatedSwap(operations))
    throw Error('This group swaps the same pair twice. Ask whether to undo the previous swap or preview a new one.');
  checkSize(instruction, play, proposal);
  const {decisions, complete, forbidden=[], preserve, notes=0, missingRunner} = requestedChanges(instruction, context);
  if (!partial && isReadOnlyRequest(instruction))
    throw Error('Read-only request. Use the current evidence to submit answer or clarify, never a change.');
  if (missingRunner) throw Error('The previous motion is not in focus. Ask the coach which player should run the route.');
  if (!partial && complete && decisions.length === 1 && ['chooseDefense','ambiguousFormation'].includes(decisions[0].kind))
    throw Error('Ask the coach to choose a defensive alignment before submitting changes.');
  assertPreserved(preserve,context,proposal);
  for (const decision of forbidden) {
    if (decision.kind==='align') {
      const target = compileFormation(decision.spec,{count:getPlayLeague(play),formations:context.formations});
      if (proposal?.effects.some(effect=>effect.side==='defense' && (effect.formation===target.name ||
          target.groups && JSON.stringify(target.groups)===JSON.stringify(effect.groups))))
        throw Error('This formation was explicitly excluded by the coach.');
    } else if (isAssignment(decision)) {
      // A receiver can also be assigned by an editor ball patch. Check the
      // final outcome even if no semantic pass operation was supplied.
      const final = proposal?.play.ball;
      const excludedPass = decision.kind==='pass' && final?.receiverId && final.receiverId!==play.ball.receiverId &&
        (decision.throwAt==null || decision.throwAt===final.passAt) &&
        (decision.arriveAt==null || decision.arriveAt===final.arriveAt) &&
        resolveActors(decision,context).actors?.some(actor=>actor.id===final.receiverId);
      if (excludedPass || proposal && bindOpenSteps([decision],context,operations,proposal).steps[0]?.at>=0)
        throw Error('This assignment was explicitly excluded by the coach.');
    }
  }
  const edits = decisions.filter(isEditIntent);
  if (!edits.length && !(complete && notes)) return;
  const closed = complete && edits.length === decisions.length;
  if (!closed && proposal) {
    const bound = bindOpenSteps(edits,context,operations,proposal);
    return verifySteps(bound.steps,bound.operations,proposal,partial,false,context);
  }
  const steps = [];
  const source = proposal?.effects.find(effect=>effect.formation && effect.side==='defense');
  const plan = compileSteps(edits,context,steps,source && operations[source.index]?.as);
  if (plan.kind==='clarify') throw Error(plan.message);
  if (closed) for (let i=0; i<notes; i++) steps.push(assignmentStep({kind:'note'},{kind:'annotate'},play));
  return verifySteps(steps,operations,proposal,partial && !!proposal && (!closed || steps.length>1),
    closed && plan.kind==='edit',context);
}
