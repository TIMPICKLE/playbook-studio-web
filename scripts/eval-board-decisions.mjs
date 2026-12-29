import { isDeepStrictEqual as equal } from 'node:util';
import { boardAssistantInput } from '../web/assistant-provider.js';
import { stageEdit } from '../web/assistant-draft.js';
import { createBoardTools } from '../web/assistant-tools.js';
import { validateBoardReply } from '../web/assistant-harness.js';
import { planBoardRequest, recognizeBoardCommand } from '../web/assistant-decision.js';
import { parseBoardOperations } from '../web/assistant-schema.js';
import { activePassRoute, animatedBall, formationPlayers } from '../web/model.js';
import { validateTactics } from '../web/play-validator.js';

// Only saved-template cases need a workspace. All IDs and personal data are
// synthetic, and model requests never receive expected results or tool scripts.
export function evaluationEditor(play, setup) {
  if (!['saved','duplicate-saved'].includes(setup)) return;
  const players = formationPlayers('3–4',11,'defense').map((player,i) =>
    ({...player,id:'template-slot-'+i,name:'Private '+i}));
  players[1].x = 48;
  const template = {id:'blue',name:'蓝线',book:'defense',league:11,players};
  const formations = [template];
  if (setup === 'duplicate-saved') formations.push({...template,id:'other-blue'});
  return {data:{
    team:{name:'Evaluation',subtitle:'',accent:'#102030'},
    settings:{league:11,fieldTheme:'dark',showGrid:true,showNames:false},
    plays:[play],roster:[],depthChart:{groups:[]},formations,
  }};
}

// A deterministic protocol exercise. Execute real read/resolve/preview tools
// with a supplied plan. Check negative controls through the same submission gate
// as the model. Never let an unresolved marker masquerade as a policy rejection.
async function previewPlan(input, batches, calls, rejectAt, remaining) {
  if (remaining && remaining.length !== batches.length)
    throw Error('Each preview needs an expected remaining plan.');
  const tools = createBoardTools(input);
  async function run(name,args) {
    calls.push(name);
    return tools.run(name,args);
  }
  const read = await run('read_board',{});
  if (read.error) throw Error(read.error);
  const operations = parseBoardOperations(batches.flat());
  const references = operations.flatMap(op => [op.playerId,op.otherPlayerId,op.nearId,op.receiverId,
    ...(op.playerIds || []),...(op.targetIds || [])]).filter(id => id && !id.startsWith('$'));
  if (references.length) {
    const selectors = [...new Set(references)].map(playerId => ({playerId}));
    const resolved = await run('resolve_players',{selectors});
    if (resolved.error || !resolved.results?.every(row => row.status === 'found'))
      throw Error('Scripted actor could not be resolved.');
  }
  tools.assertReferences(operations);
  let previewId;
  for (const [index,operations] of batches.entries()) {
    const preview = await run('preview_edit',{operations,...(previewId ? {extendPreviewId:previewId} : {})});
    if (preview.error && rejectAt === 'preview') return;
    if (!preview.previewId) throw Error(preview.error || 'Expected a preview ID.');
    if (remaining && !equal(preview.remaining || [],remaining[index]))
      throw Error('Wrong remaining plan after preview '+(index+1)+'.');
    previewId = preview.previewId;
  }
  if (rejectAt === 'preview') throw Error('Invalid plan produced a preview.');
  const candidate = tools.expandPreview({kind:'edit',previewId});
  let reply;
  try { reply = validateBoardReply(candidate,input,tools,{requirePreview:true}); }
  catch (error) {
    if (rejectAt === 'submit') return;
    throw error;
  }
  if (rejectAt) throw Error('Invalid or incomplete plan was accepted.');
  return reply;
}

