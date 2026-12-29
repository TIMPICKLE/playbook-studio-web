import test from 'node:test';
import assert from 'node:assert/strict';
import { animatedPlayer, makePlay, mirrorPlay, passFlightRoute, starterWorkspace, validatePlay } from '../web/model.js';
import { assertRequestedEdit, planBoardRequest, recognizeBoardCommand } from '../web/assistant-decision.js';
import { changeText, positionLabel } from '../web/assistant-display.js';
import { proposeEdit } from '../web/assistant-proposal.js';
import { routeDepthYards } from '../web/field-metrics.js';
import { routeReport, trialReport } from '../web/assistant-route-report.js';
import { validateTactics } from '../web/play-validator.js';
import { providerMessages } from '../web/locales/assistant-provider.js';

const flood = () => starterWorkspace().plays.find(p=>p.title.startsWith('Flood'));
const marker = (play,label) => play.players.find(p=>p.label===label);
const path = (play,owner,kind='route') => play.routes.find(r=>!r.optional && r.playerId===owner.id && r.kind===kind);
const named = (p,concept,depthYards=8) => ({kind:'route',playerId:p.id,concept,depthYards});
const jet = (p,toward) => ({kind:'motion',playerId:p.id,type:'jet',toward});
const pass = (p,throwAt=2,arriveAt=3) => ({kind:'pass',receiverId:p.id,throwAt,arriveAt});
const edit = (play,...ops) => proposeEdit(play,ops).play;
const front = () => edit(flood(),{kind:'defense_formation',mode:'add',formation:'3-4'});
const zone = (p,preset,side) => ({kind:'zone',playerId:p.id,preset,side});
const pose = ({x,y}) => ({x,y});

test('an immediate replacement can supersede a named cut that would not fit at the jet endpoint',()=>{
  const original = flood();
  for (const [play,dir] of [[original,'right'],[mirrorPlay(original),'left']]) {
    const y = marker(play,'Y'), motion = jet(y,dir), dig = named(y,'dig');
    const before = edit(play,named(y,'out'),{kind:'timing',playerId:y.id,delay:.5,duration:3});
    const saved = structuredClone(before);
    assert.throws(()=>edit(before,motion),{code:'assignment.noBreak'});
    const result = proposeEdit(before,[motion,dig]);
    const active = path(result.play,y);
    assert.deepEqual(active,path(edit(before,dig,motion),y));
    assert.deepEqual(active.points[0],path(result.play,y,'motion').points.at(-1));
    assert.equal(active.intent.concept,'dig');
    assert.equal(active.delay,2.5);
    assert.equal(active.duration,3);
    assert.doesNotMatch(result.summary,/out/i);
    assert.deepEqual(before,saved);
    assert.throws(()=>edit(before,motion,named(marker(play,'X'),'go')),{code:'assignment.noBreak'});
    assert.throws(()=>edit(before,motion,named(y,'corner')),{code:'assignment.noBreak'});
    if (dir==='right') {
      const context = {play:before};
      const intent = recognizeBoardCommand('Y 先向右 jet motion，再让 Y 跑 8 码 dig',context);
      assert.ok(intent);
      assert.deepEqual(planBoardRequest(intent,context).operations,[motion,dig]);
    }
  }
});

test('named transfers disclose the requested depth past the end line even for single-leg finishes',()=>{
  for (const concept of ['slant','fade','flat','go']) {
    const before = makePlay(), x = marker(before,'X'), y = marker(before,'Y');
    x.x = 25; y.x = 73;
    const play = edit(before,named(x,concept,40));
    const proposal = proposeEdit(play,[{kind:'route_exchange',mode:'copy',playerId:x.id,otherPlayerId:y.id}]);
    const copied = path(proposal.play,y);
    assert.equal(copied.points.at(-1).y,0);
    assert.equal(proposal.effects[0].clippedAtBoundary,true,concept);
    assert.deepEqual(proposal.effects[0].limitedRouteIds,[copied.id]);
    assert.match(trialReport(proposal,{}),/Y.*缩短/);
    const boundaries = validateTactics(proposal.play,proposal).issues.filter(i=>i.code==='boundary');
    assert.deepEqual(boundaries.flatMap(i=>i.routeIds),[copied.id]);
  }
});

