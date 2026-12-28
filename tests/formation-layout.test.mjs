import test from 'node:test';
import assert from 'node:assert/strict';
import { LEAGUE_SIZES } from '../web/game-formats.js';
import { formationPlayers, makePlay, starterWorkspace, validatePlayers } from '../web/model.js';
import { prepareEditorActions } from '../web/editor-actions.js';
import { proposeEdit } from '../web/assistant-proposal.js';
import { project } from '../web/field.js';
import { compileFormation, formationCatalog, normalizeFormationName } from '../web/formation-layout.js';
import { resolveBoardPlayer } from '../web/assistant-edit.js';

const layout = (formation, count = 11) => compileFormation({formation}, {count});
const identified = players => players.map((p, i) => ({id:'slot-' + i, ...p}));
const labels = (players, role, options = {}) =>
  resolveBoardPlayer(players, {role,selectMany:true,...options}).candidates.map(p => p.label);

test('every advertised layout is deterministic, valid and native to the requested unit and size', () => {
  for (const count of LEAGUE_SIZES) for (const side of ['offense','defense','special']) {
    const options = {side,count};
    const catalog = formationCatalog(options);
    assert.ok(catalog.presets.length);
    assert.equal(catalog.side, side);
    assert.equal(catalog.count, count);
    for (const formation of catalog.presets) {
      const preset = compileFormation({formation}, options);
      assert.deepEqual(compileFormation({formation}, options), preset);
      assert.equal(preset.players.length, count);
      assert.ok(preset.players.every(p => p.side === (side === 'defense' ? 'defense' : 'offense') &&
        !Object.hasOwn(p,'id') && !p.rosterId && p.name === ''));
      const players = identified(preset.players);
      assert.deepEqual(validatePlayers(players), players);
      if (preset.source === 'preset') {
        const existing = formationPlayers(formation, count, side).map(({id,...marker}) => marker);
        assert.deepEqual(preset.players, existing);
      }
    }
    catalog.presets.length = 0;
    assert.ok(formationCatalog(options).presets.length, 'the caller cannot mutate the registry');
  }
});

test('common notation maps to the existing 3–4 geometry without falling back to 4–3', () => {
  const expected = layout('3–4');
  assert.deepEqual(expected.groups,[3,4,4]);
  assert.deepEqual(expected.players.map(p=>p.label),['LE','NT','RE','OLB','MLB','MLB','OLB','CB','CB','SS','FS']);
  for (const name of ['3-4','3 4','　３ － ４ ','3—4','3−4','3‑4','34','3-4 Base'])
    assert.deepEqual(layout(name), expected);
  assert.equal(normalizeFormationName('43'),'4–3');
  assert.deepEqual(layout('NICKEL').groups,[4,2,5]);
  assert.deepEqual(layout('dime').groups,[4,1,6]);
  assert.deepEqual(layout('5-2').groups,[5,2,4]);
  assert.deepEqual(layout('4-4').groups,[4,4,3]);
  assert.deepEqual(layout('3-3-5'),layout('335'));
  assert.deepEqual(layout('3 2 6').groups,[3,2,6]);
  assert.deepEqual(layout('2 - 4 — 5').groups,[2,4,5]);
  assert.deepEqual(layout('4-2-5').groups,[4,2,5]);
  for (const [named,full] of [['3-4','3-4-4'],['4-3','4-3-4'],['Nickel','4–2–5 Nickel'],['Dime','4–1–6 Dime']]) {
    const sort = (a,b) => a.y - b.y || a.x - b.x;
    assert.deepEqual(layout(named).players.sort(sort),layout(full).players.sort(sort));
  }
  assert.equal(layout('Flag Man',5).name,'Flag 5 Man');
  assert.deepEqual(layout('1-2-2',5).players.map(p=>p.label),['R','LCB','RCB','SS','FS']);
});