// Replay each route button independently from the same immutable board. A
// valid choice has to stage the exact named route pair, not just return an ID.
function verifyRouteChoices(context, choices) {
  return choices.filter(c=>c.routeChoice).map(choice => {
    const current = {...context,prompt:choice.instruction,selectedPlayerIds:choice.resolvedIds,routeChoice:choice.routeChoice};
    const decision = recognizeBoardCommand(choice.instruction,current);
    const response = decision && planBoardRequest(decision,current);
    const [op] = response?.operations || [];
    if (response?.kind !== 'edit' || op?.kind !== 'route_exchange' || !op.routeId || !op.otherRouteId)
      throw Error('The selected route pair did not produce an exchange.');
    const {operations} = response;
    const draft = stageEdit(context.play,[{instruction:choice.instruction,operations}],{locale:context.locale});
    const exchange = {mode:'swap',from:op.playerId,to:op.otherPlayerId,geometry:op.geometry,
      fromRoute:op.routeId,toRoute:op.otherRouteId};
    const check = (ok,reason)=>{ if (!ok) throw Error(reason); };
    assertDecisionOutcome({exchange},response,{before:context.play,after:draft.steps[0].proposal.play},operations,check);
    return {routes:[op.routeId,op.otherRouteId],geometry:op.geometry};
  });
}

export async function evaluateOfflineTurn(request, script) {
  if (!script || (typeof script !== 'object' && script !== 'local'))
    throw Error('Offline evaluation requires a decision fixture.');
  const input = boardAssistantInput(request);
  const context = {play:input.board.play,locale:input.locale,prompt:input.instruction,formations:input.editor?.data?.formations,
    selectedPlayerIds:input.board.selectedPlayerIds,previous:input.previous,staged:input.board.source === 'staged'};
  const toolsUsed = [];
  for (const text of script.defer || []) {
    if (!text.trim() || recognizeBoardCommand(text,{...context,prompt:text}))
      throw Error('A partial or qualified request did not reach the full planner: '+text);
  }
  for (const probe of script.reject || []) {
    if (!['preview','submit'].includes(probe.at)) throw Error('Choose a rejection phase.');
    // For plausible but wrong plans, first prove the exact same operations
    // succeed for a different, explicit request on this same diagram.
    if (probe.validFor) await previewPlan({...input,instruction:probe.validFor},[probe.operations],toolsUsed);
    // An alternate negative phrasing shares the current state and operation
    // with its positive control. It also must not trigger an edit locally.
    if (probe.readOnly) {
      const read = {...context,prompt:probe.readOnly};
      const decision = recognizeBoardCommand(probe.readOnly,read);
      if (decision && !['answer','clarify'].includes(planBoardRequest(decision,read).kind))
        throw Error('Local action for a read-only request: '+probe.readOnly);
    }
    const target = probe.readOnly ? {...input,instruction:probe.readOnly} : input;
    await previewPlan(target,[probe.operations],toolsUsed,probe.at);
  }
  let result;
  if (script.batches) result = await previewPlan(input,script.batches,toolsUsed,undefined,script.remaining);
  else {
    const decision = recognizeBoardCommand(input.instruction,context);
    if (!decision) throw Error('The local planner did not recognize the entire instruction.');
    result = planBoardRequest(decision,context);
  }
  const verifiedChoices = verifyRouteChoices(context,result.choices || []);
  return {...result,offlinePath:script.batches ? 'scripted-tools' : 'local',
    ...(verifiedChoices.length ? {verifiedChoices} : {}),
    rejectedProbes:script.reject?.length || 0,deferredProbes:script.defer?.length || 0,
    toolsUsed,modelCalls:0,providerCalls:0};
}

const primary = (play,id,routeId) => play.routes.find(r => r.playerId === id && !r.optional &&
  r.kind === 'route' && (!routeId || r.id === routeId));
const point = ({x,y}) => ({x,y});
const onSide = (play,side) => play.players.filter(p => p.side === side);

