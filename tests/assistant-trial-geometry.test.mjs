import test from 'node:test';
import assert from 'node:assert/strict';
import { makePlay, validatePlay } from '../web/model.js';
import { proposeEdit } from '../web/assistant-proposal.js';
import { routeFacts, routeReport, trialReport } from '../web/assistant-route-report.js';

function setup(x = 26) {
  const play = makePlay({formation:'Gun Doubles'});
  const player = play.players.find(p => p.label === 'Y');
  player.x = x;
  const named = (concept, depthYards = 8) => ({kind:'route',playerId:player.id,concept,depthYards});
  return {play,player,named};
}

test('a generated lateral leg cannot disappear at either sideline, including after motion', () => {
  for (const x of [0,.001,99.999,100]) {
    const {play,named} = setup(x);
    const before = structuredClone(play);
    for (const concept of ['out','wheel','corner','flat','comeback','fade'])
      assert.throws(() => proposeEdit(play,[named(concept)]),{code:'assignment.noBreak',concept});
    assert.throws(() => proposeEdit(play,[{...named('screen'),breakTo:'outside'}]),{code:'assignment.noBreak'});
    assert.deepEqual(play,before);
  }
  const {play,player,named} = setup(4);
  const before = structuredClone(play);
  const motion = {kind:'motion',playerId:player.id,type:'shift',toward:'left'};
  assert.throws(() => proposeEdit(play,[motion,named('out')]),{code:'assignment.noBreak'});
  assert.deepEqual(play,before);
  assert.equal(proposeEdit(play,[motion,named('dig')]).effects[1].breakTo,'inside');
});

test('partial boundary adjustments preserve the break and show the actual depth and direction', () => {
  for (const x of [2,98]) {
    const {play,named} = setup(x);
    const shortened = proposeEdit(play,[named('out')]);
    const effect = shortened.effects[0];
    assert.equal(effect.clippedAtBoundary,true);
    assert.equal(effect.breakTo,'outside');
    assert.equal(effect.routes[0].end.x,x === 2 ? 0 : 100);
    assert.match(trialReport(shortened,{}),x === 2 ? /向左.*8 码\nY.*缩短/ : /向右.*8 码\nY.*缩短/);
  }
  const {play,named} = setup(0);
  const go = proposeEdit(play,[named('go',40)]);
  assert.match(trialReport(go,{}),/直线 · Go.*33\.5 码[\s\S]*请求 40 码，实际 33\.5 码/);
  assert.match(trialReport(go,{locale:'en',flag:true}),/Straight · Go.*33\.5 grid yd[\s\S]*requested 40 grid yd, actual 33\.5 grid yd/);
});

test('an upfield finish may shorten but must survive at the far boundary', () => {
  const {play,named} = setup();
  for (const concept of ['wheel','post','corner']) {
    for (const depth of [33.5,34,40])
      assert.throws(() => proposeEdit(play,[named(concept,depth)]),{code:'assignment.noDepth',concept});
    const effect = proposeEdit(play,[named(concept,31)]).effects[0];
    assert.equal(effect.depthYards,31);
    assert.equal(effect.endDepthYards,33.5);
    assert.equal(effect.clippedAtBoundary,true);
  }
  assert.equal(proposeEdit(play,[named('out',40)]).effects[0].depthYards,33.5);
});

test('a wheel reports side followed by its upfield finish in proposals, tools and read-only trials', () => {
  for (const x of [26,74,2,98]) {
    const {play,named} = setup(x);
    const left = x < 50;
    const zh = left ? /先向左，再向前直跑/ : /先向右，再向前直跑/;
    const en = left ? /left, then straight upfield/ : /right, then straight upfield/;
    const before = structuredClone(play);
    const proposal = proposeEdit(play,[named('wheel')]);
    const report = trialReport(proposal,{});
    assert.match(report,/Wheel.*争球线前 8 码.*起点前进 9\.5 码.*终点在场地中轴.*，争球线前 16 码/);
    const yards = x===26 || x===74 ? 18.8 : 26.67;
    assert.ok(report.includes('中轴'+(left ? '左侧 ' : '右侧 ')+yards+' 码'));
    assert.match(report,zh);
    assert.match(proposal.summary,zh);
    assert.match(trialReport(proposal,{locale:'en'}),en);
    assert.match(proposeEdit(play,[named('wheel')],{locale:'en'}).summary,en);
    const facts = routeFacts(proposal.play.routes[0],new Map());
    assert.deepEqual(facts.turn,{side:left ? 'left' : 'right',then:'upfield'});
    assert.deepEqual(facts.finishFromFieldCenter,{side:left ? 'left' : 'right',yards});
    assert.equal(facts.vertical,undefined);
    assert.deepEqual(play,before);
  }
});

test('exchanging a wheel across the center measures the receiving side, not the original side', () => {
  const {play,player,named} = setup();
  const z = play.players.find(p => p.label === 'Z');
  const proposal = proposeEdit(play,[named('wheel'),{kind:'route_exchange',mode:'move',playerId:player.id,otherPlayerId:z.id}]);
  const report = trialReport(proposal,{});
  assert.match(report,/Y.*暂无主路线[\s\S]*Z.*Wheel.*先向右，再向前直跑/);
  assert.doesNotMatch(report,/向左/);
  assert.match(proposal.effects[1].text,/Z Wheel.*先向右，再向前直跑/);
});

test('explicit paths and stale saved labels stay readable without regenerating their geometry', () => {
  const {play,player} = setup(0);
  const make = points => proposeEdit(play,[{kind:'route',playerId:player.id,points}]);
  const vertical = make([{x:0,y:51},{x:0,y:51}]);
  assert.match(trialReport(vertical,{}),/直线/);
  vertical.play.routes[0].intent = {concept:'out',depthYards:8};
  const old = validatePlay(vertical.play), before = structuredClone(old);
  assert.match(routeReport(old,[player]).message,/直线.*原标记为 Out，图上没有折向/);
  assert.match(routeReport(old,[player],{locale:'en'}).message,/Straight.*Labeled Out, but no turn is drawn/);
  assert.deepEqual(old,before);

  const freehand = make([{x:10,y:51},{x:10,y:35}]);
  assert.equal(freehand.effects[0].breakTo,'inside');
  assert.match(trialReport(freehand,{locale:'en'}),/right, then straight upfield/);
  const reversal = make([{x:10,y:51},{x:10,y:35},{x:10,y:40}]);
  assert.doesNotMatch(trialReport(reversal,{locale:'en'}),/then straight/);
});