test('all whole groupings conserve team size and produce separate, selectable markers', () => {
  for (const count of LEAGUE_SIZES) for (let dl = 0; dl <= count; dl++) for (let lb = 0; lb <= count - dl; lb++) {
    const db = count - dl - lb;
    const shape = [dl, lb, db];
    const plan = layout(shape.join('-'),count);
    const players = identified(plan.players);
    assert.equal(players.length,count);
    assert.deepEqual(validatePlayers(players),players);
    const positions = players.map(project);
    for (const [index,p] of positions.entries()) {
      assert.ok(players[index].y < 67, 'the defense is above the line');
      for (const q of positions.slice(index+1))
        assert.ok(Math.hypot(p.x-q.x,p.y-q.y)>=54,'two 27 px selection circles remain separate');
    }
    if (count === 5) {
      assert.equal(plan.groups,undefined,'flag rows do not claim tackle personnel');
      assert.equal(labels(players,'R').length,dl);
    } else {
      assert.deepEqual(plan.groups,shape);
      const byRole = ['DL','LB','DB'].map(role => resolveBoardPlayer(players,{role,selectMany:true}).candidates);
      assert.deepEqual(byRole.map(group=>group.length),shape);
      assert.deepEqual(byRole.flat(),players,'numeric plans publish line, linebacker and back slots in order');
    }
  }
});

test('only generated layouts move to clear an occupied spot, preserving spacing and the line of scrimmage', () => {
  const kick = makePlay({book:'special',formation:'Kick Return'});
  const opponents = structuredClone(kick.players);
  const ordinary = makePlay().players;
  const spec = {formation:'3-4'};
  const original = compileFormation(spec);
  assert.deepEqual(compileFormation(spec,{opponents:ordinary}),original);
  const shifted = compileFormation(spec,{opponents});
  assert.deepEqual(compileFormation({formation:'3-4-4'},{opponents}).players, shifted.players);
  assert.equal(shifted.offset.x,0);
  assert.ok(shifted.offset.y < 0);
  assert.deepEqual(shifted.players,original.players.map(p=>({...p,y:p.y+shifted.offset.y})));
  for (const slot of shifted.players.map(project)) for (const kept of opponents.map(project)) {
    const dx = Math.max(0,Math.abs(slot.x-kept.x)-9), dy = Math.max(0,Math.abs(slot.y-kept.y)-9);
    assert.ok(Math.hypot(dx,dy)>=23,'a rounded square and a circle must not overlap');
  }
  assert.deepEqual(opponents,kick.players);
  const slots = original.players.map(({label,x,y})=>({label,x,y}));
  const custom = compileFormation({alignment:{name:'Match',players:slots}},{opponents});
  const template = {id:'team',name:'Match',book:'defense',players:original.players};
  const saved = compileFormation({formationId:template.id},{opponents,formations:[template]});
  assert.deepEqual(custom.players, original.players);
  assert.deepEqual(saved.players, original.players);

  const offense = {formation:'Gun Trips'};
  const blocker = {shape:'square',side:'defense',x:14,y:67};
  const lateral = compileFormation(offense,{side:'offense',opponents:[blocker]});
  assert.deepEqual(lateral.offset,{x:-3,y:0},'use the shorter slide with the offensive line still on the LOS');
  assert.equal(lateral.players.find(p=>p.label==='C').y,67);
  const triangle = {shape:'triangle',side:'defense',x:13,y:62.5};
  const atBase = compileFormation(offense,{side:'offense',opponents:[triangle]});
  assert.equal(atBase.offset,undefined,'do not move an unobstructed player just beyond a triangle base');
  const atTip = compileFormation(offense,{side:'offense',opponents:[{...triangle,y:71.5}]});
  assert.ok(atTip.offset,'clear the taller tip of the triangle');
  const wall = Array.from({length:6},(_,i)=>({...blocker,x:i*6}));
  assert.throws(()=>compileFormation(offense,{side:'offense',opponents:wall}),{code:'formation.overlap'});
});