function assertAlignment(expected, operations, before, after, check) {
  const players = onSide(after,'defense');
  const prior = onSide(before,'defense');
  const alignments = operations.filter(op => op.kind === 'defense_formation' ||
    (op.kind === 'opponents_set' && op.enabled));
  const [op] = alignments;
  check(alignments.length === 1 && (op.mode || 'add') === (prior.length ? 'reset' : 'add'),
    'expected one explicit addition or replacement of the opposing unit');
  check(players.length === before.league, 'defensive count does not match the current game format');
  check(players.every(p => !prior.some(old => old.id === p.id)), 'old defenders were left on the board');
  if (expected.groups) {
    // Deliberately classify the rendered labels independently of the compiler.
    const roles = [['DE','LE','RE','NT','DT'],['M','W','S','ILB','MLB','OLB'],['CB','DB','NB','SS','FS']];
    const counts = roles.map(labels => players.filter(p => labels.includes(p.label)).length);
    check(equal(counts,expected.groups),'rendered DL/LB/DB counts do not match the requested front');
  }
  if (expected.labels) check(equal(players.map(p=>p.label),expected.labels),'flag or custom slots differ');
  if (expected.customName) check(op?.alignment?.name === expected.customName,'custom alignment name changed');
  if (expected.savedId) {
    check(op?.formationId === expected.savedId,'the selected saved formation was not used');
    check(players.every(p => !p.name && !p.rosterId && !p.id.startsWith('template-slot-')),
      'a template identity leaked into the preview');
  }
  for (const [label,x,y] of expected.spots || [])
    check(players.some(p=>p.label===label && p.x===x && p.y===y),'wrong position for '+label);
}

function assertExchange(expected, operations, before, after, check) {
  const {mode,from,to,geometry} = expected;
  const swaps = operations.filter(op => op.kind === 'route_exchange' &&
    (op.playerId === from && op.otherPlayerId === to || mode === 'swap' && op.playerId === to && op.otherPlayerId === from));
  const [op] = swaps;
  check(swaps.length === 1 && op.mode === mode && op.geometry === geometry,'wrong players, mode or exchange geometry');
  const slot = (play,id) => primary(play,id,id === from ? expected.fromRoute : expected.toRoute);
  const compare = (source, destination) => {
    const original = slot(before,source), transfer = slot(after,destination);
    if (!original || !transfer) return check(false,'expected a primary assignment for '+destination);
    const player = after.players.find(p=>p.id===destination);
    check(player && equal(transfer.points[0],point(player)), 'transferred route is detached from its player');
    if (mode === 'swap') check(transfer.id === slot(before,destination)?.id,'route slot ID changed');
    if (geometry === 'landmarks') {
      check(equal(transfer.points.slice(1),original.points.slice(1)),'fixed landmarks moved');
      return;
    }
    // These fixtures use measured post, dig and out breaks.
    const [origin,cut,end] = transfer.points;
    check(transfer.intent?.concept === original.intent.concept && cut?.y === original.points[1].y &&
      end?.y === original.points.at(-1).y,'assignment lost its concept or depth');
    const inside = original.intent.breakTo === 'inside';
    const center = before.players.find(p=>p.label==='C').x;
    check(end && (end.x-origin.x)*(center-origin.x)*(inside ? 1 : -1)>0,'route breaks in the wrong direction');
  };
  compare(from,to);
  if (mode === 'swap') compare(to,from);
  if (mode === 'copy') check(equal(primary(before,from),primary(after,from)) &&
    primary(after,to)?.id !== primary(before,from)?.id,'copy must preserve the source and create another ID');
  if (mode === 'move') check(!primary(after,from) && primary(after,to)?.id === primary(before,from)?.id,
    'move must transfer one assignment without duplicating it');
}

