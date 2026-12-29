import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { animatedPlayer, decodeWorkspace, encodeWorkspace, makePlay, mirrorPlay, preparePlayerTranslation, starterWorkspace, validatePlay } from '../web/model.js';
import { prepareBatch } from '../web/import-batch.js';
import { validateTactics } from '../web/play-validator.js';
import { planBoardRequest, recognizeBoardCommand } from '../web/assistant-decision.js';
import { stageEdit, StagedEditConflict } from '../web/assistant-draft.js';
import { proposeEdit } from '../web/assistant-proposal.js';
import { boardAssistantInput } from '../web/assistant-provider.js';
import { createBoardTools } from '../web/assistant-tools.js';
import { crossingDefenders, lostBlockTargets } from '../web/defense-impact.js';
import { openDefensePicker } from '../web/defense-picker.js';
import { prepareWaypointMove, runEditorPlayCommand } from '../web/editor-play-commands.js';
import { fieldSVG, bindGestureGeometry } from '../web/field.js';
import { getLocale, setLocale } from '../web/i18n.js';

const sample = title => starterWorkspace().plays.find(p => p.title.includes(title));
const id = (play,label) => play.players.find(p => p.label === label).id;
const edit = (play,...operations) => proposeEdit(play,operations).play;
const add = {kind:'defense_formation',mode:'add',formation:'3-4'};
const reset = {kind:'defense_formation',mode:'reset',formation:'4-3'};
const front = () => edit(sample('Flood'),add);
const assign = (play,preset='deep_half',side='right',label='FS') => ({kind:'zone',playerId:id(play,label),preset,side});
const art = {id:'manual',x:80,y:28,rx:24,ry:12,label:'DEEP ½',color:'#88bfff'};
const linked = play => play.zones.filter(z => z.coverageRouteId);
const path = (play,label) => play.routes.find(r => r.playerId===id(play,label) && ['route','block'].includes(r.kind));
const validLinks = play => {
  const ids = new Set();
  for (const z of linked(play)) {
    const route = play.routes.find(r => r.id===z.coverageRouteId);
    assert.equal(route.kind,'route');
    assert.equal(route.optional,false);
    assert.equal(play.players.find(p => p.id===route.playerId).side,'defense');
    assert.deepEqual({x:z.x,y:z.y},route.points.at(-1));
    assert.ok(!ids.has(route.id));
    ids.add(route.id);
  }
};
function ask(play, instruction, locale='zh-CN') {
  const context = {play,locale};
  const request = recognizeBoardCommand(instruction,context);
  assert.ok(request,instruction);
  return planBoardRequest(request,context);
}
function blocks() {
  const play = front();
  return edit(play,
    {kind:'block',playerId:id(play,'LT'),targetIds:[id(play,'LE'),id(play,'NT')]},
    {kind:'block',playerId:id(play,'C'),targetIds:[id(play,'NT')]});
}

test('Nickel Blitz separates four drawn crossings from role counts and describes defense from its own perspective', async () => {
  const blitz = sample('Nickel Blitz');
  const ids = ['NB','DE','DT','M'].map(label => id(blitz,label));
  for (const play of [blitz,mirrorPlay(blitz)]) {
    const answer = ask(play,'这套防守有几个冲传手？');
    assert.deepEqual(answer.highlights,ids);
    assert.match(answer.message,/疑似冲传 4 人.*NB、DE、DT、M/);
    assert.match(ask(play,'How many rushers?','en').message,/Possible rushers 4/);
    assert.match(ask(play,'查看 M 的路线').message,/进攻后场 4 码.*推进 14.5 码/);
    assert.match(ask(play,'Show M route','en').message,/4 yd into the offensive backfield.*14.5 yd toward/);
    assert.match(ask(play,'查看 NB 的路线').message,/争球线防守侧 1.5 码.*向进攻后场推进/);
    assert.match(ask(play,'How many defenders?','en').message,/Defenders 11/);
  }
  const tools = createBoardTools(boardAssistantInput({instruction:'How many rushers?',locale:'en',board:blitz}));
  const evidence = await tools.run('read_board',{});
  assert.equal(evidence.defenderCounts.r,0);
  assert.deepEqual(evidence.rushEvidence.crossingPlayerIds,ids);
  assert.equal(ask(sample('Flood'),'查看 Y 和 Z 的路线').fieldSummary,'Y 向右 · Z 直线');
});

