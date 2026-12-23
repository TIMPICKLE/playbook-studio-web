import test from 'node:test';
import assert from 'node:assert/strict';
import * as tasks from '../web/assistant-tasks.js';
import { animatedPlayer, starterWorkspace } from '../web/model.js';

function crossing(delay = 0) {
  const players = [
    {id:'x',label:'X',side:'offense',x:40.625,y:57},
    {id:'y',label:'Y',side:'offense',x:50,y:67},
    {id:'d',label:'S',side:'defense',x:50,y:57},
  ];
  const line = (p,x,y,start=0) => ({id:'r-'+p.id,playerId:p.id,kind:'route',delay:start,duration:2,
    points:[{x:p.x,y:p.y},{x,y}]});
  return {id:'diagram', book:'offense', players, routes:[line(players[0],59.375,57),line(players[1],50,47,delay),
    {...line(players[2],60,57),optional:true}], ball:{holderId:'',receiverId:'',passAt:2,arriveAt:3}};
}

test('review measures synchronized rehearsal positions, not intersections on paper',()=>{
  const play = crossing(), before = structuredClone(play);
  const review = tasks.assistantReview({play},'en');
  const pair = review.rows.find(row=>row.kind==='spacing');
  assert.deepEqual(pair.playerIds,['x','y']);
  assert.deepEqual(pair.routeIds,['r-x','r-y']);
  assert.equal(pair.time,1);
  assert.equal(pair.yards,0);
  assert.match(pair.prompt,/X.*Y/);
  assert.match(pair.prompt,/1\.0 s/);
  assert.deepEqual(play,before);
  const delayed = tasks.assistantReview({play:crossing(1)},'en').rows.find(row=>row.kind==='spacing');
  assert.equal(delayed.time,1.5);
  assert.equal(delayed.yards,3.5);
});

test('a selected receiver has measured arrival depth and path timing, with no roster, notes or optional routes in a question',()=>{
  const play = starterWorkspace().plays[0];
  const receiver = play.players.find(p=>p.id===play.ball.receiverId);
  receiver.name = 'Private Name'; play.notes = 'Private Notes';
  const review = tasks.assistantReview({play,selectedPlayerIds:[receiver.id]},'zh-CN');
  const arrival = review.rows.find(row=>row.kind==='pass');
  const actual = animatedPlayer(play,receiver,play.ball.arriveAt);
  assert.equal(arrival.time,play.ball.arriveAt);
  assert.match(arrival.prompt,new RegExp(((67-actual.y)/2).toFixed(1)+' 码'));
  assert.ok(review.rows.every(row=>row.playerIds.includes(receiver.id)));
  assert.doesNotMatch(JSON.stringify(review),/Private/);
  assert.match(review.rows.find(row=>row.kind==='path').text,/0\.2.*4\.4/);
});

test('uncalibrated team sizes keep rehearsal times and diagram proportions without claiming yard distances',()=>{
  for(const league of [5,6,7,8,9,12]) {
    const play={...crossing(1),league};
    play.ball={holderId:'x',receiverId:'y',passAt:1,arriveAt:2};
    for (const locale of ['en','zh-CN']) {
      const {rows}=tasks.assistantReview({play},locale);
      assert.doesNotMatch(JSON.stringify(rows),/\d+ yd|码|yards/);
      assert.match(rows[0].text,/%/);
      assert.ok(rows[0].widthPercent>0);
      assert.equal(rows[1].time,2);
    }
  }
});

test('unmeasurable, missing and inactive diagrams do not invent active assignments',()=>{
  const play = crossing();
  assert.deepEqual(tasks.assistantReview({play:{...play,reference:{catalogId:'art'}}},'en').rows,[]);
  assert.deepEqual(tasks.assistantReview({play,selectedPlayerIds:['gone']},'en').rows,[]);
  const defense = tasks.assistantReview({play,selectedPlayerIds:['d']},'en');
  assert.equal(defense.rows[0].kind,'alignment');
  assert.ok(defense.rows.every(row=>!row.routeIds.includes('r-d')));
  assert.match(defense.rows[0].text,/5\.0 yd/);
});