test('multi-cut proposals use the last lateral leg and defensive finishes use the defender perspective',()=>{
  const play = front(), x = marker(play,'X'), fs = marker(play,'FS');
  const points = [{x:20,y:50},{x:38,y:39},{x:36,y:38}];
  const drawing = proposeEdit(play,[{kind:'route',playerId:x.id,points}]);
  assert.equal(drawing.effects[0].breakTo,'outside');
  assert.match(trialReport(drawing,{}),/X.*向左/);
  for (const locale of ['en','zh-CN']) {
    const next = proposeEdit(play,[named(fs,'wheel')],{locale});
    const drop = locale==='en' ? /drop deeper/ : /本方深区回撤/;
    assert.match(next.summary,drop);
    assert.match(trialReport(next,{locale}),drop);
  }
});

test('the final trial derives coverage owner and side from the surviving area, including after a mirror or swap',()=>{
  const play = front(), fs = marker(play,'FS'), ss = marker(play,'SS');
  const deep = zone(fs,'deep_half','right'), flat = zone(ss,'flat','left');
  const swap = {kind:'route_exchange',mode:'swap',playerId:fs.id,otherPlayerId:ss.id};
  for (const locale of ['en','zh-CN']) {
    const en = locale==='en';
    const trial = (...operations) => trialReport(proposeEdit(play,operations,{locale}),{locale});
    const mirrored = trial(deep,{kind:'play_mirror'});
    assert.match(mirrored,en?/FS.*deep half.*left/:/FS.*纵深半区.*向左/);
    assert.doesNotMatch(mirrored,en?/right/:/向右/);
    const swapped = trial(deep,flat,swap);
    assert.match(swapped,en?/SS.*deep half.*left/:/SS.*纵深半区.*向左/);
    assert.match(swapped,en?/FS.*flat.*right/:/FS.*外侧浅区.*向右/);
    assert.doesNotMatch(swapped,en?/FS.*deep half/:/FS.*纵深半区/);
    const assigned = edit(play,deep);
    const moved = proposeEdit(assigned,[{...swap,mode:'move',geometry:'landmarks'}],{locale});
    assert.deepEqual(moved.play.zones,assigned.zones);
    assert.match(trialReport(moved,{locale}),en?/SS.*deep half.*right/:/SS.*纵深半区.*向右/);
    const replaced = trial(deep,named(fs,'go',21));
    assert.doesNotMatch(replaced,en?/deep half/:/纵深半区/);
  }
});

test('coverage cannot replace an offensive route or an ambiguous assignment and unassigned zones stay independent',()=>{
  const play = front(), fs = marker(play,'FS'), y = marker(play,'Y');
  const saved = structuredClone(play);
  assert.throws(()=>edit(play,zone(y,'deep_half','right')),{code:'assignment.zoneOwner'});
  assert.deepEqual(play,saved);
  const area = edit(play,{kind:'zone',preset:'deep_half',side:'right'});
  assert.deepEqual(area.routes,play.routes);
  assert.equal(area.zones[0].coverageRouteId,undefined);
  const two = edit(play,named(fs,'go'));
  const route = path(two,fs);
  two.routes.push({...route,id:'secondary',delay:4});
  assert.throws(()=>edit(two,zone(fs,'flat','left')),{code:'assignment.ambiguous'});
  two.routes.at(-1).optional = true;
  const assigned = edit(two,zone(fs,'flat','left'));
  assert.equal(assigned.zones[0].coverageRouteId,route.id);
  assert.deepEqual(assigned.routes.at(-1),two.routes.at(-1));
  for (const locale of ['en','zh-CN']) assert.ok(providerMessages[locale].operationErrors['assignment.zoneOwner']);
});