test('a crossing is an observed primary defender path, never a count inferred from a front or optional path', () => {
  const play = sample('Nickel Blitz');
  const [nb,de,dt,m] = play.routes;
  nb.points.push({x:50,y:50});
  de.optional = true;
  dt.kind = 'motion';
  m.points.at(-1).y = 67;
  play.routes.push({...nb,id:'second'}, {...de,id:'pass',optional:false,kind:'pass'},
    {...de,id:'block',optional:false,kind:'block'}, {...m,id:'already',points:[{x:40,y:70},{x:40,y:80}]});
  const offense = {id:'x',side:'offense'};
  play.players.push(offense);
  play.routes.push({...nb,id:'x-drawn',playerId:'x'});
  assert.deepEqual(crossingDefenders(play),[nb.playerId]);
  assert.match(ask(sample('Cover 3'),'这套防守有几个冲传手？').message,/无法确定/);
  const flag = makePlay({book:'defense',formation:'Flag 5 Zone',count:5});
  const r = flag.players.find(p => p.label==='R');
  assert.match(ask(flag,'How many rushers?','en').message,/Marked rushers 1/);
  const both = edit(flag,{kind:'route',playerId:r.id,points:[{x:r.x,y:77}]});
  assert.deepEqual(ask(both,'How many rushers?','en').highlights,[r.id]);
  assert.match(ask(both,'Show R route','en').message,/grid yd/);
});

test('repeating and then changing a safety assignment updates just its area and simulation describes the last assignment', () => {
  const play = front();
  play.zones.push({...art});
  const half = assign(play), third = assign(play,'deep_third','middle');
  const original = edit(play,half);
  const repeated = proposeEdit(original,[half]);
  assert.deepEqual(repeated.play,original);
  assert.deepEqual(repeated.effects[0].zoneIds,[linked(original)[0].id]);
  const changed = edit(original,third);
  assert.deepEqual(changed.zones[0],art);
  assert.equal(linked(changed)[0].id,linked(original)[0].id);
  assert.equal(linked(changed)[0].label,'DEEP ⅓');
  assert.equal(changed.zones.length,2);
  validLinks(changed);
  const result = ask(play,'试算给右侧安全卫布置右侧深半区，然后给右侧安全卫布置中路深三分之一区');
  assert.match(result.message,/三分之一区/);
  assert.doesNotMatch(result.message,/半区/);
  assert.deepEqual(play.zones,[art]);
  const proposed = proposeEdit(changed,[reset]);
  assert.deepEqual(proposed.play.zones,[art]);
  assert.match(proposed.summary,/移除 1 个区域.*保留 1 个未绑定区域/);
  assert.deepEqual(proposed.removed.zones,[linked(changed)[0].id]);
  const unassigned = edit(play,{kind:'zone',preset:'flat',side:'left'});
  assert.deepEqual(edit(unassigned,reset).zones,unassigned.zones);
});

test('backup restoration, imported copies, legacy diagrams and invalid links preserve independent artwork', () => {
  const play = front();
  const assigned = edit(play,assign(play));
  const zone = assigned.zones[0];
  assigned.zones.push({...art},{...zone,id:'unknown',coverageRouteId:'missing'},
    {...zone,id:'wrong',coverageRouteId:path(assigned,'Y').id},{...zone,id:'duplicate'},
    {...zone,id:'moved',x:40});
  const data = {...starterWorkspace(),plays:[assigned]};
  const restored = decodeWorkspace(encodeWorkspace(data)).plays[0];
  assert.deepEqual(linked(restored),[zone]);
  assert.equal(edit(restored,reset).zones.length,5);
  const [copy] = prepareBatch(data,[restored],false);
  assert.notEqual(linked(copy)[0].coverageRouteId,zone.coverageRouteId);
  validLinks(copy);
  assert.equal(edit(copy,reset).zones.length,5);
  const old = sample('Cover 3');
  assert.equal(linked(old).length,6);
  for (const area of old.zones) delete area.coverageRouteId;
  assert.deepEqual(edit(old,reset).zones,old.zones);
});