const rolePhrases = {
  dl:'防守锋线|锋线|DLs?|defensive linemen', lb:'线卫|LBs?|linebackers?',
  db:'防守后卫|DBs?|defensive backs?', r:'冲传手|rushers?', total:'防守球员|防守队员|防守人|defenders?',
};
function assertPersonnel(expected, result, before, check) {
  const {role,count,labels,unknown,staged} = expected;
  const text = result.message || '';
  const local = result.offlinePath === 'local';
  const subject = '(?:'+rolePhrases[role]+')';
  const number = '(?<!\\d)'+count+'(?!\\d)';
  const head = local ? text.split('\n').find(row=>row.trim() && !row.startsWith('#')) || '' : text;
  // Bind the number to the requested role. A correct total or another role
  // elsewhere in the response cannot rescue an incorrect first line.
  const claim = new RegExp(subject+'(?:\\s*(?:有|共|为|是|:|：|=|count|are)\\s*)?\\s*'+number+
    '|'+number+'\\s*(?:人|名|个)?\\s*'+subject,'i');
  check(claim.test(head.replaceAll('*','')),'incorrect personnel count for '+role);
  if (unknown) check(new RegExp('(?:位置待确认|Role unknown)\\s*'+unknown+'(?!\\d)','i').test(text),
    'unclassified defenders were silently assigned a role');
  if (!local) return;
  check(/待应用预览|Pending preview/i.test(text) === !!staged,'wrong source for the personnel report');
  const targets = onSide(before,'defense').filter(p=>!labels || labels.includes(p.label)).map(p=>p.id).sort();
  check(targets.length === count && equal([...(result.highlights || [])].sort(),targets) &&
    equal([...(result.playerIds || [])].sort(),targets),'wrong defenders highlighted for '+role);
}

// Fixture targets are diagram coordinates to two decimals. Check the position
// at the catch, not the pass line's endpoint at the snap.
const atTarget = (actual,[x,y]) => !!actual && Math.hypot(actual.x-x,actual.y-y) < .01;
function assertPass({receiver,release,arrival,target}, before, after, check) {
  check(equal(after.ball,{...before.ball,receiverId:receiver,passAt:release,arriveAt:arrival}),
    'wrong passer, receiver or pass clock');
  const flight = activePassRoute(after);
  check(flight && flight.delay===release && flight.duration===arrival-release,
    'drawn pass does not follow the requested clock');
  check(atTarget(animatedBall(after,arrival),target),'animated catch missed its target');
}

function assertValidation(expected, result, before, check) {
  const {staged,receiver,arrival,target,issues:codes} = expected;
  const message = result.message || '';
  const label = before.players.find(p=>p.id===receiver)?.label;
  const {pass,issues} = validateTactics(before);
  check(before.ball.receiverId===receiver && pass?.time===arrival && atTarget(pass?.target,target),
    'check used the wrong receiver, time or target');
  check(equal(issues.map(i=>i.code),codes),'unexpected warnings on the checked diagram');
  check(label && message.includes(label),'check omitted the receiver');
  if (codes.includes('catch-before-start')) check(/早到|起跑前|before.*start|early/i.test(message),
    'check omitted the early catch');
  if (result.offlinePath !== 'local') return;
  const source = staged ? /预览战术校验|Preview check/ : /当前战术校验|Current play check/;
  check(source.test(message) && (codes.length>0 || /未发现图面异常|No diagram warnings/.test(message)),
    'wrong diagram source or stale warning');
  const highlights = new Set(issues.flatMap(i=>[...i.playerIds,...i.routeIds]));
  check(equal(new Set(result.highlights),highlights),'wrong warning targets');
}

function assertRunner({id,motion,delay,motionOnly}, before, after, check) {
  const actor = after.players.find(p=>p.id===id);
  const run = primary(after,id);
  const jet = play=>play.routes.find(r=>r.playerId===id && !r.optional && r.kind==='motion');
  const path = jet(after);
  if (motion) {
    const end = path?.points.at(-1);
    check(actor && path && equal(path.points[0],point(actor)) &&
      (motion==='left' ? end.x < actor.x : end.x > actor.x),'motion began on the wrong actor or ran the wrong way');
    if (jet(before)) check(equal(jet(before),path),'follow-up changed the prior motion');
    if (!motionOnly) check(run && path && equal(run.points[0],end) && run.delay>=path.delay+path.duration,
      'run detached from the preceding motion');
  }
  check(motionOnly ? !run : run && run.delay===delay,'unexpected run or wrong starting time');
}