test('a marker-only trial discloses the actual alignment and boundary independently of route clipping',()=>{
  const play = flood(), h = marker(play,'H'), z = marker(play,'Z');
  const moving = proposeEdit(play,[{kind:'move_player',playerId:h.id,dxYards:2}]);
  const edge = proposeEdit(play,[{kind:'move_player',playerId:z.id,dxYards:20}]);
  for (const locale of ['en','zh-CN']) {
    const en = locale==='en';
    assert.match(trialReport(moving,{locale}),en ? /H.*position.*18 yd right/i : /H.*站位.*中轴右侧 18 码/);
    const measured = trialReport(edge,{locale});
    assert.match(measured,en ? /Z.*position.*26.67 yd right.*boundary/i : /Z.*站位.*中轴右侧 26.67 码.*边界/);
    assert.doesNotMatch(measured,en ? /shortened/i : /缩短/);
    const removal = proposeEdit(play,[{kind:'remove_route',playerId:z.id}]);
    assert.match(trialReport(removal,{locale}),en ? /Z.*No active route/ : /Z.*暂无主路线/);
  }
});

test('non-eleven team sizes label grid units in route inspection, trials, formation shifts and boundary notes',()=>{
  for (const league of [5,6,7,8,9,12]) for (const locale of ['en','zh-CN']) {
    const play = {...flood(),league}, y = marker(play,'Y'), en = locale==='en';
    const shown = routeReport(play,[y],{locale,flag:false}).message;
    const route = proposeEdit(play,[named(y,'dig',40)],{locale});
    const shift = proposeEdit(play,[{kind:'move_player',playerId:y.id,dxYards:6}],{locale});
    for (const text of [shown,trialReport(route,{locale,flag:false}),changeText(route.summary),changeText(shift.summary)]) {
      assert.match(text,en?/grid yd/:/图示码/);
      assert.doesNotMatch(text,en?/\d yd/:/\d 码/);
      assert.doesNotMatch(text,/ · x /);
    }
    assert.match(changeText(route.summary),en ? /break inside at 33.5 grid yd/ : /33.5 图示码处内切/);
    assert.match(changeText(shift.summary),en ? /6 grid yd right/ : /向右 6 图示码/);
  }
});

function passing() {
  const play = flood(), qb = marker(play,'QB'), y = marker(play,'Y');
  const initial = edit(play,pass(y,1,2));
  const first = path(initial,qb,'pass');
  const custom = {...first,id:'custom',smooth:true,color:'#7799aa',endCap:'dot',
    points:[pose(qb),{x:52,y:30},{x:67,y:46},pose(y)]};
  initial.routes.push(custom,{...first,id:'optional',optional:true});
  return {play:validatePlay(initial),qb,y,first,custom};
}

test('a pass edit updates the flight that rehearsal follows, preserving custom bends and alternatives',()=>{
  const {play,qb,y,first,custom} = passing(), saved = structuredClone(play);
  const retimed = proposeEdit(play,[pass(y,2,4)]);
  assert.deepEqual(retimed.routeIds,[custom.id]);
  assert.equal(passFlightRoute(retimed.play).id,custom.id);
  assert.deepEqual(retimed.play.routes.find(r=>r.id===custom.id),{...custom,delay:2,duration:2});
  assert.deepEqual(retimed.play.routes.find(r=>r.id===first.id),first);
  assert.deepEqual(retimed.play.routes.at(-1),play.routes.at(-1));
  const z = marker(play,'Z'), next = edit(play,pass(z));
  const flight = next.routes.find(r=>r.id===custom.id);
  assert.deepEqual(flight.points[0],pose(qb));
  assert.deepEqual(flight.points.at(-1),pose(z));
  assert.equal(flight.points.length,custom.points.length);
  assert.equal(flight.color,custom.color);
  assert.equal(flight.smooth,true);
  assert.equal(flight.endCap,'dot');
  // The authored path can be reanchored to Z before rehearsal or by the
  // rehearsal itself. Neither operation should discard a bend.
  const expected = passFlightRoute({...play,ball:next.ball}).points;
  for (const [i,p] of passFlightRoute(next).points.entries()) {
    assert.ok(Math.hypot(p.x-expected[i].x,p.y-expected[i].y)<1e-8);
  }
  assert.deepEqual(play,saved);
});