test('route and player removal, reassignment, manual customization and mirror keep coverage ownership precise', () => {
  const play = front();
  play.zones.push({...art});
  const base = edit(play,assign(play));
  const playerId = id(base,'FS'), routeId = path(base,'FS').id;
  for (const op of [
    {kind:'object_remove',objectType:'player',objectId:playerId},
    {kind:'players_remove',playerIds:[playerId,id(base,'SS')]},
    {kind:'object_remove',objectType:'route',objectId:routeId},
    {kind:'route_update',routeId,patch:{optional:true}},
    {kind:'route',playerId,points:[{x:80,y:28}]},
    {kind:'block',playerId,targetIds:[id(base,'X')]},
    {kind:'remove_route',playerId},
    {kind:'opponents_set',enabled:false},
  ]) assert.deepEqual(edit(base,op).zones,[art],op.kind);
  const mirrored = edit(base,{kind:'play_mirror'});
  assert.equal(linked(mirrored)[0].x,20);
  validLinks(mirrored);
  const customized = structuredClone(base);
  runEditorPlayCommand(customized,{kind:'zone_update',zoneId:linked(base)[0].id,patch:{label:'Team drop',x:69}});
  assert.equal(linked(customized).length,0);
  assert.deepEqual(edit(customized,reset).zones,customized.zones);
  const moved = edit(base,{kind:'move_player',playerId,dxYards:2});
  assert.notEqual(linked(moved)[0].x,80);
  validLinks(moved);
  assert.deepEqual(moved.zones[0],art);
});

test('moving, copying and swapping an assignment carries the right coverage area to the new path', () => {
  const play = front();
  const fs = edit(play,assign(play));
  const op = {kind:'route_exchange',playerId:id(play,'FS'),otherPlayerId:id(play,'SS')};
  for (const mode of ['copy','move']) {
    const moved = edit(fs,{...op,mode});
    assert.equal(linked(moved).length,mode==='copy' ? 2 : 1);
    validLinks(moved);
    assert.ok(linked(moved).some(z => z.coverageRouteId===path(moved,'SS').id));
  }
  const both = edit(fs,assign(play,'flat','left','SS'));
  const swapped = edit(both,{...op,mode:'swap'});
  validLinks(swapped);
  assert.equal(linked(swapped).find(z => z.coverageRouteId===path(swapped,'SS').id).label,'DEEP ½');
  assert.equal(linked(swapped).find(z => z.coverageRouteId===path(swapped,'FS').id).label,'FLAT');
});

test('rebased coverage rewrites its new route ID and conflicts with concurrent manual edits to its own area only', () => {
  const play = front();
  play.zones.push({...art});
  const steps = [{operations:[assign(play)]},{operations:[assign(play,'deep_third','middle')]}];
  const staged = stageEdit(play,steps);
  const rebased = stageEdit({...play,notes:'New read'},staged.steps);
  assert.notEqual(path(staged.play,'FS').id,path(rebased.play,'FS').id);
  validLinks(rebased.play);
  assert.equal(linked(rebased.play).length,1);
  const pending = stageEdit(staged.play,[{operations:[assign(play)]}]);
  const changed = edit(staged.play,{kind:'zone_update',zoneId:linked(staged.play)[0].id,patch:{label:'Manual'}});
  assert.throws(() => stageEdit(changed,pending.steps),StagedEditConflict);
  const unrelated = edit(staged.play,{kind:'zone_update',zoneId:'manual',patch:{label:'Other'}});
  assert.equal(stageEdit(unrelated,pending.steps).play.zones[0].label,'Other');
});

test('the SVG gesture and the committed geometry agree when dragging a coverage player or route endpoint', t => {
  const win = new Window();
  t.after(() => win.happyDOM.abort());
  for (const type of ['point','player']) {
    const play = sample('Cover 3');
    const render = () => {
      const template = win.document.createElement('template');
      template.innerHTML = fieldSVG(play,{});
      return template.content.firstElementChild;
    };
    const route = path(play,'FS'), svg = render();
    const waypoint = type==='point' && prepareWaypointMove(play,route.id,1);
    const paint = bindGestureGeometry(svg,play,{type,id:route.playerId,routeId:route.id,waypoint});
    if (waypoint) waypoint.move({x:42,y:32});
    else preparePlayerTranslation(play,[route.playerId])(3,2);
    validLinks(play);
    assert.equal(paint(),true);
    assert.equal(svg.outerHTML,render().outerHTML);
    assert.equal(paint(),false);
  }
});

