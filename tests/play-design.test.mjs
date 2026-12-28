import test from 'node:test';
import assert from 'node:assert/strict';
import { designSeed, designExamples, applyDesign, designPrompt } from '../web/play-design.js';
import { validatePlay, encodeWorkspace, decodeWorkspace, starterWorkspace } from '../web/model.js';
import { prepareBatch } from '../web/import-batch.js';
import { LEAGUE_SIZES } from '../web/game-formats.js';
import { boardAssistantInput } from '../web/assistant-provider.js';
import { createBoardTools } from '../web/assistant-tools.js';
import { validateBoardReply } from '../web/assistant-harness.js';

test('the opening prompt recognizes format and defense together and respects an explicit side',()=>{
  for (const instruction of ['设计一套 5 人制防守','5人制防守','5 vs 5 defense','设计一套 5v5 防守','Draw a 5v5 defensive play','5v5 Cover 2']) {
    const play = designSeed({instruction});
    assert.equal(play.league,5,instruction);
    assert.equal(play.book,'defense',instruction);
  }
  assert.equal(designSeed({book:'offense',instruction:'5人制防守'}).book,'offense');
  assert.equal(designSeed({instruction:'5v5 快传打双深区防守'}).book,'offense');
});

test('the design agent can correct an invalid opponent count before submitting, for every non-11 size', async () => {
  for (const count of LEAGUE_SIZES.filter(n=>n!==11)) {
    const play = designSeed({count},'en');
    const input = boardAssistantInput({designDraft:true,mode:'edit',locale:'en',instruction:'Add defenders',board:{play}});
    const tools = createBoardTools(input);
    const {capabilities} = await tools.run('read_board',{});
    assert.equal(capabilities.defenseFormationCommand,'defense_formation');
    assert.equal(capabilities.defensePlayerCount,count);
    assert.deepEqual(capabilities.addOpponents,{kind:'opponents_set',enabled:true,count});
    const operations = [{kind:'defense_formation',formation:'3-3-5',mode:'add'}];
    assert.match((await tools.run('preview_edit',{operations})).error,/size|format|total .* players/i);
    assert.throws(()=>validateBoardReply({kind:'edit',operations},input,tools),/size|format|total .* players/i);
    const explicit = [{kind:capabilities.defenseFormationCommand,formation:capabilities.defenseFormations[0],mode:'add'}];
    const diagram = await tools.run('preview_edit',{operations:explicit});
    assert.equal(diagram.error,undefined);
    assert.equal(diagram.playerIds.length,count);
    assert.equal(applyDesign(play,{kind:'edit',operations:explicit},'en').play.players.length,count*2);
    const valid = [capabilities.addOpponents];
    const preview = await tools.run('preview_edit',{operations:valid});
    assert.ok(preview.summary,preview.error);
    assert.equal(applyDesign(play,{kind:'edit',operations:valid},'en').play.players.length,count*2);
  }
});

test('adding a pass protection assignment with an open first target survives the save copy',()=>{
  const play = designSeed({count:11,category:'三档红区'});
  assert.equal(play.category,'三档红区');
  const c = play.players.find(player=>player.label==='C');
  const proposal = applyDesign(play,{kind:'edit',operations:[
    {kind:'defense_formation',formation:'4-3',mode:'add'},
    {kind:'block',playerIds:[c.id],scheme:'pass_pro',direction:'left'},
  ]});
  const [saved] = prepareBatch({plays:[]},[proposal.play],true);
  assert.equal(saved.category,'三档红区');
  const [empty,target] = saved.routes.find(r=>r.blockTargets).blockTargets;
  assert.equal(empty,null);
  assert.ok(saved.players.some(p=>p.side==='defense' && p.id===target));
  assert.ok(!proposal.play.players.some(p=>p.id===target));
});

test('new play design starts with a valid, independent offense or defense at each supported size', () => {
  for (const count of LEAGUE_SIZES) for (const book of ['offense','defense']) {
    const play = designSeed({book,count},'en');
    assert.equal(play.players.length,count);
    assert.ok(play.players.every(p => p.side === book && !p.name && !p.rosterId));
    assert.equal(play.routes.length,0);
    assert.deepEqual(validatePlay(play),play);
    assert.match(designPrompt(play,'Go deep','en'),/Go deep/);
  }
});

test('local examples support rehearsal, unique copies and a playbook round trip without a provider', () => {
  const data = starterWorkspace(), before = JSON.stringify(data);
  for (const locale of ['zh-CN','en']) for (const example of designExamples(locale)) {
    const play = designSeed({example:example.id},locale);
    assert.ok(play.routes.length >= 3);
    assert.equal(play.players.length,example.count);
    assert.equal(play.title,example.title);
    assert.ok(play.notes);
    const [copy] = prepareBatch(data,[play],true);
    assert.notEqual(play.id,copy.id);
    assert.ok(copy.routes.every(r => copy.players.some(p => p.id === r.playerId)));
    if (copy.book === 'offense') assert.ok(copy.players.some(p=>p.id===copy.ball.receiverId));
    else assert.ok(copy.zones.length && !copy.ball.holderId);
    assert.equal(decodeWorkspace(encodeWorkspace({...data,plays:[...data.plays,copy]})).plays.at(-1).id,copy.id);
  }
  assert.equal(JSON.stringify(data),before);
});

test('validated proposals accumulate on the last draft only, preserving earlier versions for undo', () => {
  const seed = designSeed({count:5},'en'), before = JSON.stringify(seed);
  const playerId = seed.players.find(p=>p.label==='X').id;
  const first = applyDesign(seed,{kind:'edit',operations:[{kind:'route',playerId,concept:'slant',depthYards:5}]},'en');
  const next = applyDesign(first.play,{kind:'edit',operations:[{kind:'timing',playerId,delay:0.5,duration:2}]},'en');
  assert.equal(next.play.routes[0].delay,0.5);
  assert.equal(first.play.routes[0].delay,0);
  assert.match(first.summary,/X/);
  assert.equal(JSON.stringify(seed),before);
  for (const result of [{kind:'editor',actions:[{kind:'play_delete',playId:seed.id}]},{kind:'answer',message:'No play'},
    {kind:'edit',operations:[{kind:'route',playerId:'not-in-draft',concept:'out',depthYards:5}]},
    {kind:'edit',operations:[{kind:'defense_formation',formation:'4-3',mode:'add'}]}]) {
    assert.throws(()=>applyDesign(seed,result,'en'));
  }
  assert.equal(JSON.stringify(seed),before);
});