test('unknown names, contradictory counts and mismatched sides never silently select a default', () => {
  for (const formation of ['Bear','46','4-3 Over','Cover 3','3-4-5','5-7','4--3','3.5-3','-1-3-9','3-4-2-2',
    '4-3 and 3-4','Gun Trips','Flag 5 Zone','constructor','__proto__','',undefined,{},null]) {
    assert.throws(()=>layout(formation));
  }
  for (const count of [0,1,5.5,10,13,'11',NaN]) assert.throws(()=>formationCatalog({count}));
  assert.throws(()=>formationCatalog({side:'other'}));
  assert.throws(()=>layout('3-4',7));
  assert.throws(()=>layout('4-3',5));
  assert.throws(()=>layout('2-2-2',7));
  assert.throws(()=>compileFormation({formation:'3-3-5'},{side:'offense'}));
  assert.throws(()=>compileFormation({formation:'Gun Trips'},{side:'special'}));
  assert.throws(()=>compileFormation({formation:'Punt'},{side:'offense'}));
  assert.throws(()=>compileFormation({formation:'Nickel',formationId:'fake'}));
  assert.throws(()=>compileFormation({formation:'Dime',alignment:{}}));
  assert.throws(()=>compileFormation({}));
});

test('flag offense accepts the two historical Gun aliases consistently on creation and replacement', () => {
  const data = starterWorkspace();
  const current = makePlay({count:5,formation:'Flag 5 Bunch'});
  const options = {count:5,side:'offense'};
  const coordinates = play => play.players.map(({label,x,y})=>({label,x,y}));
  const create = formation => prepareEditorActions({data,selectedId:data.plays[0].id},[
    {kind:'play_create',book:'offense',title:'Flag',count:5,formation},
  ]).data.plays.at(-1);
  const apply = formation => proposeEdit(current,[{kind:'formation_apply',formation}]).play;
  for (const [legacy,canonical] of [['Gun Trips','Flag 5 Trips'],['Gun Doubles','Flag 5 Spread']]) {
    const expected = compileFormation({formation:canonical},options);
    assert.deepEqual(compileFormation({formation:legacy},options),expected);
    for (const play of [create(legacy),apply(legacy)]) {
      assert.equal(play.formation,canonical);
      assert.equal(play.league,5);
      assert.deepEqual(coordinates(play),coordinates(expected));
    }
    assert.throws(()=>compileFormation({formation:legacy},{side:'defense',count:5}));
    assert.throws(()=>compileFormation({formation:legacy},{side:'special',count:5}));
    const template = {id:'team',name:legacy,book:'offense',league:5,players:current.players};
    const saved = compileFormation({formationId:'team'},{...options,formations:[template]});
    assert.equal(saved.name,legacy);
    assert.deepEqual(coordinates(saved),coordinates(current));
  }
  for (const name of ['Pistol','Gun Empty','4-3','Flag 5 Man','unknown']) {
    assert.throws(()=>apply(name));
    assert.throws(()=>create(name));
  }
});

test('saved candidates are filtered to the unit and count without leaking players, names, IDs or links', () => {
  const team = makePlay({book:'defense',formation:'3–4'});
  const saved = {id:'odd',name:'Coach install',book:'defense',league:11,players:[...team.players,...makePlay().players]};
  Object.assign(saved.players[0],{name:'Private',rosterId:'private-link',shape:'triangle',color:'#102030'});
  const formations = [saved,{...saved,id:'wrong-side',book:'offense'},{...saved,id:'wrong-size',league:9},
    {...saved,id:'fragment',players:saved.players.slice(0,10)}, {...saved,id:'duplicate'}, {...saved,id:'duplicate'},
    {...saved,id:'out',players:[{...saved.players[0],x:200},...saved.players.slice(1)]},
    {...saved,id:'bad-label',players:[{...saved.players[0],label:'<img>'},...saved.players.slice(1)]},
    {...saved,id:'stacked',players:Array(11).fill(saved.players[0])},null,{},[]];
  const before = structuredClone(formations);
  assert.deepEqual(formationCatalog({formations}).saved,[{id:'odd',name:'Coach install'}]);
  const plan = compileFormation({formationId:'odd'},{formations});
  assert.equal(plan.name,'Coach install');
  assert.equal(plan.source,'saved');
  assert.equal(plan.players.length,11);
  assert.equal(plan.players[0].shape,'triangle');
  assert.equal(plan.players[0].color,'#102030');
  assert.ok(plan.players.every(p => p.side === 'defense' && !('id' in p) && !p.rosterId && !p.name));
  for (const formationId of ['missing','wrong-size','wrong-side','fragment','out','duplicate','bad-label','stacked'])
    assert.throws(()=>compileFormation({formationId},{formations}),{code:'formation.saved'});
  plan.players[0].x = 100;
  assert.deepEqual(formations,before);
});