test('AI preview and read-only trial both disclose three lost contacts on two retained blocks, including a shared tackle', () => {
  const play = blocks(), before = structuredClone(play);
  const expected = [['LT',2],['C',1]].map(([label,count]) => ({playerId:id(play,label),routeId:path(play,label).id,count}));
  const proposal = proposeEdit(play,[reset]);
  assert.deepEqual(lostBlockTargets(play,proposal.play),expected);
  assert.deepEqual(proposal.effects[0].lostBlockTargets,expected);
  assert.match(proposal.summary,/解除 3 处阻挡关联（LT、C）.*重新指定/);
  assert.deepEqual(path(proposal.play,'LT').blockTargets,[null,null]);
  assert.deepEqual(path(proposal.play,'LT').points,path(play,'LT').points);
  assert.match(ask(play,'试算重设防守阵型 4-3').message,/3 处阻挡关联（LT、C）/);
  assert.match(ask(play,'simulate reset defense 4-3','en').message,/Clears 3 block targets \(LT, C\)/);
  assert.equal(ask(play,'试算重设防守阵型 4-3，保持进攻方不变').kind,'clarify');
  assert.deepEqual(play,before);
  assert.deepEqual(lostBlockTargets(play,mirrorPlay(play)),[]);
  assert.deepEqual(lostBlockTargets(play,edit(play,{kind:'players_remove',playerIds:[id(play,'LT'),id(play,'LE')]})),[]);
  assert.deepEqual(lostBlockTargets(play,edit(play,{kind:'players_remove',playerIds:[id(play,'NT')]})),
    expected.map(loss => ({...loss,count:1})));
  assert.doesNotMatch(proposeEdit(proposal.play,[reset]).summary,/阻挡关联/);
});

test('the manual picker counts the same targets, removes owned coverage and warns about independent areas before applying', t => {
  const previous = getLocale();
  const win = new Window();
  t.after(() => {setLocale(previous,{persist:false});return win.happyDOM.abort();});
  const base = blocks(), play = edit(base,assign(base));
  play.zones.push({...art});
  for (const locale of ['en','zh-CN']) {
    setLocale(locale,{persist:false});
    const dialog = win.document.createElement('dialog');
    win.document.body.append(dialog);
    const commits = [];
    openDefensePicker({
      openModal(_title,body,footer){dialog.innerHTML=body+footer;dialog.showModal();return dialog;},
      read:()=>({scope:'one',play,formations:[]}),settings:{showNames:false},commit:next=>commits.push(next),
    });
    const text = dialog.querySelector('#defense-effects').textContent;
    assert.match(text,locale==='en' ? /Removes 1 assigned.*Keeps 1 independent.*Clears 3 block/ : /移除 1 个已分配防区.*保留 1 个未绑定区域.*解除 3 处/);
    assert.match(text,/LT/);
    assert.match(text,/C/);
    assert.equal(commits.length,0);
    dialog.querySelector('#defense-apply').click();
    assert.deepEqual(commits[0].zones,[art]);
    assert.deepEqual(lostBlockTargets(play,commits[0]),lostBlockTargets(play,edit(play,reset)));
  }
});

const retarget = (routeId,blockTargets) => ({kind:'route_update',routeId,patch:{blockTargets}});

test('reassigning contacts in the same group and on a rebased preview resolves losses without guessing new targets by position', () => {
  const play = blocks(), lt = path(play,'LT'), center = path(play,'C');
  const renamed = {...reset,as:'front'};
  const one = retarget(lt.id,['$front.1','$front.2']);
  const two = retarget(center.id,['$front.2']);
  const partial = proposeEdit(play,[renamed,one]);
  assert.match(partial.summary,/解除 1 处阻挡关联（C）/);
  const together = proposeEdit(play,[renamed,one,two]);
  assert.doesNotMatch(together.summary,/阻挡关联/);
  assert.deepEqual(lostBlockTargets(play,together.play),[]);
  assert.equal(path(together.play,'LT').stagedBlock,true);
  assert.equal(path(together.play,'LT').duration,lt.duration);
  assert.notDeepEqual(path(together.play,'LT').points,lt.points);
  const first = stageEdit(play,[{operations:[reset]}]);
  const slots = first.play.players.filter(p=>p.side==='defense').slice(0,2);
  const next = stageEdit(play,[...first.steps,{operations:[retarget(lt.id,slots.map(p=>p.id))]}]);
  const rebased = stageEdit({...play,notes:'New sideline read'},next.steps);
  assert.deepEqual(path(rebased.play,'LT').blockTargets,rebased.play.players.filter(p=>p.side==='defense').slice(0,2).map(p=>p.id));
  assert.deepEqual(lostBlockTargets(play,rebased.play),[{routeId:center.id,playerId:center.playerId,count:1}]);
});

