import test from 'node:test';
import assert from 'node:assert/strict';
import { starterWorkspace, animatedPlayer, validatePlay } from '../web/model.js';
import { UNITS_PER_YARD_X, UNITS_PER_YARD_Y } from '../web/field-metrics.js';
import { assistantReview } from '../web/assistant-review.js';
import { passEvidence, validateTactics, planBlockRepairs } from '../web/play-validator.js';
import { recognizeBoardCommand, planBoardRequest } from '../web/assistant-decision.js';
import { proposeEdit } from '../web/assistant-proposal.js';
import { stageEdit } from '../web/assistant-draft.js';

function crossing(delay = 0) {
  const players = [{id:'a',label:'X',side:'offense',x:40,y:50},{id:'b',label:'Y',side:'offense',x:50,y:60}];
  const routes = players.map(({id,x,y},i)=>({
    id:'r'+id,playerId:id,kind:'route',duration:.7,delay:i?delay:0,
    points:[{x,y},i?{x,y:40}:{x:60,y}],
  }));
  return {players, routes, ball:{}, zones:[], book:'offense'};
}
function proximity(play) {
  return validateTactics(play,{locale:'en'}).issues.find(issue=>issue.code==='spacing');
}
test('a crossing between ticks is checked against real simultaneous rehearsal positions',()=>{
  const play = crossing();
  const issue = proximity(play);
  assert.ok(issue,'runners pass through one another at 0.35 s');
  assert.equal(issue.time,.35);
  const [a,b] = play.players.map(p=>animatedPlayer(play,p,issue.time));
  assert.ok(Math.hypot((a.x-b.x)/UNITS_PER_YARD_X,(a.y-b.y)/UNITS_PER_YARD_Y)<.5);
  const review = assistantReview({play},'en').rows.find(row=>row.kind==='spacing');
  assert.equal(review.time,issue.time);
  assert.match(review.text,/0\.35 s/);
  assert.equal(proximity(crossing(.15)),undefined);
  assert.equal(proximity({...play,league:7}).time,.35);
});
test('an initial alignment issue cannot mask a later encounter between other players',()=>{
  const play = crossing();
  for(const [id,x] of [['c',30],['d',10]]) {
    play.players.push({id,label:id,side:'offense',x:20,y:30});
    play.routes.push({id:'r'+id,playerId:id,kind:'route',delay:0,duration:1.5,points:[{x:20,y:30},{x,y:25}]});
  }
  assert.equal(validateTactics(play).issues.filter(item=>item.code==='alignment').length,1);
  assert.deepEqual(proximity(play)?.playerIds,['a','b']);
  const overlapOnly = {...play,players:play.players.slice(2),routes:play.routes.slice(2)};
  assert.equal(proximity(overlapOnly),undefined);
});
test('a fractional endpoint is measured even when another runner finishes later',()=>{
  const play = crossing();
  play.routes[0].points[1].x=50;
  play.routes[1].points[1].y=50;
  for(const route of play.routes) route.duration=.33;
  play.players.push({id:'c',label:'Z',side:'offense',x:70,y:67});
  play.routes.push({id:'rc',playerId:'c',kind:'route',delay:0,duration:3,points:[{x:70,y:67},{x:70,y:47}]});
  assert.equal(proximity(play)?.time,.33);
});
function delayedCatch({delay=3,duration=4,passAt=.2,arriveAt=2.5,motionEnd=2}={}) {
  const mesh = starterWorkspace().plays.find(p=>p.title.startsWith('Mesh'));
  const id = mesh.ball.receiverId;
  const receiver = mesh.players.find(p=>p.id===id);
  const path = mesh.routes.find(r=>r.playerId===id && r.kind==='route');
  path.delay=delay;path.duration=duration;
  const start = {x:receiver.x,y:receiver.y}, end = {x:start.x-5,y:start.y};
  path.points=[end,{x:end.x,y:end.y-15}];
  mesh.routes.push({...path,id:'before-snap',kind:'motion',delay:0,duration:motionEnd,points:[start,end]});
  Object.assign(mesh.ball,{passAt,arriveAt});
  return validatePlay(mesh);
}
test('a suggested pass preserves flight time, clears pre-snap motion, and lands during the receiving route',()=>{
  const play=delayedCatch();
  for(const locale of ['zh-CN','en']) {
    const evidence=passEvidence(play,locale);
    assert.equal(evidence.code,'catch-before-start');
    assert.ok(evidence.prompt);
    const ctx={play,locale};
    const plan=planBoardRequest(recognizeBoardCommand(evidence.prompt,ctx),ctx);
    assert.equal(plan.kind,'edit');
    const fixed=proposeEdit(play,plan.operations).play;
    assert.ok(fixed.ball.passAt>=2 && fixed.ball.arriveAt>3 && fixed.ball.arriveAt<7);
    assert.ok(Math.abs(fixed.ball.arriveAt-fixed.ball.passAt-2.3)<1e-9);
    assert.equal(passEvidence(fixed,locale).warning,undefined);
    assert.equal(passEvidence(fixed,locale).releaseWarning,undefined);
  }
});
test('no unsafe one-click timing suggestion when a throw cannot fit or there are competing paths',()=>{
  const play = delayedCatch({duration:1});
  assert.equal(passEvidence(play).prompt,undefined);
  const duplicate = delayedCatch({passAt:1.5});
  const path=duplicate.routes.find(r=>r.kind==='route' && r.playerId===duplicate.ball.receiverId);
  duplicate.routes.push({...path,id:'alternative'});
  assert.equal(passEvidence(duplicate).prompt,undefined);
  duplicate.routes.at(-1).optional=true;
  assert.ok(passEvidence(duplicate).prompt);
});
test('decimal snap boundaries do not turn into a false in-motion reception',()=>{
  const play=delayedCatch({delay:.3,passAt:.1,arriveAt:.3,motionEnd:.3});
  const motion=play.routes.find(r=>r.id==='before-snap');
  motion.delay=.1;motion.duration=.2;
  const pass=passEvidence(validatePlay(play));
  assert.equal(pass.code,undefined);
  assert.ok(pass.releaseWarning);
});