test('custom layouts are limited to valid placement data and preserve repeated position names', () => {
  const players = Array.from({length:7}, (_,i) => ({label:i===0?'R':'DB',x:5+i*15,y:32+i}));
  const compile = (markers,extra={}) => compileFormation({kind:'opponents_set',alignment:{name:' Raven ',players:markers,...extra}}, {count:7});
  const proposal = compile(players);
  assert.equal(proposal.name,'Raven');
  assert.equal(proposal.source,'custom');
  assert.deepEqual(proposal.players.map(({label,x,y})=>({label,x,y})),players);
  assert.ok(proposal.players.every(p=>p.side==='defense'));
  for (const change of [{x:-1},{x:NaN},{y:101},{y:Infinity},{x:'5'},{label:''},{label:'   '},{label:'12345678901'},
    {label:'<svg>'},{label:'A\nB'},{id:'new'},{side:'offense'},{rosterId:'private'},{name:'person'},{color:'#ffeedd'}]) {
    assert.throws(()=>compile([{...players[0],...change},...players.slice(1)]),{code:'formation.alignment'});
  }
  assert.throws(()=>compile([players[1],...players.slice(1)]),{code:'formation.overlap'});
  assert.throws(()=>compile([{...players[1],x:21,y:34},...players.slice(1)]),{code:'formation.overlap'});
  assert.doesNotThrow(()=>compile([{...players[1],x:20,y:37},...players.slice(1)]));
  const diagonal = [{...players[1],x:22.5,y:36},...players.slice(1)];
  assert.throws(()=>compile(diagonal),{code:'formation.overlap'},'nearby rounded corners still overlap');
  const touching = [{...players[1],x:20,y:37},...players.slice(1)];
  assert.throws(()=>compileFormation({alignment:{name:'Tight',players:touching}},{side:'offense',count:7}),
    {code:'formation.overlap'},'offensive circles are larger than defensive markers');
  assert.throws(()=>compile(players.slice(1)),{code:'formation.count'});
  assert.throws(()=>compile(players,{side:'offense'}));
  assert.throws(()=>compile(players,{name:'n'.repeat(101)}));
  assert.throws(()=>compile(players,{name:' '}));
  assert.doesNotThrow(()=>compile(players,{name:'n'.repeat(100)}));
});

test('role groups distinguish Sam and safety, match interior linebackers, and include nickel backs', () => {
  for (const formation of ['4–3','3–4','Nickel','Dime']) for (const count of [11,12]) {
    const plan = layout(formation,count);
    const players = identified([...plan.players,...makePlay({count}).players]);
    assert.deepEqual(['DL','LB','DB'].map(role => labels(players,role).length),plan.groups);
    assert.deepEqual(labels(players,'安全卫'),['SS','FS']);
  }
  const four = identified(layout('4-3').players);
  assert.deepEqual(labels(four,'线卫'),['W','M','S']);
  assert.deepEqual(labels(four,'Sam'),['S']);
  assert.deepEqual(labels(four,'S'),['S']);
  assert.deepEqual(labels(four,'强侧线卫'),['S']);
  four.find(p=>p.label==='S').position='FS';
  assert.deepEqual(labels(four,'安全卫'),['S','SS','FS'],'a roster position overrides the Sam inference');
  assert.deepEqual(labels(four,'LB'),['W','M']);
  const three = identified(layout('3-4').players);
  assert.deepEqual(labels(three,'OLB'),['OLB','OLB']);
  assert.deepEqual(labels(three,'内线卫'),['MLB','MLB']);
  assert.deepEqual(labels(three,'nose tackle'),['NT']);
  assert.deepEqual(labels(identified(layout('Nickel').players),'nickel'),['NB']);
  const flag = identified(layout('Flag 5 Zone',5).players);
  assert.deepEqual(labels(flag,'安全卫'),['S']);
  assert.deepEqual(labels(flag,'LB'),[]);
  assert.deepEqual(labels(flag,'DB'),['LCB','RCB','S','DB']);
});