test('local retargeting preserves the pass set and timing and rejects ambiguous, stale or incompatible edits atomically', () => {
  const original = front();
  const protectedPlay = edit(original,{kind:'block',scheme:'pass_pro',direction:'left',playerIds:[id(original,'LT')]});
  const play = edit(protectedPlay,reset);
  const block = path(play,'LT');
  assert.equal(lostBlockTargets(protectedPlay,play)[0].count,1);
  const defender = id(play,'DT');
  const op = retarget(block.id,[null,defender]);
  const next = edit(play,op);
  assert.deepEqual(path(next,'LT').points.slice(0,2),block.points.slice(0,2));
  assert.deepEqual(path(next,'LT').blockTargets,[null,defender]);
  assert.deepEqual(lostBlockTargets(protectedPlay,next),[]);
  assert.deepEqual(edit(next,op),next);
  const cleared = edit(next,retarget(block.id,[null,null]));
  assert.deepEqual(path(cleared,'LT').points,path(next,'LT').points);
  const before = structuredClone(play);
  for (const invalid of [
    retarget(block.id,[defender]),retarget(block.id,[defender,defender]),
    retarget(block.id,[null,id(play,'C')]),retarget(block.id,[null,'absent']),
    retarget(path(play,'Y').id,[defender]),
    {...op,patch:{...op.patch,points:block.points}}, {...op,patch:{...op.patch,kind:'route'}},
  ]) assert.throws(() => edit(play,invalid));
  assert.deepEqual(play,before);
  const staged = stageEdit(play,[{operations:[op]}]);
  const shifted = edit(play,{kind:'player_update',playerId:defender,patch:{x:49}});
  assert.throws(() => stageEdit(shifted,staged.steps),StagedEditConflict);
  assert.deepEqual(validatePlay(next),next);
});

test('preview tooling verifies block references before a model can change a retained assignment', async () => {
  const play = blocks(), routeId = path(play,'LT').id;
  const tools = createBoardTools(boardAssistantInput({instruction:'Change the block assignments',locale:'en',board:play}));
  await tools.run('read_board',{});
  const operation = retarget(routeId,[null,id(play,'NT')]);
  const preview = () => tools.run('preview_edit',{operations:[operation]});
  assert.match((await preview()).error,/Resolve/);
  await tools.run('resolve_player',{playerId:id(play,'NT')});
  const accepted = await preview();
  assert.equal(accepted.error,undefined);
  assert.deepEqual(accepted.effects[0].targetLabels,['NT']);
});

test('replacing the home defensive unit also preserves unowned artwork',()=>{
  const play = sample('Cover 3');
  play.zones.push({...art});
  assert.equal(linked(play).length,6);
  const next = edit(play,{kind:'formation_apply',formation:'4-3'});
  assert.deepEqual(next.zones,[art]);
});

test('a contact assigned then lost inside one proposal remains actionable only until repaired or replaced', () => {
  const before = front(), playerId = id(before,'LT');
  const {play,effects} = proposeEdit(before,[{kind:'block',playerId,targetIds:[id(before,'LE')]},reset]);
  const routeId = path(play,'LT').id;
  assert.deepEqual(effects[1].lostContacts,[{routeId,index:0,label:'LE'}]);
  const check = diagram => validateTactics(diagram,{before,effects}).issues.filter(i=>i.code==='block-target');
  const issues = check(play);
  assert.equal(issues.length,1);
  assert.match(issues[0].text,/LT → LE/);
  assert.deepEqual(issues[0].routeIds,[routeId]);
  assert.equal(issues[0].contact,0);
  assert.deepEqual(check(edit(play,retarget(routeId,[id(play,'DT')]))),[]);
  assert.deepEqual(check(edit(play,{kind:'route_update',routeId,patch:{points:path(play,'LT').points}})),[]);
  assert.deepEqual(check(edit(play,{kind:'route',playerId,points:[{x:39,y:47}]})),[]);
});

test('a second conflicting rush path does not override the first active route used by rehearsal', () => {
  const play = sample('Cover 3'), fs = play.players.find(p=>p.label==='FS'), drop = path(play,'FS');
  play.routes.push({...drop,id:'also-rush',points:[drop.points[0],{x:fs.x,y:76}]});
  assert.ok(animatedPlayer(play,fs,5).y<67);
  assert.deepEqual(crossingDefenders(play),[]);
  drop.optional = true;
  assert.ok(animatedPlayer(play,fs,5).y>67);
  assert.deepEqual(crossingDefenders(play),[fs.id]);
});