test('a previous report cannot claim a freely redrawn block leg with a reused route id',()=>{
  const formation=starterWorkspace().plays.find(p=>p.title.startsWith('Flood'));
  const front=proposeEdit(formation,[{kind:'defense_formation',mode:'add',formation:'3-4'}]).play;
  const player=label=>front.players.find(p=>p.label===label).id;
  const blocked=proposeEdit(front,[{kind:'block',playerId:player('LT'),targetIds:[player('LE')]}]).play;
  const play=proposeEdit(blocked,[{kind:'defense_formation',mode:'reset',formation:'4-3'}]).play;
  const checks=validateTactics(play), row=checks.issues.find(r=>r.code==='block-target');
  const choice=new Map([[row,play.players.find(p=>p.side==='defense').id]]);
  assert.equal(planBlockRepairs(play,checks,choice)[0].operations.length,1);
  const changed=structuredClone(play);
  delete changed.routes.find(r=>r.id===row.routeIds[0]).lostContacts;
  assert.equal(planBlockRepairs(changed,checks,choice),undefined);
});
test('the timing assistant never generates a local shortcut for pronouns or a width-variant duplicate',()=>{
  for (const locale of ['zh-CN','en']) {
    for (const label of ['HIM','it','Right','Y']) {
      const play=delayedCatch(), receiver=play.players.find(p=>p.id===play.ball.receiverId);
      receiver.label=label;
      if (label==='Y') play.players.find(p=>p!==receiver && p.id!==play.ball.holderId).label='Ｙ';
      assert.equal(passEvidence(play,locale).prompt,undefined,locale+' '+label);
    }
  }
});

test('repairing both units respects per-step limits while producing one coherent staged play',()=>{
  const sample=starterWorkspace().plays.find(p=>p.title.startsWith('Flood'));
  const front=proposeEdit(sample,[{kind:'defense_formation',mode:'add',formation:'3-4'}]).play;
  const routes=front.players.map((p,i)=>({...front.routes[0],kind:'block',playerId:p.id,id:'block-'+i,
    points:[{x:p.x,y:p.y},{x:p.x,y:60}],blockTargets:['missing-target']}));
  const play=validatePlay({...front,routes});
  const checks=validateTactics(play);
  const choices=new Map(checks.issues.filter(row=>row.code==='block-target').map(row=>{
    const actor=play.players.find(p=>p.id===row.playerIds[0]);
    return [row,play.players.find(p=>p.side!==actor.side).id];
  }));
  assert.equal(choices.size,22);
  const context={play,locale:'en'};
  const answer=planBoardRequest(recognizeBoardCommand('Check this play',context),context);
  assert.equal(answer.kind,'answer');
  assert.equal(answer.message.match(/lost its blocking target/g)?.length,8);
  assert.match(answer.message,/14 more in the play check/);
  const steps=planBlockRepairs(play,checks,choices,'en');
  assert.deepEqual(steps.map(step=>step.operations.length),[20,2]);
  const next=stageEdit(play,steps);
  assert.ok(next.play.routes.every(r=>!r.lostContacts && r.blockTargets[0]));
  assert.ok(play.routes.every(r=>r.lostContacts && !r.blockTargets[0]));
  assert.deepEqual(stageEdit(play,next.steps).play,next.play);
});

test('a broken alternate assignment is labeled, repairable and stays optional',()=>{
  const sample=starterWorkspace().plays.find(p=>p.title.startsWith('Flood'));
  const front=proposeEdit(sample,[{kind:'defense_formation',mode:'add',formation:'3-4'}]).play;
  const who=label=>front.players.find(p=>p.label===label).id;
  const blocked=proposeEdit(front,[{kind:'block',playerId:who('LT'),targetIds:[who('LE')]}]).play;
  const alternate=blocked.routes.find(r=>r.playerId===who('LT'));
  alternate.optional=true;
  const play=proposeEdit(blocked,[{kind:'defense_formation',mode:'reset',formation:'4-3'}]).play;
  for (const locale of ['zh-CN','en']) {
    const checks=validateTactics(play,{locale});
    const row=checks.issues.find(r=>r.code==='block-target');
    assert.match(row.text,locale==='en'?/Optional/:/备选/);
    const opponent=play.players.find(p=>p.side==='defense').id;
    const steps=planBlockRepairs(play,checks,new Map([[row,opponent]]),locale);
    const next=stageEdit(play,steps).play;
    const fixed=next.routes.find(r=>r.id===alternate.id);
    assert.ok(fixed.optional);
    assert.deepEqual(fixed.blockTargets,[opponent]);
    assert.ok(!validateTactics(next).issues.some(r=>r.code==='block-target'));
  }
});