test('W, LE and RE keep their unit roles on twelve-player and kicking diagrams', () => {
  const offense = compileFormation({formation:'Gun Empty'},{side:'offense',count:12});
  const wing = offense.players.find(p=>p.label==='W');
  for (const player of offense.players.filter(p=>p!==wing)) {
    const a = project(player), b = project(wing);
    assert.ok(Math.hypot(a.x-b.x,a.y-b.y)>=54,'W can be selected separately from the split back and slot');
  }
  const both = identified([...offense.players,...layout('4-3',12).players]);
  assert.deepEqual(labels(both,'外接手'),['X','Y','Z','H','W']);
  assert.deepEqual(labels(both,'LB'),['W','M','S']);
  assert.equal(resolveBoardPlayer(both,{role:'Will'}).candidates[0].side,'defense');
  assert.equal(resolveBoardPlayer(both,{label:'W'}).status,'ambiguous','a label alone could mean either W');
  assert.equal(resolveBoardPlayer(both,{relation:'receiver_number',fieldSide:'left',receiverNumber:2}).candidates[0].label,'W');
  for (const formation of ['Field Goal','Kick Return']) {
    const special = compileFormation({formation},{side:'special'});
    const players = identified([...special.players,...layout('3-4').players]);
    assert.deepEqual(labels(players,'DL'),['LE','NT','RE']);
    assert.deepEqual(labels(players,'DE'),['LE','RE']);
    assert.deepEqual(labels(players,'edge'),['LE','RE','OLB','OLB']);
    assert.equal(resolveBoardPlayer(players,{label:'LE',side:'offense'}).status,'found');
  }
});

test('fieldSide uses the offensive center, falls back to midfield on defense-only diagrams and retains ties', () => {
  const players = identified(layout('3-4').players);
  const resolve = (role,fieldSide,extra=[])=>resolveBoardPlayer([...players,...extra],{role,side:'defense',...(fieldSide?{fieldSide}:{})});
  for (const role of ['CB','OLB','ILB']) {
    assert.equal(resolve(role).status,'ambiguous');
    for (const side of ['left','right']) {
      const result = resolve(role,side);
      assert.equal(result.status,'found');
      assert.ok(side === 'left' ? result.candidates[0].x < 50 : result.candidates[0].x > 50);
    }
  }
  const center = {label:'C',id:'center',side:'offense',x:63,y:67};
  assert.equal(resolve('ILB','left',[center]).status,'ambiguous');
  assert.equal(resolve('ILB','right',[center]).status,'missing');
  assert.equal(resolve('CB','right',[center,{...center,id:'center2',x:39}]).status,'ambiguous');
});

test('ID and literal marker constraints intersect with all other selectors', () => {
  const players = identified(layout('3-4').players);
  const cb = players.find(p=>p.label==='CB');
  const playerId = cb.id;
  const find = selector => resolveBoardPlayer(players,selector);
  assert.equal(find({playerId}).candidates[0],cb);
  assert.equal(find({label:'cb'}).status,'ambiguous');
  assert.equal(find({label:' CB ',fieldSide:'left'}).candidates[0],cb);
  assert.equal(find({label:'DB'}).status,'missing','literal labels do not expand to a position group');
  assert.equal(find({playerId,label:'CB',role:'DB',side:'defense'}).candidates[0],cb);
  for (const filter of [{role:'NT'},{side:'offense'},{fieldSide:'right'},{label:'LCB'},{name:'CB'},{number:'21'}])
    assert.equal(find({playerId,...filter}).status,'missing');
  assert.equal(find({playerId:'not-on-board'}).status,'missing');
  assert.equal(find({playerId:' '}).status,'invalid');
  players.push({...cb,label:'LB'});
  assert.equal(find({playerId,label:'CB',selectMany:true}).status,'ambiguous');
});
