import test from 'node:test';
import assert from 'node:assert/strict';
import {addRoute,animatedPlayer,makePlay,starterWorkspace,validatePlay,encodeWorkspace,decodeWorkspace} from '../web/model.js';
import {proposeEdit} from '../web/assistant-proposal.js';
import {ROUTE_CONCEPTS} from '../web/assistant-schema.js';
import {stageEdit,StagedEditConflict} from '../web/assistant-draft.js';
import {exchangeRoutes} from '../web/route-exchange.js';

const marker=(play,label)=>play.players.find(p=>p.label===label);
const id=(play,label)=>marker(play,label).id;
const active=(play,label)=>play.routes.find(r=>r.playerId===id(play,label)&&['route','block'].includes(r.kind)&&!r.optional);
const swap=(play,a='Y',b='Z',extra={})=>({kind:'route_exchange',mode:'swap',playerId:id(play,a),otherPlayerId:id(play,b),...extra});
const point=p=>({x:p.x,y:p.y});
const apply=(play,...ops)=>proposeEdit(play,ops);
const expectCode=(fn,code)=>assert.throws(fn,e=>e.code==='assignment.'+code);
const saved=play=>decodeWorkspace(encodeWorkspace({...starterWorkspace(),plays:[play]})).plays[0];
const flood=()=>starterWorkspace().plays.find(p=>p.title.includes('Flood'));

function runningPlay() {
  const p=makePlay({title:'Two cuts',formation:'Gun Trips'});
  marker(p,'Z').x=65;
  addRoute(p,'Y',[[75,69],[77,67]],'route',{smooth:true,delay:.15,duration:.8,color:'#ffd166'});
  addRoute(p,'Z',[[65,61],[63,57]],'route',{delay:.25,duration:1.2});
  addRoute(p,'Y',[[80,23]],'route',{optional:true});
  addRoute(p,'QB',[[67,75]],'pass');
  addRoute(p,'LG',[[54,66]],'block');
  p.ball.receiverId=id(p,'Y');
  return validatePlay(p);
}

test('the Gun Trips exchange is atomic and preserves ball, marker, assignment slots and alternative routes',()=>{
  const p=runningPlay(),before=structuredClone(p),op=swap(p);
  const result=apply(p,op),next=result.play;
  assert.deepEqual(apply(p,op),result,'deterministic preview and commit');
  assert.deepEqual(p,before);
  assert.deepEqual(next.players,p.players);
  assert.deepEqual(next.ball,p.ball);
  assert.deepEqual(next.routes.slice(2),p.routes.slice(2));
  assert.equal(next.routes.length,p.routes.length);
  assert.deepEqual(result.routeIds,p.routes.slice(0,2).map(r=>r.id));
  for(const [a,b] of [['Y','Z'],['Z','Y']]){
    const after=active(next,a),original=active(p,b);
    assert.deepEqual(after.points[0],point(marker(p,a)));
    assert.equal(after.id,active(p,a).id);
    for (const key of ['delay','duration','smooth','endCap','kind','optional']) assert.equal(after[key],original[key]);
    const offsets=r=>r.points.map(pt=>[pt.x-r.points[0].x,pt.y-r.points[0].y]);
    assert.deepEqual(offsets(after),offsets(original));
    for(let i=0;i<100;i++){
      const pos=animatedPlayer(next,marker(p,a),i/10);
      assert.ok(Number.isFinite(pos.x)&&Number.isFinite(pos.y));
    }
  }
  assert.match(result.summary,/互换路线 · Y ↔ Z/);
  assert.doesNotMatch(result.summary,/proposal-|route_exchange/);
  assert.deepEqual(apply(next,op).play,p,'same-side displacement exchange is reversible');
  assert.deepEqual(saved(next),next);
});

test('moving a named concept to the opposite side preserves the football break, depth and motion anchor',()=>{
  for(const concept of ROUTE_CONCEPTS) {
    const p=makePlay();
    marker(p,'X').x=28;marker(p,'Z').x=72;
    const play=apply(p,{kind:'route',playerId:id(p,'X'),concept,depthYards:9}).play;
    const next=apply(play,swap(p,'X','Z',{mode:'copy'})).play;
    const original=active(play,'X'),copy=active(next,'Z');
    assert.notEqual(original.id,copy.id);
    assert.deepEqual(original.intent,copy.intent);
    assert.deepEqual(copy.points,original.points.map(pt=>({x:100-pt.x,y:pt.y})),concept);
    assert.deepEqual(active(next,'X'),original);
  }
});