test('hidden or inactive passes cannot be promoted and a displaced bend cannot be erased by changing receivers',()=>{
  const {play,qb,first,custom} = passing(), z = marker(play,'Z');
  const route = play.routes.find(r=>r.id===custom.id);
  route.points[1].x = 99;
  const saved = structuredClone(play);
  for (const routeId of [first.id,'optional'])
    assert.throws(()=>edit(play,{...pass(z),routeId}),{code:'assignment.passInactive'});
  assert.throws(()=>edit(play,pass(qb)),{code:'assignment.passSelf'});
  assert.throws(()=>edit(play,pass(z)),{code:'assignment.passBoundary'});
  assert.deepEqual(play,saved);
  for (const locale of ['en','zh-CN']) for (const error of ['assignment.passInactive','assignment.passBoundary','assignment.passSelf'])
    assert.ok(providerMessages[locale].operationErrors[error]);
});

test('block trials sample the animated contact at completion and distinguish duplicate defenders',()=>{
  const play = edit(flood(),{kind:'defense_formation',mode:'add',formation:'4-3'});
  const lt = marker(play,'LT'), de = marker(play,'DE');
  const block = {kind:'block',playerId:lt.id,targetIds:[de.id]};
  const rush = {kind:'route',playerId:de.id,points:[{x:6,y:27}]};
  const proposal = proposeEdit(play,[block,rush]);
  const next = proposal.play, previous = structuredClone(next);
  const end = animatedPlayer(next,lt,4);
  const actual = Number(routeDepthYards(end.y).toFixed(2));
  const stored = Number(routeDepthYards(path(next,lt,'block').points.at(-1).y).toFixed(2));
  assert.notEqual(actual,stored);
  for (const locale of ['en','zh-CN']) {
    const en = locale==='en';
    for (const text of [trialReport(proposal,{locale}),routeReport(next,[lt],{locale}).message]) {
      const line = text.split('\n').find(row=>row.includes('LT'));
      assert.match(line,en ? /DE \(left\).*4 s/ : /DE（左侧）.*4 秒/);
      assert.ok(line.includes(actual+(en?' yd':' 码')),line);
      assert.ok(!line.includes(stored+(en?' yd':' 码')),line);
    }
  }
  assert.deepEqual(next,previous);
});

test('block edits and read-only trials distinguish retained free legs from assignments waiting for a target',()=>{
  const play = edit(flood(),{kind:'defense_formation',mode:'add',formation:'4-3'});
  const lt = marker(play,'LT'), defenders = play.players.filter(p=>p.side==='defense');
  const base = edit(play,{kind:'block',playerId:lt.id,targetIds:defenders.slice(0,3).map(d=>d.id)});
  const route = path(base,lt,'block');
  route.blockTargets[0] = null;
  const reset = {kind:'defense_formation',mode:'reset',formation:'4-3',as:'front'};
  const patch = {kind:'route_update',routeId:route.id,patch:{blockTargets:[null,null,'$front.3']}};
  for (const locale of ['en','zh-CN']) {
    const proposal = proposeEdit(base,[reset,patch],{locale});
    const expected = locale==='en' ? /Free → Unassigned → DT \(right\)/ : /自由移动 → 待对位 → DT（右侧）/;
    assert.match(proposal.summary,expected);
    assert.match(trialReport(proposal,{locale}),expected);
    const repaired = proposeEdit(proposal.play,[{...patch,patch:{blockTargets:path(proposal.play,lt,'block').blockTargets}}],{locale});
    assert.match(repaired.summary,expected);
    assert.doesNotMatch(proposal.summary,/proposal-|[$]front/);
  }
});