function assertCoverage({actor,x,y,rx,ry}, before, after, check) {
  const id = onSide(after,'defense').find(p=>p.label===actor)?.id;
  const route = primary(after,id), old = primary(before,id);
  const linked = (play,path) => path && play.zones.find(z=>z.coverageRouteId===path.id);
  const zone = linked(after,route), prior = linked(before,old);
  check(zone && equal([zone.x,zone.y,zone.rx,zone.ry],[x,y,rx,ry]) &&
    equal(route.points.at(-1),point(zone)),'coverage is detached or has the wrong geometry');
  if (prior) check(old.id===route?.id && prior.id===zone?.id,'coverage replacement lost the original slot');
  check(equal(before.zones.filter(z=>z!==prior),after.zones.filter(z=>z!==zone)),
    'duplicate or unrelated coverage changed');
  return id;
}

export function assertDecisionOutcome(expected, result, {before, after}, operations, check) {
  if (result.kind === 'answer' || result.kind === 'clarify') {
    check(!operations.length && !result.actions?.length && !!result.message?.trim(),'a non-edit must be text without commands');
    if (expected.minimumChoices && result.offlinePath === 'local')
      check(result.choices?.length >= expected.minimumChoices,'missing actionable clarification choices');
    if (expected.personnel) assertPersonnel(expected.personnel,result,before,check);
    if (expected.validation) assertValidation(expected.validation,result,before,check);
    if (expected.routeChoices && result.offlinePath === 'local') {
      const actual = result.verifiedChoices || [];
      check(equal(actual.map(choice=>choice.routes),expected.routeChoices) &&
        actual.every(choice=>choice.geometry===expected.geometry),
        'route choices did not preserve the requested pair and geometry');
    }
    for (const id of expected.inspect || []) {
      check(result.highlights?.includes(id),'missing requested player '+id);
      if (result.offlinePath !== 'local') continue;
      const route = primary(before,id);
      const label = before.players.find(p=>p.id===id)?.label;
      const row = result.message?.split('\n').find(line=>line.includes(label));
      check(route && row?.toLowerCase().includes(route.intent.concept) && row.includes(String(route.intent.depthYards)) &&
        result.routeIds?.includes(route.id),'reported the wrong assignment for '+id);
    }
    return;
  }
  const exchanges = expected.exchanges || (expected.exchange ? [expected.exchange] : []);
  if (!expected.defense && !exchanges.length && !expected.pass && !expected.runner && !expected.coverage) return;
  if (!before || !after) return check(false,'missing executed board');
  if (expected.defense) assertAlignment(expected.defense,operations,before,after,check);
  else check(equal(onSide(before,'defense'),onSide(after,'defense')),'unrelated defenders changed');
  check(operations.filter(op=>op.kind === 'route_exchange').length === exchanges.length,'unexpected exchange count');
  for (const exchange of exchanges) assertExchange(exchange,operations,before,after,check);
  check(equal(onSide(before,'offense'),onSide(after,'offense')),'offensive markers changed');
  if (expected.pass) assertPass(expected.pass,before,after,check);
  else check(equal(before.ball,after.ball),'possession, receiver or pass timing changed');
  check(equal(before.annotations,after.annotations) && before.title === after.title &&
    before.formation === after.formation && before.league === after.league,'unrelated play data changed');
  const assigned = new Map(exchanges.flatMap(e=>[[e.from,e.fromRoute],[e.to,e.toRoute]]));
  const changed = new Set();
  if (expected.defense) for (const p of onSide(before,'defense')) changed.add(p.id);
  if (expected.coverage) assigned.set(assertCoverage(expected.coverage,before,after,check),undefined);
  else check(equal(after.zones,before.zones),'alignment implicitly assigned coverage');
  if (expected.runner) {
    assertRunner(expected.runner,before,after,check);
    assigned.set(expected.runner.id,undefined);
  }
  const kept = play => play.routes.filter(r=>!changed.has(r.playerId) &&
    !(expected.pass && r===activePassRoute(play)) &&
    !(expected.runner?.motion && r.playerId===expected.runner.id && r.kind==='motion' && !r.optional) &&
    !(assigned.has(r.playerId) && r.id === primary(play,r.playerId,assigned.get(r.playerId))?.id));
  check(equal(kept(before),kept(after)),'unrelated assignments changed');
}