test('a cross-field hand-drawn cut mirrors by default with explicit fixed-destination and literal-offset options',()=>{
  const p=makePlay(); marker(p,'X').x=27;marker(p,'Z').x=73;
  addRoute(p,'X',[[27,55],[34,49]]);
  const path=geometry=>active(apply(p,swap(p,'X','Z',{mode:'copy',...geometry})).play,'Z').points;
  assert.deepEqual(path(),[{x:73,y:67},{x:73,y:55},{x:66,y:49}]);
  assert.deepEqual(path({geometry:'relative'}).at(-1),{x:80,y:49});
  assert.deepEqual(path({geometry:'landmarks'}).at(-1),{x:34,y:49});
});

test('touchline adjustments are disclosed, never silently flatten a cut or partially swap',()=>{
  const p=makePlay();marker(p,'Z').x=99;
  addRoute(p,'Y',[[72,50],[81,45],[90,40]]);
  const op=swap(p,'Y','Z',{mode:'copy'});
  const result=apply(p,op);
  assert.equal(result.effects[0].adapted,true);
  assert.match(result.summary,/受边线/);
  assert.deepEqual(active(result.play,'Z').points.slice(1).map(p=>p.x),[99,99.5,100]);
  expectCode(()=>apply(p,{...op,geometry:'relative'}),'boundary');
  for (const concept of ['draw','out','corner']) {
    const base=makePlay();marker(base,'Z').x=100;
    const source=apply(base,{kind:'route',playerId:id(base,'Y'),...(concept==='draw'?{points:[{x:72,y:55},{x:80,y:52}]}:{concept,depthYards:9})}).play;
    expectCode(()=>apply(source,swap(source,'Y','Z',{mode:'copy'})),'boundary');
  }
  const direct=makePlay();
  marker(direct,'Y').x=100;
  addRoute(direct,'Y',[[85,55]]);
  addRoute(direct,'Z',[[93,46]]);
  const unchanged=structuredClone(direct);
  expectCode(()=>exchangeRoutes(direct,swap(direct),()=>assert.fail('no new ID for swap')),'boundary');
  assert.deepEqual(direct,unchanged,'when the second leg fails neither route is changed');
});

test('arriving on center keeps the original absolute direction when inside and outside are ambiguous',()=>{
  for(const concept of ['post','slant','out']) {
    const p=makePlay();marker(p,'Z').x=50;
    const q=apply(p,{kind:'route',playerId:id(p,'X'),concept,depthYards:8}).play;
    const next=apply(q,swap(q,'X','Z',{mode:'copy'})).play;
    const delta=label=>active(next,label).points.at(-1).x-marker(next,label).x;
    assert.ok(delta('X')*delta('Z')>0);
  }
});

test('exchange reanchors at the end of pre-snap motion and retiming keeps relative post-motion delays',()=>{
  const p=makePlay();
  const playerId=id(p,'Y'),other=id(p,'Z');
  const source=apply(p,{kind:'route',playerId,concept:'post',depthYards:10},
    {kind:'motion',playerId,type:'shift',toward:'left'},
    {kind:'route',playerId:other,concept:'go',depthYards:16},
    {kind:'timing',playerId:other,delay:.5,duration:4}).play;
  const motion=source.routes.find(r=>r.kind==='motion');
  const next=apply(source,swap(source)).play;
  assert.deepEqual(next.routes.find(r=>r.kind==='motion'),motion);
  assert.deepEqual(active(next,'Y').points[0],motion.points.at(-1));
  assert.equal(active(next,'Y').delay,1.5);
  assert.equal(active(next,'Z').delay,0);
  assert.deepEqual(active(next,'Z').points[0],point(marker(p,'Z')));
  const timing={kind:'timing',playerId,routeId:motion.id,delay:.25,duration:2};
  const delayed=apply(next,timing);
  assert.equal(active(delayed.play,'Y').delay,2.75);
  assert.match(delayed.summary,/延迟 0.25s · 时长 2s/);
  assert.ok(!apply(delayed.play,timing).routeIds.length);
  assert.throws(()=>apply(next,{...timing,duration:10}),/10 seconds/);
});