test('same-side duplicate matchup labels keep a stable rank even if the other side has the same role',()=>{
  const players = [15,65,65].map((x,i)=>({x,y:30-i,id:'p'+i,label:'CB',side:'defense'}));
  players.push({...players[0],id:'opposite',side:'offense'});
  for (const en of [false,true]) {
    const labels = players.map(p=>positionLabel(players,p,en));
    assert.equal(new Set(labels).size,4);
    assert.equal(labels.at(-1),'CB');
    assert.match(labels[1],/3/);
    assert.match(labels[2],/2/);
  }
});

test('old named concepts can be loaded and kept as landmarks but copies must retain the upfield finish',()=>{
  const before = makePlay(), x = marker(before,'X'), z = marker(before,'Z');
  for (const concept of ['wheel','post','corner']) {
    const old = edit(before,named(x,concept,12));
    const route = path(old,x);
    route.intent.depthYards = 40;
    route.points.at(-2).y = route.points.at(-1).y = 0;
    const loaded = validatePlay(old);
    const copy = {kind:'route_exchange',mode:'copy',playerId:x.id,otherPlayerId:z.id};
    assert.throws(()=>edit(loaded,copy),{code:'assignment.noDepth',concept});
    const explicit = path(edit(loaded,{...copy,geometry:'landmarks'}),z);
    assert.deepEqual(explicit.points.slice(1),route.points.slice(1));
    assert.equal(explicit.intent,undefined);
  }
});

test('multiple assignments require a route choice before an existing path is replaced, retimed or removed',()=>{
  const play = flood(), y = marker(play,'Y'), original = path(play,y);
  play.routes.push({...original,id:'later',delay:5});
  const saved = structuredClone(play);
  for (const op of [named(y,'dig'),{kind:'timing',playerId:y.id,delay:4,duration:2},{kind:'remove_route',playerId:y.id}]) {
    assert.throws(()=>edit(play,op),{code:'assignment.ambiguous'});
    const result = edit(play,{...op,routeId:'later'});
    assert.deepEqual(path(result,y),original);
    assert.deepEqual(play,saved);
  }
});

test('a swap between identical labels shows which player receives each assignment',()=>{
  const play = front();
  const [left,right] = play.players.filter(p=>p.label==='CB').sort((a,b)=>a.x-b.x);
  const setup = [zone(left,'flat','left'),zone(right,'deep_half','right')];
  const swap = {kind:'route_exchange',mode:'swap',playerId:left.id,otherPlayerId:right.id};
  for (const locale of ['en','zh-CN']) {
    const result = proposeEdit(play,[...setup,swap],{locale});
    assert.match(result.changes[0],locale==='en'?/CB \(left\).*flat/:/CB（左侧）.*外侧浅区/);
    assert.match(result.changes[1],locale==='en'?/CB \(right\).*deep half/:/CB（右侧）.*纵深半区/);
    assert.match(result.changes[2],locale==='en'?/CB \(left\) ↔ CB \(right\)/:/CB（左侧） ↔ CB（右侧）/);
    assert.doesNotMatch(result.summary,/CB ↔ CB/);
  }
});

test('a combined lateral alignment and named route retains the concept only if every waypoint still agrees',()=>{
  const play = flood(), y = marker(play,'Y');
  const input = {instruction:'让 Y 跑 8 码 dig，再把 Y 的站位往右移 2 码',board:{play}};
  const dig = named(y,'dig'), shift = {kind:'move_player',playerId:y.id,dxYards:2};
  const ops = [dig,shift], proposal = proposeEdit(play,ops);
  assert.deepEqual(path(proposal.play,y),path(edit(play,shift,dig),y));
  assert.doesNotThrow(()=>assertRequestedEdit(input,ops,proposal));
  for (const change of [{dyYards:1},{dxYards:-15}]) {
    const moved = [dig,{...shift,...change}], altered = proposeEdit(play,moved);
    assert.equal(path(altered.play,y).intent,undefined);
    assert.throws(()=>assertRequestedEdit(input,moved,altered));
  }
  const stale = edit(play,dig);
  path(stale,y).points[1].x += 2;
  assert.equal(path(edit(stale,shift),y).intent,undefined);
});