test('copy and move preserve the source or transfer ownership while protecting an occupied destination',()=>{
  const p=flood(),original=active(p,'Y');
  for (const mode of ['copy','move']) {
    const change=apply(p,swap(p,'Y','H',{mode}));
    assert.equal(!!active(change.play,'Y'),mode==='copy');
    assert.equal(active(change.play,'H').id===original.id,mode==='move');
    assert.equal(change.play.routes.length,p.routes.length+(mode==='copy'?1:0));
    expectCode(()=>apply(p,swap(p,'Y','Z',{mode})),'occupied');
    const replace=apply(p,swap(p,'Y','Z',{mode,otherRouteId:active(p,'Z').id}));
    assert.match(replace.summary,/替换/);
    assert.equal(active(replace.play,'Z').id,active(p,'Z').id);
  }
});

test('a targeted block keeps the defender reference while swapping with a route',()=>{
  const p=makePlay();
  const both=apply(p,{kind:'defense_formation',mode:'add',formation:'3-4'}).play;
  const target=id(both,'NT');
  const assignments=apply(both,{kind:'block',playerId:id(p,'Y'),targetIds:[target]},{kind:'route',playerId:id(p,'Z'),concept:'in',depthYards:7}).play;
  const next=apply(assignments,swap(p)).play;
  assert.equal(active(next,'Z').kind,'block');
  assert.deepEqual(active(next,'Z').blockTargets,[target]);
  assert.equal(active(next,'Y').intent.concept,'in');
  assert.deepEqual(active(next,'Z').points.at(-1),active(assignments,'Y').points.at(-1));
  assert.deepEqual(saved(next),next);
});

test('unassigned, ambiguous, cross-side and incorrect IDs fail without modifying the diagram',()=>{
  const p=flood(),base=structuredClone(p);
  expectCode(()=>apply(p,swap(p,'Y','H')),'missing');
  expectCode(()=>apply(p,swap(p,'Y','Y')),'different');
  expectCode(()=>apply(p,{...swap(p),routeId:active(p,'Z').id}),'missing');
  expectCode(()=>apply(p,{...swap(p),playerId:'missing'}),'owner');
  const both=apply(p,{kind:'defense_formation',formation:'Nickel',mode:'add'}).play;
  expectCode(()=>apply(both,swap(both,'Y','FS',{mode:'copy'})),'different');
  assert.deepEqual(p,base);
  const old=active(p,'Y');
  addRoute(p,'Y',[[44,43]]);
  expectCode(()=>apply(p,swap(p)),'ambiguous');
  const next=apply(p,{...swap(p),routeId:old.id}).play;
  assert.deepEqual(next.routes.at(-1),p.routes.at(-1));
});

test('staging uses both route owners as dependencies and preserves unrelated edits',()=>{
  const p=flood(),request={instruction:'交换路线',operations:[swap(p)]},draft=stageEdit(p,[request]);
  const renamed={...p,title:'Different title'};
  assert.equal(stageEdit(renamed,draft.steps).play.title,renamed.title);
  for(const label of ['Y','Z']){
    const other=structuredClone(p);
    active(other,label).delay=.5;
    assert.throws(()=>stageEdit(other,draft.steps),StagedEditConflict);
  }
});

test('idempotent operations still have evidence and do not delete stored route concepts',()=>{
  const p=makePlay(),playerId=id(p,'Z');
  const route={kind:'route',playerId,concept:'post',depthYards:11};
  const before=apply(p,route).play;
  const next=apply(before,route,{kind:'timing',playerId,delay:0,duration:4},{kind:'move_player',playerId,dxYards:0});
  assert.deepEqual(next.play,before);
  assert.deepEqual(next.routeIds,[]);
  assert.equal(next.effects[0].depthYards,11);
  assert.equal(next.effects[1].routes[0].delay,0);
  assert.equal(next.effects[2].dxYards,0);
});
